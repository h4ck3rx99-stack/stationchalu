import { describe, expect, it } from "vitest";
import { CASE_STATES, THRESHOLDS, type CaseState, type SlotNumber } from "../../../core/types";
import { reportFailure, type CommandType } from "../../../core/case";
import type { CommandBody } from "../../../core/case/transition";
import { CASE, MINUTE, SECOND, SESSION, STATION, Session } from "./helpers";

/** A session whose case is in the given state, reached only through real commands. */
function inState(state: CaseState): Session {
  const s = new Session();
  s.wait(MINUTE).report([3]);
  if (state === "REPORTED") return s;
  if (state === "HAZARD") {
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 3 });
    s.do({ type: "assign_technician", technicianId: "tech-1", jobCardId: "job-1" });
    return s;
  }
  s.do({ type: "start_diagnosis" });
  if (state === "DIAGNOSING") return s;
  if (state === "WAITING_POWER") {
    s.do({ type: "act", causeId: "C1", route: "WAITING_POWER" });
    return s;
  }
  if (state === "TECHNICIAN") {
    s.do({ type: "act", causeId: "C4", route: "TECHNICIAN" });
    s.do({ type: "assign_technician", technicianId: "tech-1", jobCardId: "job-1" });
    return s;
  }
  s.do({ type: "act", causeId: "C6", route: "PARTNER_FIX" });
  if (state === "PARTNER_FIX") return s;
  s.do({ type: "partner_says_fixed", slot: 3, note: null });
  if (state === "VERIFYING") return s;
  s.wait(3 * MINUTE).gate();
  if (state === "CLOSED") return s;
  s.wait(MINUTE).do({ type: "reopen", slots: [3], reportText: null, source: "partner" });
  return s;
}

const COMMANDS: Record<CommandType, CommandBody> = {
  start_diagnosis: { type: "start_diagnosis" },
  request_check: { type: "request_check", checkId: "look_slot_light" },
  answer_check: { type: "answer_check", checkId: "look_slot_light", slot: 3, answer: "red", detail: null },
  act: { type: "act", causeId: "C4", route: "TECHNICIAN" },
  request_technician: { type: "request_technician" },
  assign_technician: { type: "assign_technician", technicianId: "tech-1", jobCardId: "job-2" },
  partner_says_fixed: { type: "partner_says_fixed", slot: 3, note: null },
  power_returned: { type: "power_returned" },
  power_lost: { type: "power_lost" },
  resume_diagnosis: { type: "resume_diagnosis", reason: "The power is back, but the station is still silent." },
  send_technician: { type: "send_technician", reason: "The fix is not safe to try." },
  start_verification: { type: "start_verification", reason: "Readings look normal again." },
  technician_sign_off: { type: "technician_sign_off", technicianId: "tech-1", note: null },
  report_hazard: { type: "report_hazard", trigger: "smoke", source: "report", slot: 3 },
  ask_hazard_question: { type: "ask_hazard_question" },
  answer_hazard_question: { type: "answer_hazard_question", answer: "yes" },
  hazard_timeout: { type: "hazard_timeout" },
  run_gate: { type: "run_gate", history: [] },
  reopen: { type: "reopen", slots: [3], reportText: null, source: "partner" },
};
const COMMAND_TYPES = Object.keys(COMMANDS) as CommandType[];

/** The state after each accepted command. Every pair not listed must be refused. */
const EXPECTED: Record<CaseState, Partial<Record<CommandType, CaseState>>> = {
  REPORTED: { start_diagnosis: "DIAGNOSING", request_technician: "REPORTED", report_hazard: "HAZARD", ask_hazard_question: "REPORTED" },
  DIAGNOSING: { request_check: "DIAGNOSING", act: "TECHNICIAN", power_lost: "WAITING_POWER", request_technician: "TECHNICIAN", report_hazard: "HAZARD", ask_hazard_question: "DIAGNOSING" },
  PARTNER_FIX: { power_lost: "WAITING_POWER", request_technician: "TECHNICIAN", send_technician: "TECHNICIAN", start_verification: "VERIFYING", partner_says_fixed: "VERIFYING", report_hazard: "HAZARD", ask_hazard_question: "PARTNER_FIX" },
  WAITING_POWER: { request_technician: "TECHNICIAN", send_technician: "TECHNICIAN", start_verification: "VERIFYING", partner_says_fixed: "VERIFYING", power_returned: "VERIFYING", resume_diagnosis: "DIAGNOSING", report_hazard: "HAZARD", ask_hazard_question: "WAITING_POWER" },
  TECHNICIAN: { start_verification: "VERIFYING", request_technician: "TECHNICIAN", assign_technician: "TECHNICIAN", partner_says_fixed: "VERIFYING", technician_sign_off: "VERIFYING", report_hazard: "HAZARD", ask_hazard_question: "TECHNICIAN" },
  VERIFYING: { power_lost: "WAITING_POWER", request_technician: "TECHNICIAN", send_technician: "TECHNICIAN", report_hazard: "HAZARD", ask_hazard_question: "VERIFYING", run_gate: "VERIFYING" },
  HAZARD: { request_technician: "HAZARD", assign_technician: "HAZARD", technician_sign_off: "VERIFYING", report_hazard: "HAZARD" },
  CLOSED: { reopen: "REOPENED" },
  REOPENED: { start_diagnosis: "DIAGNOSING", request_technician: "REOPENED", report_hazard: "HAZARD", ask_hazard_question: "REOPENED" },
};

