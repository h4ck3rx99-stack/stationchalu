/** Everything the screens show, in one object. It depends only on the log and on `world.now`. */
import type { CaseView } from "../../core/case";
import { CANNOT_VERIFY } from "../../core/case/rules";
import { buildJobCard } from "../../core/dispatch/buildJobCard";
import {
  EMERGENCY_NUMBER,
  LATE_DANGER_ANSWER,
  HAZARD_ANSWERS,
  HAZARD_ITEMS,
  HAZARD_MESSAGE,
  HAZARD_QUESTION,
  TEST_BATTERY_HINT,
  type BilingualText,
} from "../../core/safety";
import { physicalView, type PhysicalView } from "../../core/sim";
import {
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  MAX_CLOCK_SPEED,
  type CaseState,
  type CauseId,
  type CheckDefinition,
  type CheckRecord,
  type Driver,
  type EvidenceItem,
  type GateConditionId,
  type HazardStatus,
  type JobCard,
  type RerouteResult,
  type Reservation,
  type SlotNumber,
  type Station,
  type StationReading,
  type Technician,
} from "../../core/types";
import type { DiagnosedCause, SwapConfirmation, SwapFollowUp } from "../../core/diagnose";
import type { GateOutcome } from "../../core/verify";
import { roadDistanceKm } from "../../core/geo";
import { SWAP_MINUTES } from "../../core/reroute/assign";
import { lookAtGate } from "./advance";
import { failedFixes, fixCheck, followUp, ifAllowed, ifStillSafe, openDangerQuestion, openQuestion, pendingCheck, powerQuestionId, ranking, stateChanges, stationPaused } from "./diagnosis";
import type { LogEvent, PowerTopic } from "./events";
import { faultsInPlace, type FaultInPlace } from "./facts";
import { actionsForPartner, technicianIsHere, withText, type ShownAction } from "./handling";
import { cannotVerify, conditionStates, factsOnly, failureReason, resultReason, type ConditionState, type Reason } from "./reasons";
import { activeJob, jobs, technicians } from "./jobs";
import { needsDecisionSince, openPowerQuestion, saidPowerIsBack, topic } from "./power";
import { stations, traffic } from "./rerouting";
import { HOME_STATION_ID } from "./scenario";
import type { Storage } from "../db";
import type { World } from "./world";

/** How many causes are shown with their evidence. */
const EXPLAINED_CAUSES = 3;
const EVIDENCE_PER_CAUSE = 6;
/** Older closed cases stay in the log, but are left out here. */
const MAX_CASES = 10;

export interface EvidenceState extends Pick<EvidenceItem, "effect" | "summary" | "likelihoodRatio"> {
  /** For a battery-swap answer: how it compared with the readings. */
  readonly confirmation?: SwapConfirmation;
}

export interface CauseState {
  readonly causeId: CauseId;
  readonly probability: number;
  /** For the top 3 only; empty for the rest. */
  readonly evidence: readonly EvidenceState[];
  readonly unknowns: readonly string[];
}

export interface ChecklistState {
  readonly outcome: GateOutcome | "refused";
  /** The six conditions, or null when the gate would not run. */
  readonly conditions: Readonly<Record<GateConditionId, ConditionState>> | null;
  readonly heldSimMs: number;
  readonly requiredSimMs: number;
  /** Most telling first. */
  readonly failures: readonly Reason[];
  /**
   * What the partner can do to get the case closed. Already checked for safety:
   * a request to handle a battery becomes `wait` when that is not safe.
   */
  readonly actions: readonly ShownAction[];
  /** Everything there is to do, for the technician's screen only. Empty unless one is at the station. */
  readonly technicianActions: readonly ShownAction[];
  /** Why the gate would not run, such as an open hazard. */
  readonly refusal: string | null;
}

export interface TimelineState {
  readonly seq: number;
  readonly simTime: number;
  readonly type: string;
  readonly actor: string;
  readonly text: string;
}

