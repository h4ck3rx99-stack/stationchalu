/**
 * Everything the engine asks of `core/diagnose` is in this file, after the
 * guide in core/diagnose/index.ts: the inputs in `asks`, `answers` and
 * `diagnosisHistory`, the comparison in `compareSwap` and the decision in
 * `nextStep`.
 */
import { createHash } from "node:crypto";
import { causeFromReason, type CaseView } from "../../core/case";
import { CANNOT_VERIFY } from "../../core/case/rules";
import {
  confirmInCase,
  isSwapCheck,
  nextCheck,
  rank,
  shouldStop,
  swapFollowUp,
  type AnswerObservation,
  type AskedCheck,
  type CheckHistory,
  type DiagnosedCause,
  type SwapFollowUp,
  type SwapOutcome,
} from "../../core/diagnose";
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
  type SlotNumber,
  type SlotReading,
  type StationReading,
} from "../../core/types";
import type { NewLogEvent, PowerQuestionAskedEvent, PowerQuestionClosedEvent } from "./events";
import { notice, readAsEmpty } from "./sensors";
import type { World } from "./world";

/** What diagnosis looks at before now, and before the first swap: the slot's own symptoms. */
const DIAGNOSIS_WINDOW_MS = 180_000;
/**
 * A swap check may wait for hours. Diagnosis judges the start, when the battery
 * goes in, and the last minute before the answer, so the middle of a longer
 * wait is left out.
 */
const WAIT_EDGE_MS = 5 * 60_000;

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

interface Ask {
  readonly check: AskedCheck;
  readonly askedAt: number;
  readonly answerSeq: number | null;
  readonly answeredAt: number | null;
}

/** Every check asked in this case, in order, with its answer and how a swap answer compared. */
function asks(world: World, view: CaseView): readonly Ask[] {
  return world.once(`asks ${view.caseId}`, () => {
    const outcomes = new Map<number, SwapOutcome>();
    for (const event of world.events) if (event.type === "swap_compared") outcomes.set(event.answerSeq, event.outcome);
    const since = episodeStart(view);
    const found: Ask[] = [];
    // The fold keeps one check per request, in the same order.
    for (const { event, accepted } of view.timeline) {
      if (event.type === "check_requested") {
        found.push({ check: view.checks[found.length], askedAt: event.simTime, answerSeq: null, answeredAt: null });
      } else if (event.type === "check_answered" && accepted) {
        const index = found.findLastIndex((ask) => ask.check.checkId === event.checkId && ask.answerSeq === null);
        if (index < 0) continue;
        // An outcome from before a reopening must not lead to asking again now.
        const outcome = event.seq > since ? outcomes.get(event.seq) : undefined;
        found[index] = {
          ...found[index],
          check: { ...found[index].check, ...(outcome === undefined ? {} : { outcome }) },
          answerSeq: event.seq,
          answeredAt: event.simTime,
        };
      }
    }
    return found;
  });
}

function askedChecks(world: World, view: CaseView): CheckHistory {
  return { currentRound: view.round, asked: asks(world, view).map((ask) => ask.check) };
}

/**
 * Where a wait for power last ended with the partner saying that it is back.
 * What was seen before that describes the power cut, not what is wrong now.
 */
export function powerBack(world: World, view: CaseView): PowerQuestionClosedEvent | null {
  const start = episodeStart(view);
  const resumed = stateChanges(view).findLast(
    (change) => change.from === "WAITING_POWER" && change.to === "DIAGNOSING" && change.seq > start,
  );
  if (resumed === undefined) return null;
  return world.events.findLast((event): event is PowerQuestionClosedEvent =>
    event.type === "power_question_closed" && event.caseId === view.caseId && event.seq < resumed.seq && event.outcome === "yes") ?? null;
}

function answers(world: World, view: CaseView): AnswerObservation[] {
  const back = powerBack(world, view);
  // Power in the area is the same fact as power at the neighbours.
  const said: AnswerObservation[] = back === null ? [] : [
    { kind: "answer", caseId: view.caseId, checkId: "check_neighbour_power", slot: null, answer: "yes", detail: null, observedAtSimTime: back.simTime },
  ];
  return [...said, ...checkAnswers(world, view, back?.seq ?? episodeStart(view))];
}

function checkAnswers(world: World, view: CaseView, since: number): AnswerObservation[] {
  const askedAt = new Map(asks(world, view).map((ask) => [ask.answerSeq, ask.askedAt]));
  return view.timeline.flatMap(({ event, accepted }) =>
    accepted && event.type === "check_answered" && event.seq > since
      ? [{ kind: "answer", caseId: event.caseId, checkId: event.checkId, slot: event.slot, answer: event.answer,
          detail: event.detail, observedAtSimTime: event.simTime, askedAtSimTime: askedAt.get(event.seq) }]
      : [],
  );
}