describe("every state x command pair", () => {
  for (const state of CASE_STATES) {
    it.each(COMMAND_TYPES)(`${state} + %s`, (type) => {
      const s = inState(state);
      expect(s.view().state).toBe(state);
      const before = s.events.length;
      const result = s.try(COMMANDS[type]);
      const next = EXPECTED[state][type];
      expect(result.ok).toBe(next !== undefined);
      expect(s.view().state).toBe(next ?? state);
      expect(s.view().rejected).toEqual([]);
      if (!result.ok) {
        expect(result.reason).not.toBe("");
        expect(s.events).toHaveLength(before);
      }
    });
  }
});

describe("checks", () => {
  const ask = (s: Session, checkId: Extract<CommandBody, { type: "request_check" }>["checkId"]) => s.try({ type: "request_check", checkId });
  const askAndAnswer = (s: Session, checkId: Parameters<typeof ask>[1]) => {
    s.do({ type: "request_check", checkId });
    s.do({ type: "answer_check", checkId, slot: 3, answer: "not_sure", detail: null });
  };

  it("one at a time, not twice in a round, 4 a round and 6 a case", () => {
    const s = inState("DIAGNOSING");
    s.do({ type: "request_check", checkId: "clear_vents" });
    expect(ask(s, "reseat_connector")).toMatchObject({ ok: false, code: "not_allowed" });
    s.do({ type: "answer_check", checkId: "clear_vents", slot: 3, answer: "were_clear", detail: null });
    expect(ask(s, "clear_vents")).toMatchObject({ ok: false, code: "not_allowed" });
    for (const id of ["reseat_connector", "look_slot_light", "read_display_code"] as const) askAndAnswer(s, id);
    expect(ask(s, "check_router_light")).toMatchObject({ ok: false, code: "check_limit" });

    // A failed fix starts round 2, where only 2 of the 6 are left.
    s.inject("C4", 3);
    s.do({ type: "act", causeId: "C6", route: "PARTNER_FIX" });
    s.do({ type: "partner_says_fixed", slot: 3, note: null });
    s.wait(3 * MINUTE).gate();
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", round: 2, checksThisRound: 0, checksThisCase: 4, failedFixes: ["C6"] });
    askAndAnswer(s, "clear_vents");
    askAndAnswer(s, "check_router_light");
    expect(ask(s, "look_slot_light")).toMatchObject({ ok: false, code: "check_limit" });
  });
});

it.each(["DIAGNOSING", "PARTNER_FIX", "VERIFYING"] as const)("power lost while %s: blames nothing, and the whole station has to prove itself", (state) => {
  const s = inState(state);
  s.do({ type: "power_lost" });
  expect(s.view()).toMatchObject({ state: "WAITING_POWER", actingCause: "C1", failedFixes: [], round: 1, verifyingSince: null });
  expect(s.view().plan.slots).toHaveLength(8);
  s.do({ type: "power_returned" });
  expect(s.view().state).toBe("VERIFYING");
});

it("never says that a power cut needs a technician", () => {
  const s = inState("DIAGNOSING");
  s.do({ type: "act", causeId: "C1", route: "TECHNICIAN" });
  expect(JSON.stringify(s.events)).not.toMatch(/C1: a technician is needed/);
});

it("going back from a wait for power blames no cause and starts a new round", () => {
  const s = inState("WAITING_POWER");
  s.do(COMMANDS.resume_diagnosis);
  expect(s.view()).toMatchObject({ state: "DIAGNOSING", round: 2, checksThisRound: 0, actingCause: null, failedFixes: [] });
  // What had to be verified before still has to be.
  expect(s.view().plan.slots).toHaveLength(8);
});