export interface CaseStateView {
  readonly id: string;
  readonly state: CaseState;
  readonly openedAt: number;
  readonly closedAt: number | null;
  readonly round: number;
  readonly checksThisRound: number;
  readonly checksThisCase: number;
  readonly maxChecksPerRound: number;
  readonly maxChecksPerCase: number;
  readonly affectedSlots: readonly SlotNumber[];
  readonly slotsToVerify: readonly SlotNumber[];
  readonly actingCause: CauseId | null;
  readonly failedFixes: readonly CauseId[];
  readonly hazard: {
    readonly status: HazardStatus;
    /** Server time at which no answer counts as a hazard. */
    readonly deadlineServerTime: number | null;
    /** Names the open danger question. Send it back with the answer. */
    readonly questionId: string | null;
  };
  /** True while a hazard somewhere at the station stops all checks. */
  readonly paused: boolean;
  /** While the case waits for power, or null. */
  readonly power: {
    /** Set while the partner is asked. Send the id back with the answer. */
    readonly question: {
      /** Whether the power is back, or whether the neighbours have power. */
      readonly about: PowerTopic;
      readonly questionId: string | null;
      /** Server time at which the message counts as not answered. */
      readonly deadlineServerTime: number;
    } | null;
    /** `station`: the partner says that the power is back, so the station has a moment to start. */
    readonly waitingFor: "power" | "station";
  } | null;
  /** Set while a person at operations has to decide: the partner cannot tell whether it is an area power cut. Simulated time. */
  readonly needsDecision: { readonly since: number } | null;
  /** Most likely first. */
  readonly ranking: readonly CauseState[];
  /** The one thing the partner is asked now, or null. */
  readonly currentCheck: CheckDefinition | null;
  /** Names the check or fix step that is shown. Send it back with the answer: a repeat has another id. */
  readonly questionId: string | null;
  /** Why this check is asked a second time, or null. */
  readonly checkFollowUp: SwapFollowUp | null;
  /** Say this with the check or the fix: which battery to use. */
  readonly checkHint: BilingualText | null;
  /** The approved step to take as the fix, in PARTNER_FIX only. Answer it like a check. */
  readonly partnerFix: CheckDefinition | null;
  readonly checksDone: readonly CheckRecord[];
  /** Live while verifying, and as it was at closing. */
  readonly checklist: ChecklistState | null;
  /** Why the last verification did not pass, or null. "Cannot verify" blames no fix. */
  readonly lastFailure: string | null;
  /** The same as a code with values. */
  readonly lastFailureReason: Reason | null;
  readonly jobCardId: string | null;
  /** True while a technician is needed and none is free. Operations must act. */
  readonly noTechnicianFree: boolean;
  /** Simulated time since when, or null while nobody is missing. */
  readonly noTechnicianSince: number | null;
  readonly timeline: readonly TimelineState[];
}

export interface DriverState {
  readonly driver: Driver;
  /** `on_the_way`: still coming to this station. */
  readonly status: "on_the_way" | "rerouted" | "unserved" | "expired";
  readonly plan: RerouteResult | null;
  readonly reservation: Reservation | null;
}

export interface AppState {
  /** Always true: no real station is connected. */
  readonly simulated: true;
  /** `memory`: sessions are lost when the server restarts, so the screen should say so. */
  readonly storage: Storage;
  /** True when no LLM is set up. Everything still works, with stored texts. */
  readonly basicMode: boolean;
  readonly clock: {
    /** Simulated time of this state. */
    readonly simTime: number;
    readonly speed: number;
    readonly maxSpeed: number;
    readonly speedLocked: boolean;
    /** simTime = anchorSimTime + (server time - anchorServerTime) x speed. */
    readonly anchorServerTime: number;
    readonly anchorSimTime: number;
  };
  readonly station: Station;
  readonly readings: StationReading;
  /** What a person standing there would see. For the station screen only. */
  readonly physical: PhysicalView;
  /** For the "Break something" panel only: the simulator's own truth. */
  readonly simulator: { readonly faults: readonly FaultInPlace[] };
  /** Newest first. */
  readonly cases: readonly CaseStateView[];
  readonly hazardTexts: {
    readonly emergencyNumber: string;
    readonly message: typeof HAZARD_MESSAGE;
    readonly question: typeof HAZARD_QUESTION;
    readonly items: typeof HAZARD_ITEMS;
    readonly answers: typeof HAZARD_ANSWERS;
  };
  readonly jobCards: readonly JobCard[];
  readonly technicians: readonly Technician[];
  readonly drivers: readonly DriverState[];
  readonly stations: readonly Station[];
  /** `full`: only what belongs to a hazard is still accepted. The rest needs a reset. */
  readonly events: { readonly used: number; readonly max: number; readonly full: boolean };
}

export interface StateOptions {
  readonly storage: Storage;
  readonly basicMode: boolean;
  readonly maxEvents: number;
  /** How many of them are kept for hazards. */
  readonly reservedEvents: number;
}

/** The strongest evidence, and every compared swap answer even if it was not counted. */
function telling(evidence: DiagnosedCause["evidence"]): DiagnosedCause["evidence"] {
  return evidence.filter((item, index) => index < EVIDENCE_PER_CAUSE || item.confirmation !== undefined);
}

