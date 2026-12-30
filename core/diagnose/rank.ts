import {
  CAUSE_IDS,
  CHECK_IDS,
  NOT_SURE_ANSWER,
  type CauseId,
  type EvidenceItem,
  type Observation,
  type RankedCause,
  type SimTime,
} from "../types";
import { confirmInCase, isSwapCheck, type DiagnosisAnswer, type SwapConfirmation } from "./confirm";
import { extractFeatures, supersededChecks, type FeatureInput } from "./features";
import {
  C0_FLOOR,
  FAILED_FIX_FACTOR,
  LIKELIHOODS,
  PRIORS,
  isModelledAnswer,
  likelihood,
  likelihoodBlock,
  type EvidenceId,
} from "./likelihoods";

export type AnswerObservation = DiagnosisAnswer;

/** Evidence with, for a battery-swap answer, how it compared with the readings. */
export interface DiagnosisEvidence extends EvidenceItem {
  readonly confirmation?: SwapConfirmation;
}

export interface DiagnosedCause extends RankedCause {
  readonly evidence: readonly DiagnosisEvidence[];
}

/** See "How to call diagnosis" in index.ts. */
export interface DiagnosisInput extends Omit<FeatureInput, "swapsBeganAt"> {
  /** Every check answer in this case, in any order. */
  readonly answers: readonly AnswerObservation[];
  /** Set while a swap check waits for its answer: when it was asked. */
  readonly pendingSwapAskedAt?: SimTime;
  /** Causes whose fix has already failed verification, one entry per failure. */
  readonly failedFixes?: readonly CauseId[];
}

/** One counted (or noted) fact. `values: null` means it carries no evidence. */
interface Fact {
  readonly id: EvidenceId;
  readonly values: readonly string[] | null;
  readonly observation: Observation;
  readonly summary: string;
  /** Battery-swap answers only. */
  readonly confirmation?: SwapConfirmation;
}

/** Ratios this close to 1 are shown as neutral. */
const NEUTRAL_BAND = 1.05;
/** An unknown is worth listing if some answer could shift the odds this much. */
const TELLING_RATIO = 3;

const UNKNOWN_TEXT: Readonly<Record<EvidenceId, string>> = {
  link: "Whether the station is sending readings",
  supply: "Whether the station has a good supply",
  spread: "How many slots are affected",
  current: "Whether current is flowing in the slot",
  batteryVoltage: "The battery voltage in the slot",
  chargerTemp: "The charger temperature",
  batteryTemp: "The battery temperature",
  error: "Whether the charger reports an error",
  look_slot_light: "What the slot light shows",
  check_neighbour_power: "Whether the neighbours have power",
  read_display_code: "What the display shows",
  move_battery_to_good_slot: "Whether this battery charges in a good slot",
  put_good_battery_in_bad_slot: "Whether this slot charges a good battery",
  reseat_connector: "Whether reseating the connector helps",
  clear_vents: "Whether the vents were blocked",
  check_router_light: "Whether the router light is on",
};

const EVIDENCE_IDS = Object.keys(LIKELIHOODS) as EvidenceId[];

function causeOrder(id: CauseId): number {
  return CAUSE_IDS.indexOf(id);
}

/** Highest first. Equal to 12 decimal places counts as a tie, broken by cause number. */
function byProbability(a: RankedCause, b: RankedCause): number {
  const key = (cause: RankedCause): number => Math.round(cause.probability * 1e12);
  return key(b) - key(a) || causeOrder(a.causeId) - causeOrder(b.causeId);
}

type Beliefs = Record<CauseId, number>;

function beliefs(from: (id: CauseId) => number): Beliefs {
  return Object.fromEntries(CAUSE_IDS.map((id) => [id, from(id)])) as Beliefs;
}

/** Scales to a sum of 1 and lifts C0 to its floor, shrinking the others evenly. */
function normaliseWithFloor(weights: Beliefs): Beliefs {
  const total = CAUSE_IDS.reduce((sum, id) => sum + weights[id], 0);
  const c0 = weights.C0 / total;
  if (c0 >= C0_FLOOR) return beliefs((id) => weights[id] / total);
  const others = total - weights.C0;
  return beliefs((id) => (id === "C0" ? C0_FLOOR : (weights[id] / others) * (1 - C0_FLOOR)));
}

