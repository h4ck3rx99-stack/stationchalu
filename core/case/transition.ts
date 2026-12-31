/**
 * The state machine. `transition` never changes anything: it returns the events
 * to append, or a refusal with a reason. No command can ask for CLOSED.
 */
import {
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  THRESHOLDS,
  type CaseReportedEvent,
  type CaseState,
  type CauseId,
  type CheckAnswerId,
  type CheckId,
  type HazardSource,
  type HazardTrigger,
  type NonClosedCaseState,
  type SimTime,
  type SlotNumber,
  type StationEvent,
  type StationReading,
} from "../types";
import { closeCase } from "../verify/close";
import { toGateResult, type GateReport } from "../verify/gate";
import { caseIds, foldCase, type CaseView } from "./fold";
import { ALLOWED_MOVES, CANNOT_VERIFY, causeReason, repeatProblem, type NewEvent } from "./rules";

export type CommandBody =
  | { readonly type: "start_diagnosis" }
  /**
   * `repeat` allows a battery swap check that was already asked in this round
   * to be asked once more. Set it when `swapFollowUp` says to ask again.
   */
  | { readonly type: "request_check"; readonly checkId: CheckId; readonly repeat?: boolean }
  | {
      readonly type: "answer_check";
      readonly checkId: CheckId;
      readonly slot: SlotNumber | null;
      readonly answer: CheckAnswerId;
      readonly detail: string | null;
    }
  /** Act on a cause. `null` means no cause is clear enough to name. */
  | {
      readonly type: "act";
      readonly causeId: CauseId | null;
      readonly route: "PARTNER_FIX" | "WAITING_POWER" | "TECHNICIAN";
    }
  | { readonly type: "request_technician" }
  | { readonly type: "assign_technician"; readonly technicianId: string; readonly jobCardId: string }
  | { readonly type: "partner_says_fixed"; readonly slot: SlotNumber | null; readonly note: string | null }
  | { readonly type: "power_returned" }
  /**
   * The power went while a check, a fix or a verification was under way. That
   * ends it, and blames neither the fix nor any other cause.
   */
  | { readonly type: "power_lost" }
  /**
   * The power is said to be back, but the station is not: something else is
   * wrong too. Blames no cause. A new round of checks starts.
   */
  | { readonly type: "resume_diagnosis"; readonly reason: string }
  /**
   * The system sends a technician instead of waiting for the partner's fix, for
   * power, or in a check that nobody can move on. It ends that check and blames
   * no cause; the next one starts from the beginning.
   */
  | { readonly type: "send_technician"; readonly reason: string }
  /**
   * The system starts the gate because of what it saw, not because anyone said
   * it is fixed. Never in a case that had a hazard: that needs sign-off.
   */
  | { readonly type: "start_verification"; readonly reason: string }
  /** `causeId` is what the technician found, if they said. */
  | {
      readonly type: "technician_sign_off";
      readonly technicianId: string;
      readonly note: string | null;
      readonly causeId?: CauseId;
    }
  | {
      readonly type: "report_hazard";
      readonly trigger: HazardTrigger;
      readonly source: HazardSource;
      readonly slot: SlotNumber | null;
    }
  | { readonly type: "ask_hazard_question" }
  | { readonly type: "answer_hazard_question"; readonly answer: "yes" | "no" | "not_sure" }
  | { readonly type: "hazard_timeout" }
  /** `history` is unfiltered getReadingHistory output for this station. */
  | { readonly type: "run_gate"; readonly history: readonly StationReading[] }
  | {
      readonly type: "reopen";
      readonly slots: readonly SlotNumber[];
      readonly reportText: string | null;
      readonly source: CaseReportedEvent["source"];
    };

export type CommandType = CommandBody["type"];
export type Command = CommandBody & { readonly now: SimTime };

export type RefusalCode =
  | "bad_time"
  | "wrong_state"
  | "hazard_open"
  | "check_limit"
  | "not_allowed"
  | "too_late";

export type TransitionResult =
  | {
      readonly ok: true;
      readonly events: readonly NewEvent[];
      /** Set by run_gate, including while it is still waiting. */
      readonly gate: GateReport | null;
    }
  | { readonly ok: false; readonly code: RefusalCode; readonly reason: string };

function refuse(code: RefusalCode, reason: string): TransitionResult {
  return { ok: false, code, reason };
}

function accept(events: readonly NewEvent[], gate: GateReport | null = null): TransitionResult {
  return { ok: true, events, gate };
}