function explain(causes: readonly DiagnosedCause[]): CauseState[] {
  return causes.map(({ causeId, probability, evidence, unknowns }, index) => {
    const shown = index < EXPLAINED_CAUSES;
    return {
      causeId,
      probability,
      evidence: shown
        ? telling(evidence).map(({ effect, summary, likelihoodRatio, confirmation }) => ({
            effect, summary, likelihoodRatio, ...(confirmation === undefined ? {} : { confirmation }),
          }))
        : [],
      unknowns: shown ? unknowns : [],
    };
  });
}

/** Plain words for the timeline. Screens may use `type` for their own wording. */
function describe(event: LogEvent): string {
  if ("evidence" in event) return "Closed by the verification gate.";
  switch (event.type) {
    case "case_reported": {
      const where = event.affectedSlots.length === 0 ? "the station" : `slot ${event.affectedSlots.join(", ")}`;
      return event.source === "sensor" ? `The sensors show a problem at ${where}.` : `A problem was reported at ${where}.`;
    }
    case "check_requested":
      return `Asked for a check: ${event.checkId}.`;
    case "check_answered":
      return `Answer to ${event.checkId}: ${event.answer}.`;
    case "partner_says_fixed":
      return "The partner said it is fixed.";
    case "technician_requested":
      return "The partner asked for a technician.";
    case "technician_assigned":
      return `Technician ${event.technicianId} is on the way.`;
    case "late_danger_answer":
      return LATE_DANGER_ANSWER.en;
    case "technician_arrived":
      return "The technician arrived.";
    case "power_question_asked":
      return `${event.why === "unconfirmed" ? "No supply" : "No readings"}. Asked the partner whether ${event.about === "neighbours" ? "the neighbours have power" : "the power is back"}.`;
    case "partner_seen":
      return "The partner is there. The time to answer starts again.";
    case "message_shown_again":
      return "The question is on the screen again. The time to answer starts again.";
    case "check_message":
      return event.message === 1 ? "Waiting for the answer to the check." : "No answer to the check. Asked again.";
    case "power_question_closed":
      if (event.about === "neighbours") {
        return {
          yes: "The partner said the neighbours have power.",
          no: "The partner said the neighbours have no power either.",
          not_sure: "The partner was not sure whether the neighbours have power.",
          unanswered: "No answer about the neighbours.",
          withdrawn: "The question about the neighbours was taken back.",
        }[event.outcome];
      }
      return {
        yes: "The partner said the power is back.",
        no: "The partner said the power is not back yet.",
        not_sure: "The partner was not sure whether the power is back.",
        unanswered: "No answer about the power.",
        withdrawn: "The question about the power was taken back.",
      }[event.outcome];
    case "swap_compared":
      return {
        confirmed: "The readings confirm this answer.",
        conflict: "The readings show the opposite, so this answer is not counted.",
        unconfirmed: "The readings cannot confirm this answer.",
        battery_full: "The battery was full, so this answer is not counted.",
      }[event.outcome];
    case "technician_sign_off":
      return "The technician signed off.";
    case "hazard_question_asked":
      return "Asked whether there is any danger.";
    case "hazard_status_changed":
      return event.status === "active" ? `Hazard${event.trigger === null ? "" : `: ${event.trigger}`}.` : "No hazard, says the partner.";
    case "gate_result":
      if (event.result.passed) return "All six conditions held for 3 minutes.";
      return Object.values(event.result.conditions).some((each) => each.status === "fail")
        ? "The verification failed."
        : "The verification could not be completed.";
    case "case_state_changed":
      return event.reason ?? `${event.from} to ${event.to}.`;
    default:
      return event.type;
  }
}

function timeline(world: World, view: CaseView): TimelineState[] {
  return world.events.flatMap((event) =>
    "caseId" in event && event.caseId === view.caseId
      ? [{ seq: event.seq, simTime: event.simTime, type: event.type, actor: event.actor, text: factsOnly(describe(event)) }]
      : [],
  );
}

async function checklist(world: World, view: CaseView): Promise<ChecklistState | null> {
  if (view.state === "VERIFYING") {
    const { report, refusal, actions } = await lookAtGate(world, view);
    return {
      outcome: report?.outcome ?? "refused",
      conditions: report === null ? null : conditionStates(report.conditions),
      heldSimMs: report?.heldSimMs ?? 0,
      requiredSimMs: report?.requiredSimMs ?? 0,
      failures: (report?.failures ?? []).map(failureReason),
      actions: await actionsForPartner(world, actions),
      technicianActions: technicianIsHere(world) ? actions.map(withText) : [],
      refusal,
    };
  }
  if (view.state !== "CLOSED") return null;
  const closing = world.closings.findLast((each) => each.caseId === view.caseId);
  if (closing === undefined) return null;
  const { gate, continuousHoldSimMs, requiredHoldSimMs } = closing.evidence;
  return {
    outcome: "passed", conditions: conditionStates(gate.conditions), heldSimMs: continuousHoldSimMs,
    requiredSimMs: requiredHoldSimMs, failures: [], actions: [], technicianActions: [], refusal: null,
  };
}