/** What the partner said about power at the neighbours when asked during a wait for power. */
function neighbourReplies(world: World, view: CaseView): AnswerObservation[] {
  const since = powerBack(world, view)?.seq ?? episodeStart(view);
  return world.events.flatMap((event) =>
    event.type === "power_question_closed" && event.caseId === view.caseId && event.seq > since && event.actor === "partner" && event.about === "neighbours"
      ? [{ kind: "answer", caseId: view.caseId, checkId: "check_neighbour_power", slot: null, answer: event.outcome, detail: null, observedAtSimTime: event.simTime }]
      : [],
  );
}

/** The swap checks of the present trouble. The last one may still wait for its answer. */
function swapAsks(world: World, view: CaseView): readonly Ask[] {
  const since = stateChanges(view).findLast((change) => change.to === "REOPENED")?.simTime ?? 0;
  return asks(world, view).filter(
    (ask) => isSwapCheck(ask.check.checkId) && ask.askedAt >= since && (ask.answerSeq !== null || ask.check.round === view.round),
  );
}

/** The last 3 minutes, 3 minutes before the first swap, and everything while a swap check was open. */
async function diagnosisHistory(world: World, view: CaseView): Promise<readonly StationReading[]> {
  const spans: [number, number][] = [[world.now - DIAGNOSIS_WINDOW_MS, world.now]];
  swapAsks(world, view).forEach(({ askedAt, answeredAt }, index) => {
    const from = askedAt - (index === 0 ? DIAGNOSIS_WINDOW_MS : 30_000);
    const to = answeredAt ?? world.now;
    if (to - askedAt <= 2 * WAIT_EDGE_MS) spans.push([from, to]);
    else spans.push([from, askedAt + WAIT_EDGE_MS], [to - WAIT_EDGE_MS, to]);
  });
  const byTime = new Map<number, StationReading>();
  for (const [from, to] of spans) for (const reading of await world.history(from, to)) byTime.set(reading.readAt, reading);
  // The reading that led to the check is taken between two regular ones. Without
  // it, a fault noticed at once would look healthy "before the swap".
  for (const { askedAt } of swapAsks(world, view)) byTime.set(askedAt, await world.readingAt(askedAt));
  return [...byTime.values()].sort((a, b) => a.readAt - b.readAt);
}

/** Compares a swap answer that was just added with the readings. Null if it is not a swap answer. */
export async function compareSwap(world: World, caseId: string): Promise<NewLogEvent | null> {
  const view = world.findCase(caseId);
  const ask = view === undefined ? undefined : asks(world, view).findLast((each) => each.answerSeq !== null);
  if (view === undefined || ask === undefined || ask.answerSeq === null) return null;
  const { checkId } = ask.check;
  const all = answers(world, view);
  const answer = all.findLast((each) => each.checkId === checkId);
  if (!isSwapCheck(checkId) || answer === undefined) return null;
  const { outcome } = confirmInCase({ ...answer, checkId }, all, await diagnosisHistory(world, view), view.affectedSlots);
  return {
    type: "swap_compared", simTime: world.now, sessionId: world.sessionId, actor: "system",
    caseId, checkId, answerSeq: ask.answerSeq, outcome,
  };
}

/** Why the check that is open now is a repeat, or null if it is not one. */
export function followUp(world: World, view: CaseView): SwapFollowUp | null {
  const pending = pendingCheck(view);
  if (pending === null) return null;
  const { asked } = askedChecks(world, view);
  const last = asked.findLastIndex((each) => each.checkId === pending && each.answer === null);
  return swapFollowUp(asked.slice(0, last), pending);
}

/** The fixes that failed in the present trouble. The log names the cause at the start of the reason. */
export function failedFixes(view: CaseView): readonly CauseId[] {
  const since = episodeStart(view);
  return stateChanges(view).flatMap((change) =>
    change.seq > since && change.from === "VERIFYING" && change.to === "DIAGNOSING" ? (causeFromReason(change.reason) ?? []) : [],
    // The power did return, or there would have been no verification. Waiting for it did not fail.
  ).filter((causeId) => causeId !== "C1");
}

/** The station had power at some reading between `from` and `to`. */
async function hadPower(world: World, from: number, to: number): Promise<boolean> {
  return (await world.history(from, to)).some((reading) => reading.supplyPresent === true);
}

