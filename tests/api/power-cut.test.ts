import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECK_IDS, type CheckId } from "../../core/types";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { answerPower, phoneScreen } from "../../lib/client/view";
import { Browser, MINUTE, SECOND, answerAboutPower, followTheScreens, honestAnswer, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const texts = (state: AppState): string => JSON.stringify(state.cases.map((view) => view.timeline.map((each) => each.text)));
const opened = async (): Promise<Browser> => {
  later(2 * MINUTE);
  const b = new Browser();
  await b.state();
  later(777);
  return b;
};

/** Answers until this step is what the phone asks for. Null if this fault never leads there. */
type Goal = (state: AppState) => boolean;
async function reach(causeId: string, answers: readonly number[], goal: Goal): Promise<Browser | null> {
  const b = await opened();
  await b.do({ type: "inject_fault", causeId, slot: 3 });
  let state = await b.watch(4 * MINUTE, (each) => each.cases.length > 0);
  for (const choice of answers) {
    if (goal(state)) return b;
    const check = theCase(state).currentCheck;
    if (check === null) return null;
    later(20 * SECOND);
    state = (await b.send({ type: "answer_check", checkId: check.id, answer: check.answers[Math.min(choice, check.answers.length - 1)].id })).state;
  }
  return goal(state) ? b : null;
}

async function expectWaiting(b: Browser, story: string): Promise<void> {
  later(10 * SECOND);
  await b.do({ type: "inject_fault", causeId: "C1" });
  // A charger that was hot needs a moment to cool before the power cut is the clear cause.
  const state = await b.watch(MINUTE, (each) => theCase(each).state === "WAITING_POWER");
  const view = theCase(state);
  expect(view, story).toMatchObject({ state: "WAITING_POWER", currentCheck: null, partnerFix: null, questionId: null, failedFixes: [], lastFailure: null });
  expect(view.ranking[0].causeId, story).toBe("C1");
  expect(phoneScreen(view)).toBe("waiting_power");
  // Nobody goes, however long it lasts, while the partner says that it is dark. The log never says so either.
  const { state: long, asked } = await answerAboutPower(b, 35);
  expect(asked, story).toEqual(["power", "neighbours", "power", "power"]);
  expect(long.jobCards, story).toEqual([]);
  expect(theCase(long), story).toMatchObject({ state: "WAITING_POWER", failedFixes: [] });
  expect(texts(long), story).not.toMatch(/a technician is needed/);
}

describe("a power cut that starts while something is open sends nobody and blames nothing", () => {
  /** A session in which exactly this check waits for its answer, whatever the engine would have asked. */
  const withCheck = async (checkId: CheckId): Promise<Browser> => {
    const from = await reach("C4", [], () => true);
    const rows = (await db.loadSession(from?.cookie?.split("=")[1] ?? "", 0))?.events ?? [];
    const id = randomBytes(16).toString("hex");
    const changed = rows.map((row) => (row.type === "check_requested" ? { ...row, payload: { ...row.payload, checkId } } : row));
    expect(changed.filter((row) => row.type === "check_requested")).toHaveLength(1);
    await db.createSession(id, Date.now(), changed, 1_000);
    const b = new Browser();
    b.cookie = `${from?.cookie?.split("=")[0]}=${id}`;
    return b;
  };

  it.each(CHECK_IDS)("while %s is asked", async (checkId) => {
    const b = await withCheck(checkId);
    expect(theCase(await b.state()).currentCheck?.id).toBe(checkId);
    await expectWaiting(b, checkId);
  });

  it("while an overheated charger is asked about: the harmless check stays until a power cut is clear", async () => {
    const b = await reach("C5", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "inject_fault", causeId: "C1" });
    // After 10 minutes it would be asked again, because without supply nothing but its answer moves it on.
    const state = await b.watch(9 * MINUTE);
    expect(theCase(state).currentCheck?.id).toBe("clear_vents");
    expect(state.jobCards).toEqual([]);
    const next = await b.do({ type: "answer_check", checkId: "clear_vents", answer: "were_clear" });
    expect(theCase(next).currentCheck?.id).toBe("check_neighbour_power");
    expect(next.jobCards).toEqual([]);
  });

  it.each(["C4", "C7"])("a swap that has been made but not answered (%s)", async (causeId) => {
    const b = await reach(causeId, [], () => true);
    if (b === null) throw new Error("no case");
    expect(theCase(await b.state()).currentCheck?.id).toBe("put_good_battery_in_bad_slot");
    await b.do({ type: "place_battery", slot: 3 });
    later(20 * SECOND);
    await expectWaiting(b, causeId);
  });

  it.each(["C5", "C6", "C7", "C8"])("the partner's fix (%s)", async (causeId) => {
    const b = await reach(causeId, [0, 0, 0], (state) => theCase(state).state === "PARTNER_FIX");
    if (b === null) throw new Error("no fix");
    await expectWaiting(b, `fix ${causeId}`);
  });

  it.each(["C5", "C8"])("a fix that is being checked: not blamed for the missing supply (%s)", async (causeId) => {
    const b = await reach(causeId, [0, 0], (state) => theCase(state).state === "PARTNER_FIX");
    if (b === null) throw new Error("no fix");
    if (causeId === "C8") {
      await b.do({ type: "place_battery", slot: 3 });
      await b.do({ type: "say_fixed" });
    } else {
      await b.do({ type: "answer_check", checkId: "clear_vents", answer: "were_blocked" });
    }
    later(20 * SECOND);
    expect(theCase(await b.state()).state).toBe("VERIFYING");
    await expectWaiting(b, "VERIFYING");
  });

  it("the visit of a technician that is being checked: no second one goes", async () => {
    const b = await reach("C4", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "request_technician" });
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-1" });
    expect(theCase(await b.do({ type: "sign_off" })).state).toBe("VERIFYING");
    await b.do({ type: "inject_fault", causeId: "C1" });
    const { state } = await answerAboutPower(b, 35);
    expect(theCase(state)).toMatchObject({ state: "WAITING_POWER", failedFixes: [] });
    expect(state.jobCards).toHaveLength(1);
  });

  it("what the neighbours had before the power went does not count", async () => {
    const b = await opened();
    let state = await b.do({ type: "inject_fault", causeId: "C2" });
    // A trip: the neighbours have power. It is repaired, and then the whole area goes dark.
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      const id = theCase(state).currentCheck?.id ?? "";
      state = await b.do({ type: "answer_check", checkId: id, answer: honestAnswer(state, theCase(state), id) });
    }
    expect(theCase(state).state).toBe("TECHNICIAN");
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-1" });
    later(10 * SECOND);
    await b.do({ type: "sign_off" });
    later(20 * SECOND);
    await b.do({ type: "inject_fault", causeId: "C1" });
    state = await b.watch(MINUTE);
    expect(theCase(state)).toMatchObject({ state: "WAITING_POWER", failedFixes: [] });
    expect(state.jobCards).toHaveLength(1);
  });

  it("a report about a healthy slot, as the evaluator found it", async () => {
    const b = await opened();
    expect(theCase(await b.do({ type: "report", text: "slot 3 charge nahi ho raha" })).currentCheck?.id).toBe("reseat_connector");
    await expectWaiting(b, "report");
  });

  it("a hazard still wins", async () => {
    const b = await reach("C4", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "inject_fault", causeId: "C1" });
    later(6 * SECOND);
    const state = await b.do({ type: "report", text: "smoke!" });
    expect(theCase(state).state).toBe("HAZARD");
    expect(state.jobCards).toHaveLength(1);
  });

  it("a danger question during the cut comes first, and then the wait goes on", async () => {
    const b = await reach("C4", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "report", text: "batti jal rahi hai", slot: 3 });
    await b.do({ type: "inject_fault", causeId: "C1" });
    later(6 * SECOND);
    expect(theCase(await b.state()).hazard.status).toBe("asking");
    const state = await b.do({ type: "answer_hazard_question", answer: "no" });
    expect(theCase(state).state).toBe("WAITING_POWER");
    expect(state.jobCards).toEqual([]);
  });

  it("a partner who asks for a technician gets one, once", async () => {
    const b = await reach("C4", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "inject_fault", causeId: "C1" });
    later(6 * SECOND);
    expect(theCase(await b.state()).state).toBe("WAITING_POWER");
    const state = await b.do({ type: "request_technician" });
    expect(state.jobCards).toHaveLength(1);
    expect(texts(state)).not.toMatch(/Power cut.*a technician is needed|C1: a technician is needed/);
  });

  it("the power returns, the first fault is still there, and it is found and closed", async () => {
    const b = await reach("C4", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "inject_fault", causeId: "C1" });
    later(MINUTE);
    expect(theCase(await b.state()).state).toBe("WAITING_POWER");
    await b.do({ type: "repair", faultId: "fault-2" });
    const path = await followTheScreens(b, "case-1", 60);
    expect(path.at(-1)).toBe("CLOSED");
    expect(texts(await b.state())).not.toMatch(/C1: a technician is needed/);
  });
});