function applyFailedFix(current: Beliefs, causeId: CauseId): Beliefs {
  return normaliseWithFloor(
    beliefs((id) => current[id] * (id === causeId ? FAILED_FIX_FACTOR : 1)),
  );
}

/** One answer per check: the latest definite one, else the latest "not sure". */
function latestAnswers(answers: readonly AnswerObservation[]): AnswerObservation[] {
  return CHECK_IDS.flatMap((checkId) => {
    const definite = (a: AnswerObservation): number => (isModelledAnswer(checkId, a.answer) ? 1 : 0);
    const text = (a: AnswerObservation): string => `${a.answer}|${a.slot ?? ""}|${a.detail ?? ""}|${a.askedAtSimTime ?? ""}`;
    const [best] = answers
      .filter((a) => a.checkId === checkId)
      .sort(
        (a, b) =>
          definite(b) - definite(a) ||
          b.observedAtSimTime - a.observedAtSimTime ||
          (text(a) < text(b) ? -1 : text(a) > text(b) ? 1 : 0),
      );
    return best === undefined ? [] : [best];
  });
}

/** Facts in one fixed order, so the order evidence arrives in cannot matter. */
function collectFacts(input: DiagnosisInput): Fact[] {
  const swapAsks = input.answers.flatMap((a) => (isSwapCheck(a.checkId) ? (a.askedAtSimTime ?? []) : []));
  if (input.pendingSwapAskedAt !== undefined) swapAsks.push(input.pendingSwapAskedAt);
  const features = extractFeatures({
    ...input,
    swapsBeganAt: swapAsks.length > 0 ? Math.min(...swapAsks) : undefined,
  });
  const answers = latestAnswers(input.answers);
  const seen = [...(input.history ?? []), ...(input.reading === null ? [] : [input.reading])];
  const superseded = supersededChecks([...features.map((f) => f.observation), ...answers]);
  return [
    ...features,
    ...answers.map((observation): Fact => {
      const { checkId, answer } = observation;
      const fact = { id: checkId, observation };
      if (answer === NOT_SURE_ANSWER) {
        return { ...fact, values: null, summary: "The partner was not sure, so this changes nothing." };
      }
      if (!isModelledAnswer(checkId, answer)) {
        return { ...fact, values: null, summary: "This answer is not in our table, so it is not counted." };
      }
      if (superseded.has(checkId)) {
        return { ...fact, values: null, summary: "Not counted: it repeats a fact we already have." };
      }
      const reason = likelihoodBlock(checkId)[answer].reason;
      if (!isSwapCheck(checkId)) return { ...fact, values: [answer], summary: reason };

      const confirmation = confirmInCase({ ...observation, checkId }, input.answers, seen, input.affectedSlots);
      const { outcome } = confirmation;
      if (outcome === "conflict") {
        return { ...fact, confirmation, values: null, summary: `Not counted: ${confirmation.reason}` };
      }
      if (outcome === "battery_full") {
        const summary = "Partner-reported, not confirmed: the battery is full, so this is not counted.";
        return { ...fact, confirmation, values: null, summary };
      }
      const label = outcome === "confirmed" ? "Confirmed by the readings" : "Partner-reported, not confirmed";
      return { ...fact, confirmation, values: [answer], summary: `${label}: ${reason}` };
    }),
  ];
}

type CountedFact = Pick<Fact, "id" | "confirmation"> & { readonly values: readonly string[] };

function factLikelihood({ id, values, confirmation }: CountedFact, causeId: CauseId): number {
  const backing = confirmation?.outcome;
  // Conflicts and full batteries never get here: they carry no values.
  const counted = backing === "confirmed" || backing === "unconfirmed" ? backing : undefined;
  return likelihood(id, values, causeId, counted) ?? 1;
}

