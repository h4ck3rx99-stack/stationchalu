import {
  CHECK_IDS,
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  TOP_CAUSE_THRESHOLD,
  type CauseId,
  type CheckAnswerId,
  type CheckDefinition,
  type CheckId,
  type RankedCause,
} from "../types";
import type { SwapOutcome } from "./confirm";
import { supersededChecks } from "./features";
import { isModelledAnswer, likelihoodBlock } from "./likelihoods";

export interface AskedCheck {
  readonly checkId: CheckId;
  /** 1-based diagnosis round. */
  readonly round: number;
  /** Null while we wait for the answer. */
  readonly answer: CheckAnswerId | null;
  /** For a battery-swap answer: how it compared with the readings. */
  readonly outcome?: SwapOutcome;
}

export interface CheckHistory {
  readonly currentRound: number;
  /** Every check asked in this case, all rounds. */
  readonly asked: readonly AskedCheck[];
}

/** Our assumption: a check expected to teach us less than this is not worth asking. */
export const MIN_USEFUL_GAIN_BITS = 0.02;
/** Our assumption: a check answered in an earlier round will mostly say the same again. */
export const REPEAT_GAIN_FACTOR = 0.25;

function entropyBits(probabilities: readonly number[]): number {
  return probabilities.reduce((sum, p) => (p > 0 ? sum - p * Math.log2(p) : sum), 0);
}

/** How many bits of uncertainty this check removes on average. */
export function expectedGainBits(ranking: readonly RankedCause[], checkId: CheckId): number {
  const before = entropyBits(ranking.map((cause) => cause.probability));
  let after = 0;
  for (const { p } of Object.values(likelihoodBlock(checkId))) {
    const joint = ranking.map((cause) => cause.probability * p[cause.causeId]);
    const total = joint.reduce((sum, value) => sum + value, 0);
    if (total > 0) after += total * entropyBits(joint.map((value) => value / total));
  }
  return Math.max(0, before - after);
}

/**
 * What to do after a swap answer the readings contradict: ask once more, and
 * after a second conflict in the case never again. Null means no conflict.
 */
export function afterConflict(asked: readonly AskedCheck[], checkId: CheckId): "ask_again" | "use_readings" | null {
  const asks = asked.filter((a) => a.checkId === checkId);
  const conflicts = asks.filter((a) => a.outcome === "conflict").length;
  if (conflicts >= 2) return "use_readings";
  return conflicts === 1 && asks.at(-1)?.outcome === "conflict" ? "ask_again" : null;
}

/**
 * The most informative check per second, or null when nothing useful is left.
 * A check to ask again after a conflict comes first: the batteries are still in place.
 * `allowedChecks` comes from the safety module; this function never adds to it.
 */
export function nextCheck(
  ranking: readonly RankedCause[],
  allowedChecks: readonly CheckDefinition[],
  history: CheckHistory,
): CheckDefinition | null {
  const again = allowedChecks.find((check) => afterConflict(history.asked, check.id) === "ask_again");
  if (again !== undefined) return again;

  const askedThisRound = new Set(
    history.asked.filter((a) => a.round === history.currentRound).map((a) => a.checkId),
  );
  const answeredBefore = new Set(
    history.asked
      .filter((a) => a.answer !== null && isModelledAnswer(a.checkId, a.answer))
      .map((a) => a.checkId),
  );
  const redundant = supersededChecks(ranking[0]?.evidence.map((item) => item.observation) ?? []);

  let best: CheckDefinition | null = null;
  let bestScore = 0;
  // Fixed order, so a tie always goes to the same check.
  for (const checkId of CHECK_IDS) {
    const check = allowedChecks.find((allowed) => allowed.id === checkId);
    if (check === undefined || askedThisRound.has(checkId) || redundant.has(checkId)) continue;
    if (afterConflict(history.asked, checkId) === "use_readings") continue;
    const gain =
      expectedGainBits(ranking, checkId) * (answeredBefore.has(checkId) ? REPEAT_GAIN_FACTOR : 1);
    if (gain < MIN_USEFUL_GAIN_BITS) continue;
    const score = gain / Math.max(1, check.seconds);
    if (score > bestScore + 1e-12) {
      best = check;
      bestScore = score;
    }
  }
  return best;
}

export type StopReason = "top_cause_confident" | "case_limit" | "round_limit" | "no_useful_check";

export interface StopDecision {
  readonly stop: boolean;
  /** Null when diagnosis should go on. */
  readonly reason: StopReason | null;
  readonly topCause: CauseId | null;
  /** True once the case has used all its checks, whatever the reason to stop. */
  readonly caseLimitReached: boolean;
}

/** Decides whether to stop asking and act. What to do next is the caller's decision. */
export function shouldStop(
  ranking: readonly RankedCause[],
  allowedChecks: readonly CheckDefinition[],
  history: CheckHistory,
): StopDecision {
  const top = ranking[0];
  const inRound = history.asked.filter((a) => a.round === history.currentRound).length;
  const caseLimitReached = history.asked.length >= MAX_CHECKS_PER_CASE;

  let reason: StopReason | null = null;
  if (top !== undefined && top.probability >= TOP_CAUSE_THRESHOLD) reason = "top_cause_confident";
  else if (caseLimitReached) reason = "case_limit";
  else if (inRound >= MAX_CHECKS_PER_ROUND) reason = "round_limit";
  else if (nextCheck(ranking, allowedChecks, history) === null) reason = "no_useful_check";

  return { stop: reason !== null, reason, topCause: top?.causeId ?? null, caseLimitReached };
}
