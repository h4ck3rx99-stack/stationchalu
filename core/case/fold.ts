/**
 * Rebuilds a case from the event log. The log is checked, not trusted: an event
 * that breaks a rule changes nothing and is listed in `rejected`.
 */
import {
  SLOT_NUMBERS,
  THRESHOLDS,
  type CaseReportedEvent,
  type CaseState,
  type CauseId,
  type CheckAnswerId,
  type CheckId,
  type HazardStatus,
  type SimTime,
  type SlotNumber,
  type StationEvent,
} from "../types";
import { evidenceProblem } from "../verify/evidence";
import { slotsToVerify, type VerificationPlan } from "../verify/slots";
import { ALLOWED_MOVES, causeFromReason } from "./rules";

export interface CaseCheck {
  readonly checkId: CheckId;
  /** 1-based diagnosis round. */
  readonly round: number;
  readonly slot: SlotNumber | null;
  /** Null while we wait for the answer. */
  readonly answer: CheckAnswerId | null;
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
  /** 1-based diagnosis round; goes up after a failed verification or a reopening. */
  readonly round: number;
  readonly checks: readonly CaseCheck[];
  readonly checksThisRound: number;
  readonly checksThisCase: number;
  readonly hazardStatus: HazardStatus;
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
  readonly plan: VerificationPlan;
  readonly retiredBatteryIds: readonly string[];
  /** Slots whose bad battery must still be taken out of service; null if the slot is not known. */
  readonly awaitingRetirement: readonly (SlotNumber | null)[];
  readonly closedAt: SimTime | null;
  readonly verifiedSlots: readonly SlotNumber[];
  readonly lastEventAt: SimTime;
  readonly timeline: readonly TimelineItem[];
  readonly rejected: readonly TimelineItem[];
  /** The events this view was built from. The gate folds them again itself. */
  readonly events: readonly StationEvent[];
}

interface Draft {
  state: CaseState;
  round: number;
  checks: CaseCheck[];
  hazardStatus: HazardStatus;
  hazardBeforeQuestion: HazardStatus;
  hazardDeadline: SimTime | null;
  actingCause: CauseId | null;
  failedFixes: CauseId[];
  affectedSlots: Set<SlotNumber>;
  technicianId: string | null;
  technicianRequested: boolean;
  verifyingSince: SimTime | null;
  slotChangedAt: Partial<Record<SlotNumber, SimTime>>;
  /** Batteries placed during the case, by the slot that holds them. */
  placed: Map<SlotNumber, string>;
  /** Every slot that was given a battery during the case, even if it has left again. */
  refilled: Set<SlotNumber>;
  /** Batteries retired during the case, with the slot they came from if known. */
  retired: { batteryId: string; slot: SlotNumber | null }[];
  closedAt: SimTime | null;
  verifiedSlots: readonly SlotNumber[];
}

function planFor(draft: Draft): VerificationPlan {
  return slotsToVerify({
    causeId: draft.actingCause,
    affectedSlots: [...draft.affectedSlots],
    refilledSlots: [...draft.placed.keys()],
  });
}

/**
 * One bad battery must be retired per affected slot. It may have been moved
 * for a check first, so one retired from a refilled slot counts too.
 */
