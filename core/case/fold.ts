/**
 * Rebuilds a case from the event log. The log is checked, not trusted: an event
 * that breaks a rule changes nothing and is listed in `rejected`.
 */
import {
  SLOT_NUMBERS,
  THRESHOLDS,
  type CaseState,
  type CauseId,
  type CheckAnswerId,
  type CheckId,
  type HazardStatus,
  type SimTime,
  type SlotNumber,
  type StationEvent,
} from "../types";
import { closingBlockers, type ClosingFacts } from "../verify/closing";
import { slotsToVerify, type VerificationPlan } from "../verify/slots";
import { ALLOWED_MOVES, CANNOT_VERIFY, causeFromReason, repeatProblem } from "./rules";

export interface CaseCheck {
  readonly checkId: CheckId;
  /** 1-based diagnosis round. */
  readonly round: number;
  readonly slot: SlotNumber | null;
  /** Null while we wait for the answer. */
  readonly answer: CheckAnswerId | null;
  /** True if this check had already been asked in the same round. */
  readonly repeat: boolean;
}

export interface TimelineItem {
  readonly event: StationEvent;
  readonly accepted: boolean;
  /** Why it was rejected, or null. */
  readonly problem: string | null;
}

export interface CaseView {
  readonly caseId: string;
  readonly sessionId: string;
  readonly stationId: string;
  readonly state: CaseState;
  /** 1-based diagnosis round; goes up after a verification that did not pass, or a reopening. */
  readonly round: number;
  readonly checks: readonly CaseCheck[];
  readonly checksThisRound: number;
  readonly checksThisCase: number;
  readonly hazardStatus: HazardStatus;
  /** True once the case has had a hazard, also after sign-off and after reopening. */
  readonly hadHazard: boolean;
  /** Deadline of the open hazard question, or null. */
  readonly hazardDeadline: SimTime | null;
  /** The cause now being acted on or verified. */
  readonly actingCause: CauseId | null;
  /** One entry per failed fix, oldest first. */
  readonly failedFixes: readonly CauseId[];
  readonly affectedSlots: readonly SlotNumber[];
  readonly technicianId: string | null;
  readonly technicianRequested: boolean;
  /** Start of the current verification, or null when not verifying. */
  readonly verifyingSince: SimTime | null;
  readonly slotChangedAt: Readonly<Partial<Record<SlotNumber, SimTime>>>;
  /** What must be shown working. During a case its slots only ever grow, also after reopening. */
  readonly plan: VerificationPlan;
  /** What the one closing rule needs to know from the log. */
  readonly closing: ClosingFacts;
  /** Every battery ever taken out of service at this station. */
  readonly retiredBatteryIds: readonly string[];
  readonly closedAt: SimTime | null;
  readonly verifiedSlots: readonly SlotNumber[];
  readonly lastEventAt: SimTime;
  readonly timeline: readonly TimelineItem[];
  readonly rejected: readonly TimelineItem[];
  /** The events this view was built from. The gate folds them again itself. */
  readonly events: readonly StationEvent[];
}

/** What the log says about the batteries of one station, whichever case it was for. */
interface StationBatteries {
  /** Batteries placed by an event, by the slot that holds them. */
  readonly placed: Map<SlotNumber, string>;
  readonly retired: Set<string>;
}

interface Draft {
  readonly caseId: string;
  readonly stationId: string;
  readonly timeline: TimelineItem[];
  lastEventAt: SimTime;
  state: CaseState;
  round: number;
  checks: CaseCheck[];
  hazardStatus: HazardStatus;
  hadHazard: boolean;
  hazardBeforeQuestion: HazardStatus;
  hazardDeadline: SimTime | null;
  actingCause: CauseId | null;
  failedFixes: CauseId[];
  affectedSlots: Set<SlotNumber>;
  /** True once any report or hazard named no slot, so the fault could be anywhere. */
  slotUnknown: boolean;
  /** Every slot this case has ever had to verify. Slots are only added. */
  mustVerify: Set<SlotNumber>;
  technicianId: string | null;
  technicianRequested: boolean;
  verifyingSince: SimTime | null;
  slotChangedAt: Partial<Record<SlotNumber, SimTime>>;
  /** Every slot that was given a battery during the case, even if it has left again. */
  refilled: Set<SlotNumber>;
  /** Batteries retired during the case, with the slot they came from if known. */
  retired: { batteryId: string; slot: SlotNumber | null }[];
  closedAt: SimTime | null;
  verifiedSlots: readonly SlotNumber[];
}