function checksDone(view: CaseView): CheckRecord[] {
  return view.timeline.flatMap(({ event, accepted }) =>
    accepted && event.type === "check_answered"
      ? [{ checkId: event.checkId, slot: event.slot, answer: event.answer, detail: event.detail, answeredAtSimTime: event.simTime }]
      : [],
  );
}

/** When the case last came to need a technician. A danger in the middle of the wait does not start it again. */
function neededSince(view: CaseView): number {
  let since = view.lastEventAt;
  for (const { from, to, simTime } of stateChanges(view).toReversed()) {
    if (to !== "TECHNICIAN" && to !== "HAZARD") break;
    since = simTime;
    if (from !== "TECHNICIAN" && from !== "HAZARD") break;
  }
  return since;
}

async function powerState(world: World, view: CaseView, paused: boolean): Promise<CaseStateView["power"]> {
  if (view.state !== "WAITING_POWER") return null;
  const open = paused ? null : openPowerQuestion(world, view);
  return {
    question: open === null ? null : { about: topic(open), questionId: powerQuestionId(world, open.asked), deadlineServerTime: open.deadlineServerTime },
    waitingFor: (await saidPowerIsBack(world, view)) ? "station" : "power",
  };
}

async function caseState(world: World, view: CaseView): Promise<CaseStateView> {
  const paused = stationPaused(world);
  const pending = pendingCheck(view);
  const fix = view.state === "PARTNER_FIX" ? fixCheck(view.actingCause) : null;
  const { clock } = world;
  const failed = stateChanges(view).findLast((change) => change.from === "VERIFYING" && change.to === "DIAGNOSING");
  const failedGate = view.timeline.findLast(({ event }) => event.type === "gate_result" && !event.result.passed)?.event;
  const currentCheck = pending === null || paused ? null : (await ifStillSafe(world, view, pending)).check;
  const partnerFix = fix === null || paused ? null : (await ifAllowed(world, view, fix)).check;
  const undecidedSince = await needsDecisionSince(world, view);
  const needsTechnician = (view.state === "TECHNICIAN" || view.state === "HAZARD") && activeJob(world, view) === undefined;
  return {
    id: view.caseId,
    state: view.state,
    openedAt: view.timeline[0].event.simTime,
    closedAt: view.closedAt,
    round: view.round,
    checksThisRound: view.checksThisRound,
    checksThisCase: view.checksThisCase,
    maxChecksPerRound: MAX_CHECKS_PER_ROUND,
    maxChecksPerCase: MAX_CHECKS_PER_CASE,
    affectedSlots: view.affectedSlots,
    slotsToVerify: view.plan.slots,
    actingCause: view.actingCause,
    failedFixes: failedFixes(view),
    hazard: {
      status: view.hazardStatus,
      deadlineServerTime:
        view.hazardDeadline === null
          ? null
          : clock.anchorServerTime + Math.ceil((view.hazardDeadline - clock.anchorSimTime) / clock.speed),
      questionId: openDangerQuestion(world, view),
    },
    paused,
    power: await powerState(world, view, paused),
    needsDecision: undecidedSince === null ? null : { since: undecidedSince },
    ranking: explain(await ranking(world, view)),
    currentCheck,
    questionId: currentCheck === null && partnerFix === null ? null : openQuestion(world, view),
    checkFollowUp: currentCheck === null ? null : followUp(world, view),
    checkHint: [currentCheck, partnerFix].some((each) => each?.id === "put_good_battery_in_bad_slot") ? TEST_BATTERY_HINT : null,
    partnerFix,
    checksDone: checksDone(view),
    checklist: await checklist(world, view),
    lastFailure: failed?.reason ? factsOnly(failed.reason) : null,
    lastFailureReason: failed?.reason?.startsWith(CANNOT_VERIFY)
      ? cannotVerify(failed.reason)
      : failedGate?.type === "gate_result" ? resultReason(failedGate.result) : null,
    jobCardId: jobs(world).findLast((job) => job.caseId === view.caseId)?.jobCardId ?? null,
    noTechnicianFree: needsTechnician,
    noTechnicianSince: needsTechnician ? neededSince(view) : null,
    timeline: timeline(world, view),
  };
}

