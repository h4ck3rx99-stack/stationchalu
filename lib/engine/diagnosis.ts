/**
 * Everything the engine asks of `core/diagnose` is in this file: the inputs in
 * `answers`, `askedChecks` and `rankNow`, and the decision in `nextStep`.
 */
import type { CaseView } from "../../core/case";
import { nextCheck, rank, shouldStop, type AnswerObservation, type CheckHistory } from "../../core/diagnose";
import { CAUSE_DISPATCH } from "../../core/dispatch/causes";
import { C1_WAIT_MIN_PROBABILITY, needsTechnician } from "../../core/dispatch/needsTechnician";
import { CHECKS, allowedChecks, type CheckPermission } from "../../core/safety";
import {
  NO_ERROR_CODE,
  SLOT_NUMBERS,
  THRESHOLDS,
  TOP_CAUSE_THRESHOLD,
  type CaseState,
  type CauseId,
  type CheckDefinition,
  type CheckId,
  type RankedCause,
  type SlotNumber,
  type SlotReading,
} from "../../core/types";
import { notice } from "./sensors";
import type { World } from "./world";

/** The longest history that diagnosis looks at. */
const DIAGNOSIS_WINDOW_MS = 180_000;

/** The approved check that is also the partner's fix for a cause. */
const FIX_CHECK: Readonly<Partial<Record<CauseId, CheckId>>> = {
  C5: "clear_vents",
  C6: "reseat_connector",
  C7: "put_good_battery_in_bad_slot",
  C8: "put_good_battery_in_bad_slot",
};

type StateChange = Extract<CaseView["timeline"][number]["event"], { type: "case_state_changed" }>;

export function stateChanges(view: CaseView): StateChange[] {
  return view.timeline.flatMap(({ event, accepted }) =>
    accepted && event.type === "case_state_changed" ? [event] : [],
  );
}

/** Where the present trouble began: the last reopening, or the start. Older answers and fixes are history. */
function episodeStart(view: CaseView): number {
  return stateChanges(view).findLast((change) => change.to === "REOPENED")?.seq ?? 0;
}

function answers(view: CaseView): AnswerObservation[] {
  const since = episodeStart(view);
  return view.timeline.flatMap(({ event, accepted }) =>
    accepted && event.type === "check_answered" && event.seq > since
      ? [{ kind: "answer", caseId: event.caseId, checkId: event.checkId, slot: event.slot,
          answer: event.answer, detail: event.detail, observedAtSimTime: event.simTime }]
      : [],
  );
}

function askedChecks(view: CaseView): CheckHistory {
  return { currentRound: view.round, asked: view.checks };
}

function failedFixes(view: CaseView): readonly CauseId[] {
  const since = episodeStart(view);
  const before = stateChanges(view).filter(
    (change) => change.seq < since && change.from === "VERIFYING" && change.to === "DIAGNOSING" && /^C\d+: /.test(change.reason ?? ""),
  ).length;
  return view.failedFixes.slice(before);
}

/** Ranks the causes on readings taken now. */
function rankNow(world: World, view: CaseView): Promise<readonly RankedCause[]> {
  return world.once(`rank ${view.caseId}`, async () =>
    rank({
      reading: await world.reading(),
      history: await world.history(world.now - DIAGNOSIS_WINDOW_MS),
      affectedSlots: view.affectedSlots,
      answers: answers(view),
      failedFixes: failedFixes(view),
    }),
  );
}

const STILL_DIAGNOSING: readonly CaseState[] = ["REPORTED", "DIAGNOSING", "REOPENED"];

/**
 * The ranking to show and to act on. Once a decision was made it stays as it
 * was at that moment: a repaired slot says nothing about what had been wrong.
 */
export async function ranking(world: World, view: CaseView): Promise<readonly RankedCause[]> {
  if (STILL_DIAGNOSING.includes(view.state)) return rankNow(world, view);
  const decided = stateChanges(view).findLast((change) => STILL_DIAGNOSING.includes(change.from));
  if (decided === undefined) return rankNow(world, view);
  const key = `${view.caseId}@${decided.seq}`;
  const known = world.memory.rankings.get(key);
  // An event that is not saved yet may still be dropped, so its ranking is not kept.
  if (known !== undefined) return known;
  const past = world.before(decided.seq);
  const then = past.findCase(view.caseId);
  if (then === undefined) return rankNow(world, view);
  const result = await rankNow(past, then);
  if (world.isSaved(decided.seq)) world.memory.rankings.set(key, result);
  return result;
}

/** True while any case at the station has an open hazard or hazard question: all checks stop. */
export function stationPaused(world: World): boolean {
  return world.openCases.some((view) => view.hazardStatus === "active" || view.hazardStatus === "asking");
}

/** The slot that checks are about: the first reported, else the first that looks faulty. */
export async function focusSlot(world: World, view: CaseView): Promise<SlotNumber | null> {
  return view.affectedSlots[0] ?? notice(await world.reading()).slots[0] ?? null;
}