function planFor(draft: Draft): VerificationPlan {
  const plan = slotsToVerify({
    causeId: draft.actingCause,
    affectedSlots: draft.slotUnknown ? [] : [...draft.affectedSlots],
    refilledSlots: [...draft.refilled],
  });
  return { ...plan, slots: SLOT_NUMBERS.filter((slot) => draft.mustVerify.has(slot) || plan.slots.includes(slot)) };
}

function hazardOpen(draft: Draft): boolean {
  return draft.hazardStatus === "active" || draft.hazardStatus === "asking";
}

function blockingHazard(draft: Draft, all: Iterable<Draft>): string | null {
  for (const other of all) {
    if (other !== draft && other.stationId === draft.stationId && hazardOpen(other)) return other.caseId;
  }
  return null;
}

/**
 * One bad battery must be retired per affected slot. It may have been moved
 * for a check first, so one retired from a refilled slot counts too.
 */
function awaitingRetirement(draft: Draft): (SlotNumber | null)[] {
  if (!planFor(draft).retireBadBattery) return [];
  if (draft.slotUnknown || draft.affectedSlots.size === 0) return draft.retired.length > 0 ? [] : [null];
  const fromAffected = new Set(draft.retired.map((battery) => battery.slot));
  const moved = new Set(
    draft.retired
      .filter(({ slot }) => slot === null || (draft.refilled.has(slot) && !draft.affectedSlots.has(slot)))
      .map((battery) => battery.batteryId),
  );
  return SLOT_NUMBERS.filter((slot) => draft.affectedSlots.has(slot) && !fromAffected.has(slot)).slice(moved.size);
}

function touch(draft: Draft, slot: SlotNumber | null, at: SimTime): void {
  for (const each of slot === null ? SLOT_NUMBERS : [slot]) {
    draft.slotChangedAt[each] = Math.max(at, draft.slotChangedAt[each] ?? -Infinity);
  }
}

/** Follows batteries around the station. Returns the slots that lost their battery. */
function trackBatteries(batteries: StationBatteries, event: StationEvent): SlotNumber[] {
  let batteryId: string;
  if (event.type === "battery_placed") batteryId = event.battery.id;
  else if (event.type === "battery_removed" || event.type === "battery_taken_out_of_service") batteryId = event.batteryId;
  else return [];
  const left = [...batteries.placed].filter(([, id]) => id === batteryId).map(([slot]) => slot);
  for (const slot of left) batteries.placed.delete(slot);
  if (event.type === "battery_placed") batteries.placed.set(event.slot, batteryId);
  if (event.type === "battery_taken_out_of_service") batteries.retired.add(batteryId);
  return left;
}

/** Physical changes that restart the 3 minutes. Injected faults are never read here. */
function applyStationEvent(draft: Draft, event: StationEvent): void {
  switch (event.type) {
    case "battery_placed":
      // Between closing and reopening these are ordinary swaps by drivers.
      if (draft.state !== "CLOSED") draft.refilled.add(event.slot);
      touch(draft, event.slot, event.simTime);
      break;
    case "battery_removed":
      touch(draft, event.slot, event.simTime);
      break;
    case "battery_taken_out_of_service":
      draft.retired.push({ batteryId: event.batteryId, slot: event.slot });
      touch(draft, event.slot, event.simTime);
      break;
    case "connector_reseated":
    case "vents_cleared":
      touch(draft, event.slot, event.simTime);
      break;
    case "fault_repaired": {
      // A battery fault moves with its battery, so its slot may be out of date.
      const inBattery = event.causeId === "C7" || event.causeId === "C8" || event.causeId === "C9";
      touch(draft, inBattery ? null : event.slot, event.simTime);
      break;
    }
  }
}

function enterHazard(draft: Draft): void {
  draft.state = "HAZARD";
  draft.hazardStatus = "active";
  draft.hadHazard = true;
  draft.hazardDeadline = null;
  draft.verifyingSince = null;
}

function moveTo(draft: Draft, event: Extract<StationEvent, { type: "case_state_changed" }>): string | null {
  const { from, to, simTime } = event;
  // Either hazard event may come first; the second only confirms it.
  if (to === "HAZARD" && draft.state === "HAZARD") return null;
  if (from !== draft.state) return `the case is ${draft.state}, not ${from}`;
  if (!ALLOWED_MOVES[draft.state].includes(to)) return `${from} cannot become ${to}`;
  if (draft.state === "HAZARD" && draft.hazardStatus !== "signed_off") {
    return "a hazard needs technician sign-off";
  }
  if (to === "HAZARD") {
    enterHazard(draft);
    return null;
  }
  if (to === "REOPENED") {
    if (draft.closedAt === null || simTime - draft.closedAt > THRESHOLDS.reopenWindowMs) {
      return "the case closed too long ago to reopen";
    }
    draft.hazardStatus = "none";
    draft.closedAt = null;
    draft.retired = [];
    draft.technicianId = null;
    draft.technicianRequested = false;
  }
  if (to === "DIAGNOSING") {
    // "Cannot verify" is not a failed fix: nothing was learned about the cause.
    const failed = draft.state === "VERIFYING" && !event.reason?.startsWith(CANNOT_VERIFY);
    if (failed && draft.actingCause !== null) draft.failedFixes.push(draft.actingCause);
    if (draft.state !== "REPORTED") draft.round += 1;
    draft.actingCause = null;
  } else {
    draft.actingCause = causeFromReason(event.reason) ?? draft.actingCause;
  }
  draft.verifyingSince = to === "VERIFYING" ? simTime : null;
  draft.state = to;
  return null;
}