/** Without supply, answers from before it went are about another fault. They count again once it is back. */
async function currentAnswers(world: World, view: CaseView): Promise<AnswerObservation[]> {
  const all = answers(world, view);
  if ((await world.reading()).supplyPresent !== false) return all;
  const kept: AnswerObservation[] = [];
  for (const each of all) {
    if (!(await hadPower(world, each.observedAtSimTime, world.now))) kept.push(each);
  }
  return kept;
}

/** What the partner said about power at the neighbours, in a check or a wait, since the supply went. Oldest first. */
export async function saidOfNeighbours(world: World, view: CaseView): Promise<readonly AnswerObservation[]> {
  const began = stateChanges(view).at(-1)?.simTime ?? world.now;
  const inChecks = checkAnswers(world, view, powerBack(world, view)?.seq ?? episodeStart(view)).filter((each) => each.checkId === "check_neighbour_power");
  const said: AnswerObservation[] = [];
  for (const each of [...inChecks, ...neighbourReplies(world, view)]) {
    if (!(await hadPower(world, each.observedAtSimTime, began))) said.push(each);
  }
  return said.sort((a, b) => a.observedAtSimTime - b.observedAtSimTime);
}

/** The station had supply when this verification began, and has none now. */
export async function supplyWentInCheck(world: World, view: CaseView): Promise<boolean> {
  if (view.verifyingSince === null || (await world.reading()).supplyPresent !== false) return false;
  return (await world.readingAt(view.verifyingSince)).supplyPresent === true;
}

/**
 * The supply is gone, and an area power cut is at least as likely as everything
 * else together. Then nobody has to come: waiting is all there is to do.
 */
export async function clearPowerCut(world: World, view: CaseView): Promise<boolean> {
  if ((await world.reading()).supplyPresent !== false) return false;
  const top = (await rankNow(world, view))[0];
  return top?.causeId === "C1" && top.probability >= C1_WAIT_MIN_PROBABILITY;
}

/**
 * The partner says that the station has no power and the neighbours do, and
 * nothing comes from the station. The reading that began the wait showed no
 * supply, and that is still what is known. Null in every other case.
 */
async function lastWordOfATrip(world: World, view: CaseView, said: readonly AnswerObservation[]): Promise<StationReading | null> {
  const began = stateChanges(view).findLast((change) => change.to === "WAITING_POWER");
  if (began === undefined || said.at(-1)?.answer !== "yes" || (await world.reading()).supplyPresent !== null) return null;
  const last = await world.before(began.seq).reading();
  // The link is what is lost since then.
  return last.supplyPresent === false ? { ...last, networkUp: false } : null;
}

/** Ranks the causes on readings taken now. */
function rankNow(world: World, view: CaseView): Promise<readonly DiagnosedCause[]> {
  return world.once(`rank ${view.caseId}`, async () => {
    const open = swapAsks(world, view).findLast((ask) => ask.answerSeq === null);
    const replies = new Set(neighbourReplies(world, view).map((each) => each.observedAtSimTime));
    // From a wait for power. The ones from checks are among the current answers already.
    const said = replies.size === 0 ? [] : (await saidOfNeighbours(world, view)).filter((each) => replies.has(each.observedAtSimTime));
    const trip = await lastWordOfATrip(world, view, said);
    const history = await diagnosisHistory(world, view);
    return rank({
      reading: trip ?? (await world.reading()),
      history: trip === null ? history : history.filter((each) => each.readAt <= trip.readAt),
      affectedSlots: view.affectedSlots,
      answers: [...(await currentAnswers(world, view)), ...said],
      failedFixes: failedFixes(view),
      ...(open === undefined ? {} : { pendingSwapAskedAt: open.askedAt }),
    });
  });
}

const STILL_DIAGNOSING: readonly CaseState[] = ["REPORTED", "DIAGNOSING", "REOPENED"];

/**
 * The move to a technician out of a check, if the station was silent then, or
 * out of a wait for power that had not ended.
 * What had been wrong before is no longer the first problem: this technician
 * must be one who can bring the station back.
 */
async function calledToBringItBack(world: World, changes: readonly StateChange[]): Promise<StateChange | undefined> {
  const last = changes.findLast((change) => change.to === "TECHNICIAN" || change.to === "DIAGNOSING");
  if (last?.to !== "TECHNICIAN" || (last.from !== "VERIFYING" && last.from !== "WAITING_POWER")) return undefined;
  const { lastSeen, readAt, supplyPresent } = await world.readingAt(last.simTime);
  if (last.from === "WAITING_POWER" && supplyPresent === false) return last;
  return lastSeen === null || readAt - lastSeen > THRESHOLDS.staleAfterMs ? last : undefined;
}

