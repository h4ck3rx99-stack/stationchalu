/**
 * Real closing bugs that once existed in this code.
 * These tests are permanent. NEVER remove, skip or weaken them.
 */
import { describe, expect, it } from "vitest";
import type { SlotNumber } from "../../../core/types";
import { readHistory } from "../../../core/sim";
import { closeCase } from "../../../core/verify";
import { CASE, MINUTE, SESSION, STATION, Session } from "./helpers";

const ALL: SlotNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];

/*
 * B1. What went wrong: a case reported for the whole station (no slot named)
 * was narrowed to one slot by a later report, a hazard or a reopening that
 * named a slot. Only that healthy slot was tested, and the case CLOSED while
 * the real fault, in another slot, was untouched.
 * Found by the evaluator in T4 review round 1.
 * This test must never be removed.
 */
describe("REGRESSION B1: a whole-station case must not close after testing only one slot", () => {
  it("a later report about one slot does not narrow a whole-station case", () => {
    const s = new Session();
    s.inject("C4", 5);
    s.wait(MINUTE).report([]);
    expect(s.reportAgain([2]).kind).toBe("existing");
    s.tapFixed();
    s.wait(4 * MINUTE).gate();
    expect(s.view().plan.slots).toEqual(ALL);
    expect(s.view().state).not.toBe("CLOSED");
  });

  it("a hazard on one slot does not narrow it either", () => {
    const s = new Session();
    s.inject("C4", 5);
    s.wait(MINUTE).report([]);
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 2 });
    s.do({ type: "assign_technician", technicianId: "tech-1", jobCardId: "job-1" });
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
    s.wait(4 * MINUTE).gate();
    expect(s.view().plan.slots).toEqual(ALL);
    expect(s.view().state).not.toBe("CLOSED");
  });

  it("nor does reopening it for one slot", () => {
    const s = new Session();
    s.place(8, "sim-battery-spare");
    s.wait(MINUTE).report([]);
    s.tapFixed();
    s.wait(4 * MINUTE).gate();
    expect(s.view().state).toBe("CLOSED");
    expect(s.reportAgain([2]).kind).toBe("reopened");
    expect(s.view().plan.slots).toEqual(ALL);
  });

  it("a one-slot case becomes whole-station when a later report names no slot", () => {
    const s = new Session();
    s.wait(MINUTE).report([3]);
    expect(s.reportAgain([]).kind).toBe("existing");
    expect(s.view().plan.slots).toEqual(ALL);
    expect(s.reportAgain([6]).kind).toBe("existing");
  });

  it("stays whole-station after acting on a station-wide cause that was wrong", () => {
    const s = new Session();
    s.inject("C4", 3);
    s.wait(MINUTE).toTechnician("C2", [3]);
    s.do({ type: "partner_says_fixed", slot: null, note: null });
    s.wait(4 * MINUTE).gate();
    expect(s.view().state).toBe("DIAGNOSING");
    s.do({ type: "act", causeId: "C4", route: "TECHNICIAN" });
    expect(s.view().plan.slots).toEqual(ALL);
  });

  it("a slot that was given a battery stays in the test after the battery leaves", () => {
    const s = new Session();
    s.wait(MINUTE).report([3]);
    s.place(5, "sim-battery-spare");
    s.retire(5, "sim-battery-spare");
    expect(s.view().plan.slots).toEqual([3, 5]);
  });

  it("driver swaps while the case is closed do not count", () => {
    const s = new Session();
    s.wait(MINUTE).report([3]);
    s.tapFixed();
    s.wait(4 * MINUTE).gate();
    s.wait(MINUTE).place(6, "sim-battery-spare");
    s.reportAgain([3]);
    expect(s.view()).toMatchObject({ state: "REOPENED", plan: { slots: [3] } });
  });
});

/*
 * B2. What went wrong: a case CLOSED on its own healthy slot while another case
 * at the same station had an active hazard (a 72 C battery two slots away).
 * The station must stay blocked until a technician signs the hazard off.
 * Found by the evaluator in T4 review round 1.
 * This test must never be removed.
 */