describe("no supply, and nobody has said whether the area is dark", () => {
  const tripped = async (): Promise<{ b: Browser; state: AppState }> => {
    const b = await reach("C4", [], () => true);
    if (b === null) throw new Error("no case");
    await b.do({ type: "inject_fault", causeId: "C2" });
    expect(theCase(await b.watch(9 * MINUTE)).power).toMatchObject({ question: null });
    const state = await b.watch(2 * MINUTE, (each) => theCase(each).power?.question != null);
    expect(phoneScreen(theCase(state))).toBe("power_question");
    return { b, state };
  };

  it("a trip looks the same in the readings: the partner is asked, and a yes leads to a technician", async () => {
    const { b, state } = await tripped();
    await b.do(answerPower(theCase(state), "yes"));
    const sent = await b.watch(4 * MINUTE, (each) => each.jobCards.length > 0);
    expect(theCase(sent)).toMatchObject({ state: "TECHNICIAN", failedFixes: [] });
    expect(theCase(sent).ranking[0].causeId).toBe("C2");
    expect(texts(sent)).toContain("but the station still has no supply");
  });

  it.each(["no", "not_sure"])("%s: that may mean the station, so the neighbours are asked about at once, in stored words", async (answer) => {
    const { b, state } = await tripped();
    const next = theCase(await b.do(answerPower(theCase(state), answer)));
    expect(next).toMatchObject({ state: "WAITING_POWER", power: { question: { about: "neighbours" } } });
    expect(next.power?.question?.questionId).not.toBe(theCase(state).power?.question?.questionId);
    expect(phoneScreen(next)).toBe("power_question");
    expect(await b.send({ type: "say_fixed" })).toMatchObject({ ok: false, error: { code: "neighbour_question_open" } });
  });

  it("a danger comes before the question about the neighbours, and the wait goes on after it", async () => {
    const { b, state } = await tripped();
    await b.do(answerPower(theCase(state), "no"));
    expect(theCase(await b.do({ type: "report", text: "batti jal rahi hai" })).power?.question).toBeNull();
    later(10 * SECOND);
    await b.do({ type: "answer_hazard_question", answer: "no" });
    const again = await b.watch(11 * MINUTE, (each) => theCase(each).power?.question != null);
    expect(theCase(again).power?.question).not.toBeNull();
    expect(again.jobCards).toEqual([]);
  });
});