function awaitingRetirement(draft: Draft): (SlotNumber | null)[] {
  if (!planFor(draft).retireBadBattery) return [];
  if (draft.affectedSlots.size === 0) return draft.retired.length > 0 ? [] : [null];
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

function takeOut(draft: Draft, batteryId: string, at: SimTime): void {
  for (const [slot, id] of [...draft.placed]) {
    if (id !== batteryId) continue;
    draft.placed.delete(slot);
    touch(draft, slot, at);
  }
}

/** Physical changes that restart the 3 minutes. Injected faults are never read here. */
function applyStationEvent(draft: Draft, event: StationEvent): void {
  switch (event.type) {
    case "battery_placed":
      takeOut(draft, event.battery.id, event.simTime);
      draft.placed.set(event.slot, event.battery.id);
      draft.refilled.add(event.slot);
      touch(draft, event.slot, event.simTime);
      break;
    case "battery_removed":
      takeOut(draft, event.batteryId, event.simTime);
      touch(draft, event.slot, event.simTime);
      break;
    case "battery_taken_out_of_service":
      takeOut(draft, event.batteryId, event.simTime);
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
    draft.placed.clear();
    draft.refilled.clear();
    draft.retired = [];
    draft.technicianId = null;
    draft.technicianRequested = false;
  }
  if (to === "DIAGNOSING") {
    if (draft.state === "VERIFYING" && draft.actingCause !== null) draft.failedFixes.push(draft.actingCause);
    if (draft.state !== "REPORTED") draft.round += 1;
    draft.actingCause = null;
  } else {
    draft.actingCause = causeFromReason(event.reason) ?? draft.actingCause;
  }
  draft.verifyingSince = to === "VERIFYING" ? simTime : null;
  draft.state = to;
  return null;
}

function close(draft: Draft, event: Extract<StationEvent, { type: "case_closed" }>): string | null {
  if (draft.state !== "VERIFYING" || draft.verifyingSince === null) return `the case is ${draft.state}, not VERIFYING`;
  if (draft.hazardStatus === "active" || draft.hazardStatus === "asking") return "a hazard is open";
  if (awaitingRetirement(draft).length > 0) return "the bad battery is still in service";
  if (draft.retired.some((battery) => [...draft.placed.values()].includes(battery.batteryId))) {
    return "a battery that is out of service is back in a slot";
  }
  const { slots } = planFor(draft);
  const notBefore = Math.max(draft.verifyingSince, ...slots.map((slot) => draft.slotChangedAt[slot] ?? -Infinity));
  const problem = evidenceProblem(event, { slots, notBefore });
  if (problem !== null) return problem;
  draft.state = "CLOSED";
  draft.closedAt = event.simTime;
  draft.verifiedSlots = slots;
  draft.verifyingSince = null;
  return null;
}

/** Applies one event of this case. Returns why it was rejected, or null. */
function applyCaseEvent(draft: Draft, event: StationEvent): string | null {
  switch (event.type) {
    case "case_reported":
      for (const slot of event.affectedSlots) draft.affectedSlots.add(slot);
      return null;
    case "check_requested":
      // Counted even in an odd state: the limits must never be too generous.
      draft.checks.push({ checkId: event.checkId, round: draft.round, slot: null, answer: null });
      return draft.state === "DIAGNOSING" ? null : `a check was asked while ${draft.state}`;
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
        if (event.slot !== null) draft.affectedSlots.add(event.slot);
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
      return close(draft, event);
    default:
      return null;
  }
}

/** Ids of all cases in the log, oldest first. */
export function caseIds(events: readonly StationEvent[]): string[] {
  const reports = events.filter((event) => event.type === "case_reported").sort((a, b) => a.seq - b.seq);
  return [...new Set(reports.map((event) => event.caseId))];
}

/**
 * Rebuilds one case; without `caseId`, the newest. Throws a RangeError if the
 * log has no such case. Pass one session's events.
 */
export function foldCase(events: readonly StationEvent[], caseId?: string): CaseView {
  const id = caseId ?? caseIds(events).at(-1);
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const report = ordered.find(
    (event): event is CaseReportedEvent => event.type === "case_reported" && event.caseId === id,
  );
  if (id === undefined || report === undefined) throw new RangeError(`No case ${id ?? ""} in the event log`);

  const draft: Draft = {
    state: "REPORTED",
    round: 1,
    checks: [],
    hazardStatus: "none",
    hazardBeforeQuestion: "none",
    hazardDeadline: null,
    actingCause: null,
    failedFixes: [],
    affectedSlots: new Set(),
    technicianId: null,
    technicianRequested: false,
    verifyingSince: null,
    slotChangedAt: {},
    placed: new Map(),
    refilled: new Set(),
    retired: [],
    closedAt: null,
    verifiedSlots: [],
  };
  const timeline: TimelineItem[] = [];
  let lastEventAt = report.simTime;

  for (const event of ordered.slice(ordered.indexOf(report))) {
    if (event.sessionId !== report.sessionId) continue;
    lastEventAt = Math.max(lastEventAt, event.simTime);
    if ("caseId" in event && event.caseId === id) {
      const problem = applyCaseEvent(draft, event);
      timeline.push({ event, accepted: problem === null, problem });
    } else if ("stationId" in event && event.stationId === report.stationId) {
      applyStationEvent(draft, event);
    }
  }

  return {
    caseId: id,
    sessionId: report.sessionId,
    stationId: report.stationId,
    state: draft.state,
    round: draft.round,
    checks: draft.checks,
    checksThisRound: draft.checks.filter((check) => check.round === draft.round).length,
    checksThisCase: draft.checks.length,
    hazardStatus: draft.hazardStatus,
    hazardDeadline: draft.hazardDeadline,
    actingCause: draft.actingCause,
    failedFixes: draft.failedFixes,
    affectedSlots: SLOT_NUMBERS.filter((slot) => draft.affectedSlots.has(slot)),
    technicianId: draft.technicianId,
    technicianRequested: draft.technicianRequested,
    verifyingSince: draft.verifyingSince,
    slotChangedAt: draft.slotChangedAt,
    plan: planFor(draft),
    retiredBatteryIds: draft.retired.map((battery) => battery.batteryId),
    awaitingRetirement: awaitingRetirement(draft),
    closedAt: draft.closedAt,
    verifiedSlots: draft.verifiedSlots,
    lastEventAt,
    timeline,
    rejected: timeline.filter((item) => !item.accepted),
    events: ordered,
  };
}