/** Slots overlap, or one side is about the whole station. */
function sameProblem(a: readonly SlotNumber[], b: readonly SlotNumber[]): boolean {
  return a.length === 0 || b.length === 0 || a.some((slot) => b.includes(slot));
}

/** States in which someone may say the repair is done. */
const BEING_FIXED: readonly CaseState[] = ["PARTNER_FIX", "WAITING_POWER", "TECHNICIAN"];

/** States that a technician can be sent from, besides after a hazard. */
const BEFORE_TECHNICIAN: readonly CaseState[] = ["DIAGNOSING", "PARTNER_FIX", "WAITING_POWER", "VERIFYING"];

/** Work that a power cut interrupts. */
const POWER_CAN_FAIL: readonly CaseState[] = ["DIAGNOSING", "PARTNER_FIX", "VERIFYING"];

/** Commands that still work while the hazard question is open. */
const DURING_QUESTION: readonly CommandType[] = [
  "report_hazard",
  "answer_hazard_question",
  "hazard_timeout",
  "request_technician",
];

/**
 * The cause whose fix was being checked, or was in place, when the power went.
 * Null if nothing had been tried. Without this, a repair that fails once the
 * power is back would be blamed on the power cut.
 */
function interruptedFix(view: CaseView): CauseId | null {
  if (view.state !== "WAITING_POWER") return null;
  const lost = view.timeline.findLast(
    ({ event, accepted }) => accepted && event.type === "case_state_changed" && event.to === "WAITING_POWER",
  )?.event;
  if (lost === undefined) return null;
  const before = foldCase(view.events.filter((event) => event.seq < lost.seq), view.caseId);
  if (before.state === "VERIFYING") return before.actingCause;
  if (before.state !== "PARTNER_FIX") return null;
  const began = before.timeline.findLast(({ event, accepted }) => accepted && event.type === "case_state_changed")?.event.seq ?? 0;
  const touched = before.events.some(
    (event) => event.seq > began && "slot" in event && event.slot !== null && before.affectedSlots.includes(event.slot) &&
      (event.type === "battery_placed" || event.type === "connector_reseated" || event.type === "vents_cleared"),
  );
  const swapped = before.plan.retireBadBattery && before.closing.awaitingRetirement.length === 0;
  return touched || swapped ? before.actingCause : null;
}