/** Evidence for the leading causes only: the rest would triple the size of every poll. */
function shorten(causes: readonly DiagnosedCause[]): DiagnosedCause[] {
  return causes.map((cause, index) =>
    index < EXPLAINED_CAUSES
      ? { ...cause, evidence: telling(cause.evidence) }
      : { ...cause, evidence: [], unknowns: [] },
  );
}

/** A job card shows what was known when the technician was sent. Only its status moves on. */
async function jobCards(world: World): Promise<JobCard[]> {
  return Promise.all(
    jobs(world).map(async (job) => {
      const known = world.memory.jobCards.get(job.jobCardId);
      if (known !== undefined) return { ...known, status: job.status };
      const then = world.before(job.assignedSeq);
      const view = then.findCase(job.caseId);
      const card = buildJobCard({
        id: job.jobCardId,
        caseId: job.caseId,
        stationId: HOME_STATION_ID,
        technicianId: job.technicianId,
        now: job.assignedAt,
        affectedSlots: view?.affectedSlots ?? [],
        causes: view === undefined ? [] : shorten(await ranking(then, view)),
        checks: view === undefined ? [] : checksDone(view),
        readings: await then.reading(),
        hazardActive: view?.hazardStatus === "active",
      });
      if (world.isSaved(job.assignedSeq)) world.memory.jobCards.set(job.jobCardId, card);
      return { ...card, status: job.status };
    }),
  );
}

function drivers(world: World): DriverState[] {
  const { drivers: all, reservations, unserved, plannedAt } = traffic(world);
  const lastClosing = world.closings.at(-1)?.seq ?? 0;
  const places = new Map(stations(world).map((station) => [station.id, station]));
  return all.map((driver): DriverState => {
    const reservation = reservations.findLast((each) => each.driverId === driver.id) ?? null;
    // A closing ends the disruption, so whatever was planned for it is over.
    if ((plannedAt.get(driver.id) ?? 0) <= lastClosing) return { driver, status: "on_the_way", plan: null, reservation: null };
    const missed = unserved.get(driver.id);
    if (missed !== undefined) {
      return {
        driver, status: "unserved", reservation: null,
        plan: { status: "unserved", driverId: driver.id, reason: missed.reason, detail: missed.detail, escalatedToOperations: true },
      };
    }
    const place = reservation === null ? undefined : places.get(reservation.stationId);
    if (reservation === null || place === undefined || reservation.status === "released") {
      return { driver, status: "on_the_way", plan: null, reservation: null };
    }
    const ahead = reservations.filter(
      (each) => each.status === "held" && each.stationId === place.id && reservations.indexOf(each) < reservations.indexOf(reservation),
    ).length;
    return {
      driver,
      status: reservation.status === "held" ? "rerouted" : "expired",
      reservation,
      plan: {
        status: "assigned", driverId: driver.id, stationId: place.id, reservationId: reservation.id,
        distanceKm: roadDistanceKm(driver.location, place.location),
        estimatedWaitMinutes: (place.queueLength + ahead) * SWAP_MINUTES,
      },
    };
  });
}

export async function buildState(world: World, options: StateOptions): Promise<AppState> {
  const { clock } = world;
  const places = stations(world);
  const home = places.find((station) => station.id === HOME_STATION_ID) ?? places[0];
  return {
    simulated: true,
    storage: options.storage,
    basicMode: options.basicMode,
    clock: {
      simTime: world.now,
      speed: clock.speed,
      maxSpeed: MAX_CLOCK_SPEED,
      speedLocked: world.openCases.some((view) => view.hazardStatus === "asking"),
      anchorServerTime: clock.anchorServerTime,
      anchorSimTime: clock.anchorSimTime,
    },
    station: home,
    readings: await world.reading(),
    physical: physicalView(world.coreEvents, HOME_STATION_ID, world.now),
    simulator: { faults: faultsInPlace(world) },
    cases: await Promise.all([...world.cases].slice(-MAX_CASES).reverse().map((view) => caseState(world, view))),
    hazardTexts: {
      emergencyNumber: EMERGENCY_NUMBER,
      message: HAZARD_MESSAGE,
      question: HAZARD_QUESTION,
      items: HAZARD_ITEMS,
      answers: HAZARD_ANSWERS,
    },
    jobCards: await jobCards(world),
    technicians: technicians(world),
    drivers: drivers(world),
    stations: places,
    events: {
      used: world.events.length,
      max: options.maxEvents,
      full: world.events.length >= options.maxEvents - options.reservedEvents,
    },
  };
}