describe("REGRESSION B2: no case may close while its station has an open hazard", () => {
  /** Case 1 verifying slot 3 with nothing wrong there; case 2 is about slot 5. */
  const twoCases = () => {
    const s = new Session();
    s.report([3]);
    s.tapFixed();
    s.report([5], "case-2");
    return s;
  };
  const close = (s: Session) =>
    closeCase({ events: s.events, caseId: CASE, history: readHistory(s.events, STATION, 0, s.now), now: s.now });

  it("refuses while another case has an active hazard, and closes after sign-off", () => {
    const s = twoCases();
    s.inject("C9", 5, "h");
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 5 }, "case-2");
    s.wait(4 * MINUTE);
    expect(s.gate()).toMatchObject({ ok: false, code: "hazard_open" });
    expect(close(s)).toMatchObject({ event: null, report: null });
    expect(close(s).problem).toContain("case-2");
    expect(s.view().state).toBe("VERIFYING");

    s.do({ type: "assign_technician", technicianId: "tech-1", jobCardId: "job-1" }, "case-2");
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null }, "case-2");
    // Signed off, but slot 5 still reads over the hazard limit, so nothing may close yet.
    expect(s.gate()).toMatchObject({ ok: true, gate: { passed: false, outcome: "needs_action", actions: [{ slot: 5, action: "make_safe" }] } });
    expect(s.view().state).toBe("VERIFYING");
    s.repair("C9", 5, "h");
    s.wait(4 * MINUTE).gate();
    expect(s.view().state).toBe("CLOSED");
  });

  it("refuses while another case waits for the hazard answer; No lets it close", () => {
    const s = twoCases();
    s.wait(4 * MINUTE).do({ type: "ask_hazard_question" }, "case-2");
    expect(s.gate()).toMatchObject({ ok: false, code: "hazard_open" });
    s.do({ type: "answer_hazard_question", answer: "no" }, "case-2");
    s.gate();
    expect(s.view().state).toBe("CLOSED");
  });

  it("a closing event that raced with the hazard is rejected by the fold", () => {
    const s = twoCases();
    s.wait(4 * MINUTE);
    const { event } = close(s);
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 5 }, "case-2");
    if (event === null) throw new Error("expected a pass");
    s.append([event]);
    expect(s.view().state).toBe("VERIFYING");
    expect(s.view().rejected).toHaveLength(1);
  });

  it("a hazard after the closing does not undo it, and one at another station does not block", () => {
    const s = twoCases();
    s.wait(4 * MINUTE).gate();
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 5 }, "case-2");
    expect(s.view().state).toBe("CLOSED");

    const t = new Session();
    t.report([3]);
    t.tapFixed();
    t.append([{ type: "case_reported", actor: "partner", simTime: t.now, sessionId: SESSION, caseId: "far",
      stationId: "other-station", affectedSlots: [1], reportText: null, source: "partner" }]);
    t.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 1 }, "far");
    t.wait(4 * MINUTE).gate();
    expect(t.view().state).toBe("CLOSED");
  });
});

/*
 * B3. What went wrong: closing was judged in two places by slightly different
 * rules. A battery that was out of service was put into another slot while the
 * case was closed, and the case was reopened. closeCase said "passed" and
 * returned a closing event, the fold rejected it, and the repaired case could
 * NEVER close. Nothing told anyone what to do.
 * Found by the evaluator in T4 review round 2.
 * This test must never be removed.
 */
describe("REGRESSION B3: a repaired case must be able to close, or say what to do", () => {
  const reopened = () => {
    const s = new Session();
    s.toTechnician("C7", [3]);
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
    s.retire(3, "sim-battery-03");
    s.place(3, "n1", 40);
    s.wait(4 * MINUTE).gate();
    expect(s.view().state).toBe("CLOSED");
    s.wait(MINUTE).place(6, "sim-battery-03", 40);
    s.wait(MINUTE).do({ type: "reopen", slots: [3], reportText: null, source: "partner" });
    s.tapFixed();
    s.wait(4 * MINUTE);
    return s;
  };

  it("returns no closing event, and says which battery to take out of which slot", () => {
    const s = reopened();
    const result = s.gate();
    expect(result).toMatchObject({
      ok: true,
      events: [],
      gate: { passed: false, outcome: "needs_action", actions: [{ slot: 6, action: "remove_retired_battery", batteryId: "sim-battery-03" }] },
    });
    expect(result.ok && result.gate?.actions[0].message).toBe("Take battery sim-battery-03 out of slot 6. It is out of service.");
    expect(s.view()).toMatchObject({ state: "VERIFYING", rejected: [] });
  });

  it("closes once that is done", () => {
    const s = reopened();
    s.remove(6, "sim-battery-03");
    s.gate();
    expect(s.view()).toMatchObject({ state: "CLOSED", rejected: [] });
  });
});