describe("hazards", () => {
  it("pauses everything while the question is open; only No in time continues", () => {
    const s = inState("DIAGNOSING");
    s.do({ type: "ask_hazard_question" });
    expect(s.try(COMMANDS.request_check)).toMatchObject({ ok: false, code: "hazard_open" });
    expect(s.try(COMMANDS.act)).toMatchObject({ ok: false, code: "hazard_open" });
    s.do({ type: "answer_hazard_question", answer: "no" });
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", hazardStatus: "none" });
    expect(s.try(COMMANDS.request_check).ok).toBe(true);
  });

  it.each(["yes", "not_sure"] as const)("%s means hazard", (answer) => {
    const s = inState("PARTNER_FIX");
    s.do({ type: "ask_hazard_question" });
    s.do({ type: "answer_hazard_question", answer });
    expect(s.view()).toMatchObject({ state: "HAZARD", hazardStatus: "active" });
  });

  it("no reply in time means hazard, and a late No does too", () => {
    for (const late of [{ type: "hazard_timeout" }, { type: "answer_hazard_question", answer: "no" }] as const) {
      const s = inState("DIAGNOSING");
      s.do({ type: "ask_hazard_question" });
      s.wait(THRESHOLDS.hazardQuestionTimeoutMs - 1);
      expect(s.try({ type: "hazard_timeout" }).ok).toBe(false);
      s.wait(1).do(late);
      expect(s.view().state).toBe("HAZARD");
    }
  });

  it("does not run the gate while the question is open", () => {
    const s = inState("VERIFYING");
    s.wait(3 * MINUTE).do({ type: "ask_hazard_question" });
    expect(s.gate()).toMatchObject({ ok: false, code: "hazard_open" });
    expect(s.view().state).toBe("VERIFYING");
  });

  it("only the assigned technician can sign off, and the case must still pass the gate", () => {
    const s = inState("HAZARD");
    expect(s.try({ type: "technician_sign_off", technicianId: "tech-2", note: null }).ok).toBe(false);
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null, causeId: "C9" });
    expect(s.view()).toMatchObject({ state: "VERIFYING", hazardStatus: "signed_off", actingCause: "C9" });
    s.wait(3 * MINUTE).gate();
    expect(s.view().state).toBe("CLOSED");
  });

  it("cannot be signed off when no technician was assigned", () => {
    const s = inState("REPORTED");
    s.do(COMMANDS.report_hazard);
    expect(s.try(COMMANDS.technician_sign_off).ok).toBe(false);
  });
});

describe("verification that the system starts", () => {
  it("is logged as the system's own, with its reason, and never as something the partner said", () => {
    const s = inState("TECHNICIAN");
    s.do({ type: "start_verification", reason: "Readings look normal again." });
    expect(s.events.at(-1)).toMatchObject({ type: "case_state_changed", actor: "system", to: "VERIFYING", reason: "Readings look normal again." });
    expect(s.events.some((event) => event.type === "partner_says_fixed")).toBe(false);
    expect(s.view().actingCause).toBe("C4");
    // It only starts the gate. Closing still takes the 3 minutes.
    s.wait(MINUTE).gate();
    expect(s.view().state).toBe("VERIFYING");
    s.wait(2 * MINUTE).gate();
    expect(s.view().state).toBe("CLOSED");
  });

  it("is refused once the case had a hazard, also after sign-off", () => {
    const s = inState("HAZARD");
    s.inject("C4", 3);
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
    s.wait(3 * MINUTE).gate();
    s.do({ type: "act", causeId: "C4", route: "TECHNICIAN" });
    expect(s.view()).toMatchObject({ state: "TECHNICIAN", hadHazard: true });
    expect(s.try({ type: "start_verification", reason: "x" })).toMatchObject({ ok: false, code: "not_allowed" });
    s.do({ type: "assign_technician", technicianId: "tech-1", jobCardId: "job-2" });
    expect(s.try({ type: "technician_sign_off", technicianId: "tech-1", note: null }).ok).toBe(true);
  });

  it("a hazard question answered No is not a hazard", () => {
    const s = inState("TECHNICIAN");
    s.do({ type: "ask_hazard_question" });
    expect(s.try({ type: "start_verification", reason: "x" })).toMatchObject({ ok: false, code: "hazard_open" });
    s.do({ type: "answer_hazard_question", answer: "no" });
    expect(s.view().hadHazard).toBe(false);
    expect(s.try({ type: "start_verification", reason: "x" }).ok).toBe(true);
  });

  it.each([
    { type: "request_technician" },
    { type: "send_technician", reason: "No readings for 10 minutes." },
  ] as const)("$type ends a running check, blames no cause, and the next check starts from the beginning", (command) => {
    const s = inState("VERIFYING");
    s.wait(2 * MINUTE + 50 * SECOND).do(command);
    expect(s.view()).toMatchObject({ state: "TECHNICIAN", round: 1, failedFixes: [], verifyingSince: null, rejected: [] });
    expect(s.gate()).toMatchObject({ ok: false, code: "wrong_state" });
    s.wait(5 * SECOND).do({ type: "start_verification", reason: "Readings look normal again." });
    // 2 min 50 s of the first check count for nothing.
    s.wait(3 * MINUTE - 1).gate();
    expect(s.view().state).toBe("VERIFYING");
    s.wait(5 * SECOND).gate();
    expect(s.view().state).toBe("CLOSED");
  });

  it("asking for a technician blames no cause and starts no new round", () => {
    const s = inState("PARTNER_FIX");
    s.do({ type: "request_technician" });
    expect(s.view()).toMatchObject({ state: "TECHNICIAN", round: 1, failedFixes: [], rejected: [] });
  });
});

