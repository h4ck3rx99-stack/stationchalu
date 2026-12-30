import { describe, expect, it } from "vitest";
import { CHECK_IDS, type CheckId } from "../../../core/types";
import { nextCheck, rank, swapFollowUp, type AskedCheck } from "../../../core/diagnose";
import { CHECKS } from "../../../core/safety/checks";
import { MINUTE, Session } from "./helpers";

const PUT = "put_good_battery_in_bad_slot";
const MOVE = "move_battery_to_good_slot";

function diagnosing(): Session {
  const s = new Session();
  s.wait(MINUTE).report([3]);
  s.do({ type: "start_diagnosis" });
  return s;
}
const ask = (s: Session, checkId: CheckId, repeat?: boolean) =>
  s.try({ type: "request_check", checkId, ...(repeat === undefined ? {} : { repeat }) });
const answer = (s: Session, checkId: CheckId) =>
  s.do({ type: "answer_check", checkId, slot: 3, answer: "not_sure", detail: null });
const askAndAnswer = (s: Session, checkId: CheckId, repeat?: boolean) => {
  expect(ask(s, checkId, repeat).ok).toBe(true);
  answer(s, checkId);
};

/** A failed fix, which starts the next round. */
function nextRound(s: Session): void {
  s.inject("C4", 3, `f${s.events.length}`);
  s.do({ type: "act", causeId: "C6", route: "PARTNER_FIX" });
  s.do({ type: "partner_says_fixed", slot: 3, note: null });
  s.wait(3 * MINUTE).gate();
  expect(s.view().state).toBe("DIAGNOSING");
}

describe("repeating a swap check", () => {
  it.each([PUT, MOVE] as const)("%s: once in a round, and only when marked as a repeat", (id) => {
    const s = diagnosing();
    askAndAnswer(s, id);
    expect(ask(s, id)).toMatchObject({ ok: false, code: "not_allowed" });
    expect(ask(s, id, false)).toMatchObject({ ok: false, code: "not_allowed" });
    askAndAnswer(s, id, true);
    expect(ask(s, id, true)).toMatchObject({ ok: false, code: "not_allowed" });
    expect(s.view().checks.map((check) => check.repeat)).toEqual([false, true]);
    expect(s.view().rejected).toEqual([]);
  });

  it("the log shows it: the same check twice with the same round", () => {
    const s = diagnosing();
    askAndAnswer(s, PUT);
    askAndAnswer(s, PUT, true);
    const asks = s.events.filter((event) => event.type === "check_requested");
    expect(asks.map(({ checkId, round }) => [checkId, round])).toEqual([[PUT, 1], [PUT, 1]]);
  });

  it("each swap check has its own repeat, one for the whole case", () => {
    const s = diagnosing();
    askAndAnswer(s, PUT);
    askAndAnswer(s, PUT, true);
    nextRound(s);
    // A new round may ask it again as usual, but not repeat it.
    askAndAnswer(s, PUT);
    expect(ask(s, PUT, true)).toMatchObject({ ok: false, code: "not_allowed" });
    askAndAnswer(s, MOVE);
    askAndAnswer(s, MOVE, true);
  });

  it("does not repeat a check that is still waiting for its answer", () => {
    const s = diagnosing();
    expect(ask(s, PUT).ok).toBe(true);
    expect(ask(s, PUT, true)).toMatchObject({ ok: false, code: "not_allowed" });
  });

  it.each(CHECK_IDS.filter((id) => id !== PUT && id !== MOVE))("never repeats %s", (id) => {
    const s = diagnosing();
    askAndAnswer(s, id);
    expect(ask(s, id, true)).toMatchObject({ ok: false, code: "not_allowed" });
  });

  it("a repeat counts towards 4 a round and 6 a case", () => {
    const s = diagnosing();
    for (const id of ["clear_vents", "reseat_connector", "look_slot_light", PUT] as const) askAndAnswer(s, id);
    expect(ask(s, PUT, true)).toMatchObject({ ok: false, code: "check_limit" });
    nextRound(s);
    askAndAnswer(s, PUT);
    askAndAnswer(s, PUT, true);
    expect(ask(s, MOVE)).toMatchObject({ ok: false, code: "check_limit" });
  });

  it("the log is checked, not trusted: a repeat that breaks the rule is counted but rejected", () => {
    const s = diagnosing();
    askAndAnswer(s, "clear_vents");
    const again = s.events.find((event) => event.type === "check_requested");
    if (again === undefined) throw new Error("no request");
    s.append([again]);
    expect(s.view()).toMatchObject({ checksThisCase: 2, rejected: [{ accepted: false }] });
  });

  it("accepts whatever diagnosis asks for after a conflict, in this round or the next", () => {
    const allowed = CHECK_IDS.map((id) => CHECKS[id]);
    const ranking = rank({ reading: null, affectedSlots: [3], answers: [] });
    for (const startNewRound of [false, true]) {
      const s = diagnosing();
      askAndAnswer(s, PUT);
      if (startNewRound) nextRound(s);
      const asked: AskedCheck[] = [{ checkId: PUT, round: 1, answer: "charges", outcome: "conflict" }];
      const next = nextCheck(ranking, allowed, { currentRound: s.view().round, asked });
      expect(next?.id).toBe(PUT);
      expect(ask(s, PUT, swapFollowUp(asked, PUT) === "ask_again").ok).toBe(true);
    }
  });
});