/** P(values | cause) / P(values | any other cause), others weighted by their priors. */
function likelihoodRatio(fact: CountedFact, causeId: CauseId): number {
  let weighted = 0;
  let weight = 0;
  for (const other of CAUSE_IDS) {
    if (other === causeId) continue;
    weighted += PRIORS[other].p * factLikelihood(fact, other);
    weight += PRIORS[other].p;
  }
  return factLikelihood(fact, causeId) / (weighted / weight);
}

function strength(item: EvidenceItem): number {
  return Math.abs(Math.log(item.likelihoodRatio ?? 1));
}

function explain(facts: readonly Fact[], causeId: CauseId): DiagnosisEvidence[] {
  return facts
    .map(({ id, values, observation, summary, confirmation }): DiagnosisEvidence => {
      const extra = confirmation === undefined ? {} : { confirmation };
      if (values === null) return { observation, effect: "neutral", summary, likelihoodRatio: 1, ...extra };
      const ratio = likelihoodRatio({ id, values, confirmation }, causeId);
      const effect = ratio > NEUTRAL_BAND ? "raises" : ratio < 1 / NEUTRAL_BAND ? "lowers" : "neutral";
      return { observation, effect, summary, likelihoodRatio: ratio, ...extra };
    })
    .sort((a, b) => strength(b) - strength(a));
}

/** What we have not learned that could clearly raise or lower this cause. */
function unknownsFor(facts: readonly Fact[], causeId: CauseId): string[] {
  const settled = new Set(facts.filter((fact) => fact.values !== null).map((fact) => fact.id));
  const redundant = supersededChecks(facts.map((fact) => fact.observation));
  const supplyGone = facts.some((fact) => fact.id === "supply" && fact.values?.[0] === "absent");
  const implied = new Set<EvidenceId>([
    ...redundant,
    ...(supplyGone ? (["spread", "current", "batteryVoltage", "error"] as const) : []),
  ]);
  return EVIDENCE_IDS.filter((id) => !settled.has(id) && !implied.has(id))
    .filter((id) =>
      Object.keys(likelihoodBlock(id)).some((value) => {
        const ratio = likelihoodRatio({ id, values: [value] }, causeId);
        return ratio >= TELLING_RATIO || ratio <= 1 / TELLING_RATIO;
      }),
    )
    .map((id) => UNKNOWN_TEXT[id]);
}

/**
 * Ranks all causes, most likely first: log prior plus the log likelihood of
 * each fact, then the C0 floor, then a penalty for each fix that has failed.
 */
export function rank(input: DiagnosisInput): DiagnosedCause[] {
  const facts = collectFacts(input);
  const logs = beliefs((id) =>
    facts.reduce(
      (sum, fact) =>
        fact.values === null ? sum : sum + Math.log(factLikelihood({ ...fact, values: fact.values }, id)),
      Math.log(PRIORS[id].p),
    ),
  );
  const highest = Math.max(...CAUSE_IDS.map((id) => logs[id]));
  let current = normaliseWithFloor(beliefs((id) => Math.exp(logs[id] - highest)));
  const failed = [...(input.failedFixes ?? [])].sort((a, b) => causeOrder(a) - causeOrder(b));
  for (const causeId of failed) current = applyFailedFix(current, causeId);

  return CAUSE_IDS.map((causeId) => ({
    causeId,
    probability: current[causeId],
    evidence: explain(facts, causeId),
    unknowns: unknownsFor(facts, causeId),
  })).sort(byProbability);
}

/**
 * Lowers a cause after its fix failed verification. When ranking again from
 * the facts, pass the same cause in `failedFixes` instead; do not do both.
 */
export function penalise(ranking: readonly RankedCause[], causeId: CauseId): RankedCause[] {
  const current = beliefs((id) => ranking.find((cause) => cause.causeId === id)?.probability ?? 0);
  const lowered = applyFailedFix(current, causeId);
  return ranking
    .map((cause) => ({ ...cause, probability: lowered[cause.causeId] }))
    .sort(byProbability);
}