describe("the demo: tapping Fixed on a broken charger", () => {
  it("refuses to close, shows no current, starts round 2, then closes after a real repair", () => {
    const s = new Session();
    s.wait(MINUTE).inject("C4", 3);
    s.wait(MINUTE).toTechnician("C4", [3]);
    s.do({ type: "partner_says_fixed", slot: 3, note: "fixed" });
    const early = s.wait(10 * SECOND).gate();
    expect(early).toMatchObject({ ok: true, events: [], gate: { passed: false, outcome: "waiting" } });
    if (early.ok) {
      expect(early.gate?.failures.find((f) => f.conditionId === "charging_current_above_threshold"))
        .toMatchObject({ slot: 3, measured: 0, status: "fail" });
    }
    s.wait(3 * MINUTE).gate();
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", round: 2, failedFixes: ["C4"], actingCause: null });

    s.do({ type: "act", causeId: "C4", route: "TECHNICIAN" });
    s.repair("C4", 3);
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
    s.wait(3 * MINUTE - 1).gate();
    expect(s.view().state).toBe("VERIFYING");
    s.wait(5 * SECOND).gate();
    expect(s.view()).toMatchObject({ state: "CLOSED", verifiedSlots: [3], rejected: [] });
  });
});

describe("failing again", () => {
  const later = (ms: number, slots: SlotNumber[]) => {
    const s = inState("CLOSED");
    s.wait(ms);
    const route = reportFailure(s.events, {
      sessionId: SESSION, stationId: STATION, slots, reportText: null, source: "sensor", now: s.now, newCaseId: "case-2",
    });
    s.append(route.events);
    return { s, route };
  };

  it("reopens the same case within 24 hours", () => {
    const { s, route } = later(THRESHOLDS.reopenWindowMs, [3]);
    expect(route).toMatchObject({ kind: "reopened", caseId: CASE });
    expect(s.view()).toMatchObject({ state: "REOPENED", round: 1, closedAt: null });
    s.do({ type: "start_diagnosis" });
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", round: 2 });
  });

  it("is a new case after 24 hours, or for another slot", () => {
    expect(later(THRESHOLDS.reopenWindowMs + 1, [3]).route).toMatchObject({ kind: "new", caseId: "case-2" });
    const other = later(MINUTE, [5]);
    expect(other.route).toMatchObject({ kind: "new", caseId: "case-2" });
    expect(other.s.view(CASE).state).toBe("CLOSED");
    expect(other.s.view("case-2")).toMatchObject({ state: "REPORTED", affectedSlots: [5] });
  });

  it("joins the open case about the same slot", () => {
    const s = inState("DIAGNOSING");
    const route = reportFailure(s.events, {
      sessionId: SESSION, stationId: STATION, slots: [3, 4], reportText: null, source: "partner", now: s.now, newCaseId: "case-2",
    });
    s.append(route.events);
    expect(route.kind).toBe("existing");
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", affectedSlots: [3, 4] });
  });
});

it("refuses a time before the latest event, so a pass cannot be taken from the past", () => {
  const s = inState("VERIFYING");
  s.wait(3 * MINUTE).inject("C4", 3);
  s.now -= 1;
  expect(s.try(COMMANDS.request_technician)).toMatchObject({ ok: false, code: "bad_time" });
  expect(s.gate()).toMatchObject({ ok: false, code: "bad_time" });
});