export function transition(view: CaseView, command: Command): TransitionResult {
  const { state } = view;
  const { now } = command;
  const base = { simTime: now, sessionId: view.sessionId, caseId: view.caseId };
  const move = (from: CaseState, to: NonClosedCaseState, reason: string): NewEvent => ({
    ...base, type: "case_state_changed", actor: "system", from, to, reason,
  });
  const wrongState = (): TransitionResult =>
    refuse("wrong_state", `"${command.type}" is not possible while the case is ${state}.`);
  const hazard = (trigger: HazardTrigger | null, source: HazardSource, slot: SlotNumber | null): TransitionResult =>
    accept([
      ...(state === "HAZARD" ? [] : [move(state, "HAZARD", "Hazard reported.")]),
      { ...base, type: "hazard_status_changed", actor: "system", status: "active", trigger, source, slot },
    ]);

  if (!Number.isFinite(now) || now < view.lastEventAt) {
    return refuse("bad_time", "The time is before the latest event of this case.");
  }
  if (state === "CLOSED" && command.type !== "reopen") return wrongState();
  if (view.hazardStatus === "asking" && !DURING_QUESTION.includes(command.type)) {
    return refuse("hazard_open", "Everything is paused until the hazard question is answered.");
  }

  switch (command.type) {
    case "start_diagnosis":
      if (state !== "REPORTED" && state !== "REOPENED") return wrongState();
      return accept([move(state, "DIAGNOSING", "Diagnosis started.")]);

    case "request_check": {
      if (state !== "DIAGNOSING") return wrongState();
      const thisRound = view.checks.filter((check) => check.round === view.round);
      if (thisRound.some((check) => check.answer === null)) {
        return refuse("not_allowed", "One check at a time: the last one is not answered yet.");
      }
      if (thisRound.some((check) => check.checkId === command.checkId)) {
        const problem = command.repeat === true
          ? repeatProblem(command.checkId, view.checks)
          : "This check was already asked in this round.";
        if (problem !== null) return refuse("not_allowed", problem);
      }
      if (view.checksThisCase >= MAX_CHECKS_PER_CASE) {
        return refuse("check_limit", `This case has used all ${MAX_CHECKS_PER_CASE} checks.`);
      }
      if (view.checksThisRound >= MAX_CHECKS_PER_ROUND) {
        return refuse("check_limit", `This round has used all ${MAX_CHECKS_PER_ROUND} checks.`);
      }
      return accept([
        { ...base, type: "check_requested", actor: "system", checkId: command.checkId, round: view.round },
      ]);
    }

    case "answer_check": {
      if (state !== "DIAGNOSING") return wrongState();
      const waiting = view.checks.some(
        (check) => check.round === view.round && check.checkId === command.checkId && check.answer === null,
      );
      if (!waiting) return refuse("not_allowed", "This check is not waiting for an answer.");
      const { checkId, slot, answer, detail } = command;
      return accept([{ ...base, type: "check_answered", actor: "partner", checkId, slot, answer, detail }]);
    }

    case "act": {
      if (state !== "DIAGNOSING") return wrongState();
      if (command.route === "WAITING_POWER" && command.causeId !== "C1") {
        return refuse("not_allowed", "Only an area power cut (C1) is fixed by waiting for power.");
      }
      const text = {
        PARTNER_FIX: "the partner will try a safe fix.",
        WAITING_POWER: "waiting for power to return.",
        // Nobody can repair an area power cut, so say why someone goes all the same.
        TECHNICIAN: command.causeId === "C1" ? "a power cut is not certain, so a technician will look." : "a technician is needed.",
      }[command.route];
      return accept([move(state, command.route, causeReason(command.causeId, text))]);
    }

    case "request_technician": {
      const asked: NewEvent = { ...base, type: "technician_requested", actor: "partner", requestedBy: "partner" };
      if (!BEFORE_TECHNICIAN.includes(state) || view.hazardStatus === "asking") return accept([asked]);
      return accept([asked, move(state, "TECHNICIAN", "The partner asked for a technician.")]);
    }

    case "assign_technician":
      if (state !== "TECHNICIAN" && state !== "HAZARD") return wrongState();
      if (command.technicianId === "") return refuse("not_allowed", "The technician has no id.");
      return accept([
        { ...base, type: "technician_assigned", actor: "system",
          technicianId: command.technicianId, jobCardId: command.jobCardId },
      ]);

    case "partner_says_fixed":
      // A claim, not proof: it only starts the gate.
      if (!BEING_FIXED.includes(state)) return wrongState();
      return accept([
        { ...base, type: "partner_says_fixed", actor: "partner", slot: command.slot, note: command.note },
        move(state, "VERIFYING", causeReason(interruptedFix(view), "The partner says it is fixed. Checking the readings.")),
      ]);

    case "power_returned":
      if (state !== "WAITING_POWER") return wrongState();
      return accept([move(state, "VERIFYING", causeReason(interruptedFix(view), "Power is back. Checking the readings."))]);

    case "power_lost":
      if (!POWER_CAN_FAIL.includes(state)) return wrongState();
      return accept([move(state, "WAITING_POWER", causeReason("C1", "the power went. Waiting for it to return."))]);

    case "resume_diagnosis":
      if (state !== "WAITING_POWER") return wrongState();
      return accept([move(state, "DIAGNOSING", command.reason)]);

    case "send_technician":
      if (state === "DIAGNOSING" || !BEFORE_TECHNICIAN.includes(state)) return wrongState();
      return accept([move(state, "TECHNICIAN", command.reason)]);

    case "start_verification":
      if (!BEING_FIXED.includes(state)) return wrongState();
      if (view.hadHazard) return refuse("not_allowed", "This case had a hazard, so a technician must sign off first.");
      return accept([move(state, "VERIFYING", command.reason)]);

    case "technician_sign_off": {
      if (state !== "TECHNICIAN" && state !== "HAZARD") return wrongState();
      if (view.technicianId === null || command.technicianId !== view.technicianId) {
        return refuse("not_allowed", "Only the technician assigned to this case can sign off.");
      }
      const reason = causeReason(command.causeId ?? null, "the technician signed off. Checking the readings.");
      return accept([
        { ...base, type: "technician_sign_off", actor: "technician",
          technicianId: command.technicianId, note: command.note },
        move(state, "VERIFYING", reason),
      ]);
    }

    case "report_hazard":
      return hazard(command.trigger, command.source, command.slot);

    case "ask_hazard_question":
      if (state === "HAZARD") return wrongState();
      return accept([
        { ...base, type: "hazard_question_asked", actor: "system",
          deadlineSimTime: now + THRESHOLDS.hazardQuestionTimeoutMs },
      ]);

    case "answer_hazard_question": {
      if (view.hazardStatus !== "asking") return refuse("not_allowed", "No hazard question is open.");
      const late = view.hazardDeadline !== null && now >= view.hazardDeadline;
      if (command.answer !== "no") return hazard(null, "partner_answer", null);
      if (late) return hazard(null, "timeout", null);
      return accept([
        { ...base, type: "hazard_status_changed", actor: "partner", status: "none",
          trigger: null, source: "partner_answer", slot: null },
      ]);
    }

    case "hazard_timeout":
      if (view.hazardStatus !== "asking") return refuse("not_allowed", "No hazard question is open.");
      if (view.hazardDeadline !== null && now < view.hazardDeadline) {
        return refuse("not_allowed", "There is still time to answer the hazard question.");
      }
      return hazard(null, "timeout", null);

    case "run_gate": {
      if (state !== "VERIFYING") return wrongState();
      const { event, report, problem, hazardOpen, actions } = closeCase({
        events: view.events, caseId: view.caseId, history: command.history, now,
      });
      if (report === null) {
        const reason = [problem ?? "The gate could not run.", ...actions.map((action) => action.message)].join(" ");
        return refuse(hazardOpen ? "hazard_open" : "not_allowed", reason);
      }
      const result: NewEvent = { ...base, type: "gate_result", actor: "gate", result: toGateResult(report) };
      if (event !== null) return accept([result, event], report);
      if (report.outcome === "cannot_verify") {
        const lost = report.silent ? "no readings" : "too many readings are missing";
        const text = `${CANNOT_VERIFY} ${lost}. We do not know if the fix worked.`;
        return accept([result, move(state, "DIAGNOSING", text)], report);
      }
      if (report.outcome !== "failed") return accept([], report);
      const why = report.failures[0]?.message;
      return accept(
        [result, move(state, "DIAGNOSING", causeReason(view.actingCause, `verification failed. ${why ?? ""}`.trim()))],
        report,
      );
    }

    case "reopen": {
      if (state !== "CLOSED" || view.closedAt === null) return wrongState();
      if (now - view.closedAt > THRESHOLDS.reopenWindowMs) {
        return refuse("too_late", "The case closed more than 24 hours ago. Open a new case.");
      }
      if (!sameProblem(command.slots, [...view.affectedSlots, ...view.verifiedSlots])) {
        return refuse("not_allowed", "A different slot failed. Open a new case.");
      }
      return accept([
        { ...base, type: "case_reported", actor: "system", stationId: view.stationId,
          affectedSlots: command.slots, reportText: command.reportText, source: command.source },
        move(state, "REOPENED", "The same slot failed again."),
      ]);
    }
  }
}