/**
 * The ranking to show and to act on. Once a decision was made it stays as it
 * was at that moment: a repaired slot says nothing about what had been wrong.
 */
export async function ranking(world: World, view: CaseView): Promise<readonly DiagnosedCause[]> {
  if (STILL_DIAGNOSING.includes(view.state)) return rankNow(world, view);
  const changes = stateChanges(view);
  const decided =
    (await calledToBringItBack(world, changes)) ??
    changes.findLast((change) => STILL_DIAGNOSING.includes(change.from) || change.to === "WAITING_POWER");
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
  // After a swap another battery may be in the slot, so look at it as it was before.
  const firstSwap = swapAsks(world, view)[0];
  const reading = firstSwap === undefined ? await world.reading() : await world.readingAt(firstSwap.askedAt);
  return view.affectedSlots[0] ?? notice(reading).slots[0] ?? null;
}

/**
 * The battery that was in a slot when the present trouble was reported. This is
 * the suspect in a battery fault, wherever it is now.
 */
export async function suspectBattery(world: World, view: CaseView, slot: SlotNumber): Promise<string | null> {
  // By order and not by time: a battery may have been placed in the same moment.
  const began = stateChanges(view).findLast((change) => change.to === "REOPENED")?.seq ?? view.timeline[0].event.seq;
  const reading = await world.once(`reported ${view.caseId}`, () => world.before(began).reading());
  return reading.slots[slot].battery?.id || null;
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
    // In an empty slot only the charger is near the hands, so its temperature counts for both.
    slot: slot === null
      ? { batteryTemp: null, chargerTemp: null }
      : { chargerTemp: slot.chargerTemp, batteryTemp: readAsEmpty(slot) ? slot.chargerTemp : slot.batteryTemp },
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

/**
 * Names the check or fix step that is open now: the event that opened it. The
 * same check asked again is another question, with another id.
 */
export function openQuestion(world: World, view: CaseView): string | null {
  if (view.state === "PARTNER_FIX") {
    const began = stateChanges(view).findLast((change) => change.to === "PARTNER_FIX")?.seq ?? null;
    return fixCheck(view.actingCause) === null ? null : questionId(world, began);
  }
  return pendingCheck(view) === null ? null : questionId(world, lastEvent(view, "check_requested"));
}

/** Names the open danger question in the same way. */
export function openDangerQuestion(world: World, view: CaseView): string | null {
  return view.hazardStatus === "asking" ? questionId(world, lastEvent(view, "hazard_question_asked")) : null;
}

/**
 * True only if this very question was asked in this case, it ended as a danger,
 * and a technician signed that danger off afterwards. Found by the id alone: the
 * order of the log decides, and no clock.
 */
export function dangerSignedOff(world: World, view: CaseView, id: string): boolean {
  const log = view.timeline.flatMap(({ event, accepted }) => (accepted ? [event] : []));
  const asked = log.findIndex((event) => event.type === "hazard_question_asked" && questionId(world, event.seq) === id);
  if (asked === -1) return false;
  // What the question ended with. After a "No", a later sign-off was about something else.
  const ended = log.findIndex((event, index) => index > asked && event.type === "hazard_status_changed");
  const outcome = log[ended];
  if (outcome?.type !== "hazard_status_changed" || outcome.status !== "active") return false;
  return log.some((event, index) => index > ended && event.type === "technician_sign_off");
}

/** Names one message that asks whether the power is back. The next message has another id. */
export function powerQuestionId(world: World, asked: PowerQuestionAskedEvent): string | null {
  return questionId(world, asked.seq);
}

/**
 * Event numbers start again after a reset, but the seed of the session is new
 * and random. Together they never name two questions. Hashed, so that the id
 * gives neither away.
 */
function questionId(world: World, seq: number | null): string | null {
  if (seq === null) return null;
  const start = world.events.find((event) => event.type === "session_started");
  return createHash("sha256").update(`${start?.seed}:${seq}`).digest("hex").slice(0, 16);
}

function lastEvent(view: CaseView, type: "check_requested" | "hazard_question_asked"): number | null {
  return view.timeline.findLast(({ event, accepted }) => accepted && event.type === type)?.event.seq ?? null;
}

/**
 * Like `ifAllowed`, for a check that the partner is already doing. The battery
 * or slot it needed is in use by now, so only danger or a lost supply stops it.
 */
export async function ifStillSafe(world: World, view: CaseView, id: CheckId): Promise<Permitted> {
  const permission = (await permissions(world, view)).find(({ check }) => check.id === id);
  const underWay = permission?.allowed === false && ["no_other_slot", "no_known_good_battery"].includes(permission.reason.type);
  return underWay ? { check: CHECKS[id], blocked: null } : ifAllowed(world, view, id);
}

/** The approved step that a partner can take as the fix, or null. */
export function fixCheck(causeId: CauseId | null): CheckId | null {
  return causeId === null ? null : (FIX_CHECK[causeId] ?? null);
}

/** The last verification failed after a fix by the partner, not by a technician. */
function partnerFixFailed(view: CaseView): boolean {
  const changes = stateChanges(view);
  // "Cannot verify" says nothing about the fix, so the partner may go on.
  const failedAt = changes.findLastIndex(
    (change) => change.from === "VERIFYING" && change.to === "DIAGNOSING" && !change.reason?.startsWith(CANNOT_VERIFY),
  );
  if (failedAt < 1 || changes[failedAt].seq <= episodeStart(view)) return false;
  // Look past every power cut in between, to who made the fix.
  let began = failedAt - 1;
  while (began > 0 && changes[began].from === "WAITING_POWER" && changes[began - 1].from === "VERIFYING") began -= 2;
  if (began < 0) return false;
  if (changes[began].from !== "WAITING_POWER") return changes[began].from === "PARTNER_FIX";
  // The cut came before the partner said that it is done. A cause is named only if the fix was in place.
  return began > 0 && changes[began - 1].from === "PARTNER_FIX" && ![null, "C1"].includes(causeFromReason(changes[began].reason));
}

export type NextStep =
  | { readonly type: "wait" }
  /** A power cut interrupts what was going on. */
  | { readonly type: "power_lost" }
  /** `again`: a swap check repeated because its first answer could not be used. */
  | { readonly type: "ask"; readonly checkId: CheckId; readonly again: boolean }
  | {
      readonly type: "act";
      readonly causeId: CauseId | null;
      readonly route: "PARTNER_FIX" | "WAITING_POWER" | "TECHNICIAN";
    };

/** The partner asked for a technician, and none has been called since. */
export function asksForTechnician(view: CaseView): boolean {
  const called = stateChanges(view).findLast((change) => change.to === "TECHNICIAN")?.seq ?? 0;
  return view.timeline.some(({ event, accepted }) => accepted && event.type === "technician_requested" && event.seq > called);
}

/** What a case in DIAGNOSING should do now. */
export async function nextStep(world: World, view: CaseView): Promise<NextStep> {
  const causes = await ranking(world, view);
  const top = causes[0];
  const technician: NextStep = { type: "act", causeId: top?.causeId ?? null, route: "TECHNICIAN" };

  const pending = pendingCheck(view);
  if (pending !== null && !asksForTechnician(view)) {
    const safe = (await ifStillSafe(world, view, pending)).blocked === null;
    if (await clearPowerCut(world, view)) {
      // The power went while the check was open, so its answer says nothing any more.
      const askedAt = asks(world, view).findLast((ask) => ask.answerSeq === null)?.askedAt ?? world.now;
      if (!safe || (await world.readingAt(askedAt)).supplyPresent === true) return { type: "power_lost" };
    }
    // If the check has become unsafe while we wait, a technician takes over.
    return safe ? { type: "wait" } : technician;
  }

  // Whether the area has power was answered a moment ago.
  const answered = powerBack(world, view) !== null || neighbourReplies(world, view).at(-1)?.answer === "yes";
  const known = answered ? "check_neighbour_power" : null;
  const allowed = (await permissions(world, view)).filter((each) => each.allowed && each.check.id !== known).map((each) => each.check);
  const asked = askedChecks(world, view);
  const next = nextCheck(causes, allowed, asked);
  const stop = shouldStop(causes, allowed, asked);
  const need = needsTechnician({
    hazardStatus: view.hazardStatus,
    rankedCauses: causes,
    checksUsedInRound: view.checksThisRound,
    checksUsedInCase: view.checksThisCase,
    usefulCheckRemains: next !== null,
    verificationFailedAfterPartnerFix: partnerFixFailed(view),
    // In a power cut, an earlier request was for the visit that has been made.
    partnerRequested: (await clearPowerCut(world, view)) ? asksForTechnician(view) : view.technicianRequested,
  });
  if (need.needed && (need.reason === "partner_requested" || need.reason === "failed_verification")) return technician;
  if (!stop.stop && next !== null) return { type: "ask", checkId: next.id, again: swapFollowUp(asked.asked, next.id) !== null };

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