function closingFacts(draft: Draft, batteries: StationBatteries, all: Iterable<Draft>): ClosingFacts {
  const { slots } = planFor(draft);
  return {
    state: draft.state,
    hazardStatus: draft.hazardStatus,
    hazardInCase: blockingHazard(draft, all),
    awaitingRetirement: awaitingRetirement(draft),
    retiredInSlots: [...batteries.placed]
      .filter(([, batteryId]) => batteries.retired.has(batteryId))
      .map(([slot, batteryId]) => ({ slot, batteryId })),
    slots,
    notBefore: Math.max(draft.verifyingSince ?? Infinity, ...slots.map((slot) => draft.slotChangedAt[slot] ?? -Infinity)),
  };
}

function close(
  draft: Draft,
  event: Extract<StationEvent, { type: "case_closed" }>,
  facts: ClosingFacts,
): string | null {
  const [blocker] = closingBlockers(facts, event);
  if (blocker !== undefined) return blocker.reason;
  draft.state = "CLOSED";
  draft.closedAt = event.simTime;
  draft.verifiedSlots = facts.slots;
  draft.verifyingSince = null;
  return null;
}

/** Applies one event of this case. Returns why it was rejected, or null. */
function applyCaseEvent(draft: Draft, event: StationEvent, facts: () => ClosingFacts): string | null {
  switch (event.type) {
    case "case_reported":
      if (event.affectedSlots.length === 0) draft.slotUnknown = true;
      for (const slot of event.affectedSlots) draft.affectedSlots.add(slot);
      return null;
    case "check_requested": {
      const { checkId } = event;
      const repeat = draft.checks.some((check) => check.checkId === checkId && check.round === draft.round);
      const problem = repeat ? repeatProblem(checkId, draft.checks) : null;
      // Counted even when something is wrong: the limits must never be too generous.
      draft.checks.push({ checkId, round: draft.round, slot: null, answer: null, repeat });
      return draft.state === "DIAGNOSING" ? problem : `a check was asked while ${draft.state}`;
    }
    case "check_answered": {
      const index = draft.checks.findLastIndex(
        (check) => check.checkId === event.checkId && check.round === draft.round && check.answer === null,
      );
      if (index < 0) return "no such check is waiting for an answer";
      draft.checks[index] = { ...draft.checks[index], slot: event.slot, answer: event.answer };
      return null;
    }
    case "technician_requested":
      draft.technicianRequested = true;
      return null;
    case "technician_assigned":
      if (draft.state !== "TECHNICIAN" && draft.state !== "HAZARD") return `no technician is needed while ${draft.state}`;
      draft.technicianId = event.technicianId;
      return null;
    case "technician_sign_off":
      if ((event.actor as string) !== "technician") return "only a technician may sign off";
      if (draft.state !== "TECHNICIAN" && draft.state !== "HAZARD") return `nothing to sign off while ${draft.state}`;
      if (draft.technicianId === null || event.technicianId !== draft.technicianId) {
        return "this technician is not assigned to the case";
      }
      if (draft.hazardStatus === "active") draft.hazardStatus = "signed_off";
      return null;
    case "hazard_question_asked":
      if (draft.hazardStatus === "active" || draft.hazardStatus === "asking") return "a hazard is already open";
      if (draft.state === "CLOSED") return "the case is closed";
      draft.hazardBeforeQuestion = draft.hazardStatus;
      draft.hazardStatus = "asking";
      draft.hazardDeadline = event.deadlineSimTime;
      return null;
    case "hazard_status_changed":
      if (draft.state === "CLOSED") return "the case is closed";
      if (event.status === "active") {
        enterHazard(draft);
        // A hazard with no slot could be anywhere, so the whole station must prove itself.
        if (event.slot === null) draft.slotUnknown = true;
        else draft.affectedSlots.add(event.slot);
        return null;
      }
      if (event.status === "none" && draft.hazardStatus === "asking") {
        draft.hazardStatus = draft.hazardBeforeQuestion;
        draft.hazardDeadline = null;
        return null;
      }
      return event.status === draft.hazardStatus ? null : "only technician sign-off clears a hazard";
    case "case_state_changed":
      return moveTo(draft, event);
    case "case_closed":
      return close(draft, event, facts());
    default:
      return null;
  }
}