export interface FailureReport {
  readonly sessionId: string;
  readonly stationId: string;
  /** Empty when the whole station is affected or the slot is not known. */
  readonly slots: readonly SlotNumber[];
  readonly reportText: string | null;
  readonly source: CaseReportedEvent["source"];
  readonly now: SimTime;
  /** Used only if this turns out to be a new case. */
  readonly newCaseId: string;
}

export interface FailureRoute {
  readonly kind: "new" | "existing" | "reopened";
  readonly caseId: string;
  readonly events: readonly NewEvent[];
}

/** Sends a new report to the open case it belongs to, a case to reopen, or a new case. */
export function reportFailure(events: readonly StationEvent[], report: FailureReport): FailureRoute {
  const { sessionId, stationId, slots, reportText, source, now, newCaseId } = report;
  const mine = events.filter((event) => event.sessionId === sessionId);
  const ids = caseIds(mine);
  if (ids.includes(newCaseId)) throw new RangeError(`Case ${newCaseId} already exists`);
  const reported = (caseId: string): NewEvent => ({
    type: "case_reported", actor: "system", simTime: now, sessionId, caseId, stationId,
    affectedSlots: slots, reportText, source,
  });

  const views = ids.map((id) => foldCase(mine, id)).filter((view) => view.stationId === stationId).reverse();
  const open = views.find((view) => view.state !== "CLOSED" && sameProblem(slots, view.plan.slots));
  if (open !== undefined) return { kind: "existing", caseId: open.caseId, events: [reported(open.caseId)] };

  for (const view of views) {
    const result = transition(view, { type: "reopen", slots, reportText, source, now });
    if (result.ok) return { kind: "reopened", caseId: view.caseId, events: result.events };
  }
  return { kind: "new", caseId: newCaseId, events: [reported(newCaseId)] };
}

/** True if the spec allows this move. For screens that show or hide buttons. */
export function canMove(from: CaseState, to: NonClosedCaseState): boolean {
  return ALLOWED_MOVES[from].includes(to);
}