async function permissions(world: World, view: CaseView): Promise<readonly CheckPermission[]> {
  const reading = await world.reading();
  const focus = await focusSlot(world, view);
  const fresh = (slot: SlotReading): boolean =>
    slot.lastSeen !== null && reading.readAt - slot.lastSeen <= THRESHOLDS.staleAfterMs;
  const others = SLOT_NUMBERS.map((slot) => reading.slots[slot]).filter(
    (slot) => slot.slot !== focus && fresh(slot) && slot.errorCode === NO_ERROR_CODE,
  );
  const slot = focus === null ? null : reading.slots[focus];
  return allowedChecks({
    hazardStatus: stationPaused(world) ? "active" : view.hazardStatus,
    slot: slot ?? { batteryTemp: null, chargerTemp: null },
    slotAvailable: slot?.status !== "offline",
    supplyPresent: reading.supplyPresent,
    otherGoodSlot: emptySlot(others),
    knownGoodBattery:
      others.find((other) => other.battery !== null && (other.current ?? 0) > THRESHOLDS.minChargingCurrentA) ?? null,
  });
}

/** An empty slot has no battery that could be hot, so only its charger temperature matters. */
function emptySlot(slots: readonly SlotReading[]): SlotReading | null {
  return slots.find((slot) => slot.battery === null && slot.status === "idle") ?? null;
}

export interface Permitted {
  readonly check: CheckDefinition | null;
  /** Why it may not be done now, or null. */
  readonly blocked: { readonly hi: string; readonly en: string } | null;
}

/** An approved check, if it is still safe to do right now. */
export async function ifAllowed(world: World, view: CaseView, id: CheckId): Promise<Permitted> {
  const permission = (await permissions(world, view)).find(({ check }) => check.id === id);
  if (permission === undefined || permission.allowed) return { check: CHECKS[id], blocked: null };
  return { check: null, blocked: { hi: permission.reason.reasonHi, en: permission.reason.reasonEn } };
}

export function pendingCheck(view: CaseView): CheckId | null {
  if (view.state !== "DIAGNOSING") return null;
  return view.checks.find((check) => check.round === view.round && check.answer === null)?.checkId ?? null;
}

/** The approved step that a partner can take as the fix, or null. */
export function fixCheck(causeId: CauseId | null): CheckId | null {
  return causeId === null ? null : (FIX_CHECK[causeId] ?? null);
}

/** The last verification failed after a fix by the partner, not by a technician. */
function partnerFixFailed(view: CaseView): boolean {
  const changes = stateChanges(view);
  const failedAt = changes.findLastIndex((change) => change.from === "VERIFYING" && change.to === "DIAGNOSING");
  return failedAt > 0 && changes[failedAt].seq > episodeStart(view) && changes[failedAt - 1].from === "PARTNER_FIX";
}

export type NextStep =
  | { readonly type: "wait" }
  | { readonly type: "ask"; readonly checkId: CheckId }
  | {
      readonly type: "act";
      readonly causeId: CauseId | null;
      readonly route: "PARTNER_FIX" | "WAITING_POWER" | "TECHNICIAN";
    };

/** What a case in DIAGNOSING should do now. */
export async function nextStep(world: World, view: CaseView): Promise<NextStep> {
  const causes = await ranking(world, view);
  const top = causes[0];
  const technician: NextStep = { type: "act", causeId: top?.causeId ?? null, route: "TECHNICIAN" };

  const pending = pendingCheck(view);
  if (pending !== null && !view.technicianRequested) {
    // If the check has become unsafe while we wait, a technician takes over.
    return (await ifAllowed(world, view, pending)).blocked === null ? { type: "wait" } : technician;
  }

  const allowed = (await permissions(world, view)).filter((each) => each.allowed).map((each) => each.check);
  const asked = askedChecks(view);
  const next = nextCheck(causes, allowed, asked);
  const stop = shouldStop(causes, allowed, asked);
  const need = needsTechnician({
    hazardStatus: view.hazardStatus,
    rankedCauses: causes,
    checksUsedInRound: view.checksThisRound,
    checksUsedInCase: view.checksThisCase,
    usefulCheckRemains: next !== null,
    verificationFailedAfterPartnerFix: partnerFixFailed(view),
    partnerRequested: view.technicianRequested,
  });
  if (need.needed && (need.reason === "partner_requested" || need.reason === "failed_verification")) return technician;
  if (!stop.stop && next !== null) return { type: "ask", checkId: next.id };

  // No more questions: act on the best explanation.
  if (top === undefined || top.causeId === "C0") return technician;
  if (top.causeId === "C1") {
    // Never a technician for a clear power cut, even when the checks are used up.
    const clear = top.probability >= (stop.caseLimitReached ? TOP_CAUSE_THRESHOLD : C1_WAIT_MIN_PROBABILITY);
    return clear ? { type: "act", causeId: "C1", route: "WAITING_POWER" } : technician;
  }
  if (stop.caseLimitReached || need.needed) return technician;
  const fix = fixCheck(top.causeId);
  const partnerCan =
    CAUSE_DISPATCH[top.causeId].partnerCanFix && fix !== null && (await ifAllowed(world, view, fix)).blocked === null;
  return partnerCan ? { type: "act", causeId: top.causeId, route: "PARTNER_FIX" } : technician;
}