/** Ids of all cases in the log, oldest first. */
export function caseIds(events: readonly StationEvent[]): string[] {
  const reports = events.filter((event) => event.type === "case_reported").sort((a, b) => a.seq - b.seq);
  return [...new Set(reports.map((event) => event.caseId))];
}

function newDraft(caseId: string, stationId: string): Draft {
  return {
    caseId,
    stationId,
    timeline: [],
    lastEventAt: -Infinity,
    state: "REPORTED",
    round: 1,
    checks: [],
    hazardStatus: "none",
    hadHazard: false,
    hazardBeforeQuestion: "none",
    hazardDeadline: null,
    actingCause: null,
    failedFixes: [],
    affectedSlots: new Set(),
    slotUnknown: false,
    mustVerify: new Set(),
    technicianId: null,
    technicianRequested: false,
    verifyingSince: null,
    slotChangedAt: {},
    refilled: new Set(),
    retired: [],
    closedAt: null,
    verifiedSlots: [],
  };
}

/**
 * Rebuilds one case; without `caseId`, the newest. Throws a RangeError if the
 * log has no such case. Pass one session's events, all of them: every case is
 * replayed together, because a hazard in one stops the others from closing.
 */
export function foldCase(events: readonly StationEvent[], caseId?: string): CaseView {
  const id = caseId ?? caseIds(events).at(-1);
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const sessionId = ordered.find((event) => event.type === "case_reported" && event.caseId === id)?.sessionId;
  const drafts = new Map<string, Draft>();
  const stations = new Map<string, StationBatteries>();
  const batteriesOf = (stationId: string): StationBatteries => {
    const known = stations.get(stationId) ?? { placed: new Map(), retired: new Set() };
    stations.set(stationId, known);
    return known;
  };

  for (const event of ordered) {
    if (event.sessionId !== sessionId) continue;
    if (event.type === "case_reported" && !drafts.has(event.caseId)) {
      drafts.set(event.caseId, newDraft(event.caseId, event.stationId));
    }
    const emptied = "stationId" in event ? trackBatteries(batteriesOf(event.stationId), event) : [];
    for (const draft of drafts.values()) {
      draft.lastEventAt = Math.max(draft.lastEventAt, event.simTime);
      if ("caseId" in event && event.caseId !== null) {
        if (event.caseId !== draft.caseId) continue;
        const problem = applyCaseEvent(draft, event, () => closingFacts(draft, batteriesOf(draft.stationId), drafts.values()));
        draft.timeline.push({ event, accepted: problem === null, problem });
      } else if ("stationId" in event && event.stationId === draft.stationId) {
        for (const slot of emptied) touch(draft, slot, event.simTime);
        applyStationEvent(draft, event);
      } else {
        continue;
      }
      for (const slot of planFor(draft).slots) draft.mustVerify.add(slot);
    }
  }

  const draft = id === undefined ? undefined : drafts.get(id);
  if (draft === undefined || sessionId === undefined) throw new RangeError(`No case ${id ?? ""} in the event log`);
  const { timeline } = draft;
  return {
    caseId: draft.caseId,
    sessionId,
    stationId: draft.stationId,
    state: draft.state,
    round: draft.round,
    checks: draft.checks,
    checksThisRound: draft.checks.filter((check) => check.round === draft.round).length,
    checksThisCase: draft.checks.length,
    hazardStatus: draft.hazardStatus,
    hadHazard: draft.hadHazard,
    hazardDeadline: draft.hazardDeadline,
    actingCause: draft.actingCause,
    failedFixes: draft.failedFixes,
    affectedSlots: SLOT_NUMBERS.filter((slot) => draft.affectedSlots.has(slot)),
    technicianId: draft.technicianId,
    technicianRequested: draft.technicianRequested,
    verifyingSince: draft.verifyingSince,
    slotChangedAt: draft.slotChangedAt,
    plan: planFor(draft),
    closing: closingFacts(draft, batteriesOf(draft.stationId), drafts.values()),
    retiredBatteryIds: [...batteriesOf(draft.stationId).retired],
    closedAt: draft.closedAt,
    verifiedSlots: draft.verifiedSlots,
    lastEventAt: draft.lastEventAt,
    timeline,
    rejected: timeline.filter((item) => !item.accepted),
    events: ordered,
  };
}
