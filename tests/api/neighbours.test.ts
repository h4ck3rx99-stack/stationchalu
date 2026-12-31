import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { isUrgent, openCases } from "../../lib/client/ops";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

/** The neighbour question works the same whether readings arrive or not (T12c). */
let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const question = (state: AppState) => theCase(state).power?.question ?? null;
const texts = (state: AppState): string => theCase(state).timeline.map((each) => each.text).join("\n");
const ASKED_NEIGHBOURS = /Asked the partner whether the neighbours have power/g;

describe.each([1, 10, 60])("at x%i", (speed) => {
  describe.each([false, true])("station silent: %s", (silent) => {
    const pass = async (b: Browser, minutes: number, until: (state: AppState) => boolean = () => false): Promise<AppState> => {
      let state = await b.state();
      for (let i = 0; i < minutes * 2 && !until(state); i += 1) {
        later((30 * SECOND) / speed);
        state = await b.state();
      }
      return state;
    };
    const say = (b: Browser, state: AppState, answer: string): Promise<AppState> =>
      b.do({ type: "answer_power_question", caseId: "case-1", questionId: question(state)?.questionId, answer });
    const untilAsked = async (b: Browser, about: string): Promise<AppState> => {
      const state = await pass(b, 11, (each) => question(each) !== null);
      expect(question(state)).toMatchObject({ about });
      return state;
    };
    /** A wait for power in which nobody has spoken of the neighbours yet. */
    const waiting = async (causeId: "C1" | "C2"): Promise<Browser> => {
      later(2 * MINUTE);
      const b = new Browser();
      await b.state();
      later(777);
      await b.do({ type: "set_speed", speed });
      await b.do({ type: "report", text: "slot 3 charge nahi ho raha" });
      await b.do({ type: "inject_fault", causeId });
      expect(theCase(await pass(b, 2, (each) => theCase(each).state === "WAITING_POWER")).state).toBe("WAITING_POWER");
      if (silent) await b.do({ type: "inject_fault", causeId: "C10" });
      return b;
    };
    const neighboursAsked = async (causeId: "C1" | "C2"): Promise<{ b: Browser; state: AppState }> => {
      const b = await waiting(causeId);
      const state = await say(b, await untilAsked(b, "power"), "no");
      expect(state.readings.supplyPresent).toBe(silent ? null : false);
      expect(question(state)).toMatchObject({ about: "neighbours" });
      return { b, state };
    };

    it("yes: probably a trip, so an electrician is sent at once", async () => {
      const { b, state } = await neighboursAsked("C2");
      const sent = await say(b, state, "yes");
      expect(sent.jobCards).toHaveLength(1);
      expect(theCase(sent)).toMatchObject({ state: "TECHNICIAN", failedFixes: [], needsDecision: null });
      expect(theCase(sent).ranking[0].causeId).toBe("C2");
      expect(sent.jobCards[0].rankedCauses[0].causeId).toBe("C2");
      const evidence = theCase(sent).ranking[0].evidence.map((each) => each.summary);
      expect(evidence).toContain("The station has no supply.");
      expect(evidence.includes("Readings are arriving.")).toBe(!silent);
      expect(theCase(sent).ranking[0].probability).toBeGreaterThan(0.6);
      expect(sent.technicians.find((each) => each.id === sent.jobCards[0].technicianId)?.skills).toContain("electrical");
      expect(texts(sent)).toContain(`The neighbours have power, but the station still ${silent ? "sends no readings" : "has no supply"}.`);
    });

    it("no: waits, asks about the power every 10 minutes, and about the neighbours again after 30", async () => {
      const { b, state } = await neighboursAsked("C1");
      let now = await say(b, state, "no");
      const asked: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        expect(question(await pass(b, 9))).toBeNull();
        now = await say(b, await untilAsked(b, "power"), "no");
        asked.push(question(now)?.about ?? "none");
        if (question(now) !== null) now = await say(b, now, "no");
      }
      expect(asked).toEqual(["none", "none", "neighbours", "none"]);
      expect(now).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER", needsDecision: null }] });
    });

    it("not sure twice: operations have to decide, nobody is sent, and the questions go on", async () => {
      const { b, state } = await neighboursAsked("C2");
      expect(theCase(await say(b, state, "not_sure"))).toMatchObject({ state: "WAITING_POWER", needsDecision: null, power: { question: null } });
      expect(question(await pass(b, 9))).toBeNull();
      let flagged = await say(b, await untilAsked(b, "neighbours"), "not_sure");
      const since = theCase(flagged).needsDecision?.since;
      expect(since).toBe(flagged.clock.simTime);
      expect(flagged).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER" }] });
      expect(flagged.cases.filter(isUrgent)).toEqual([]);

      // It stays until something is known, and the partner is still asked.
      flagged = await say(b, await untilAsked(b, "power"), "no");
      expect(theCase(flagged).needsDecision).toEqual({ since });
      expect(question(flagged)).toMatchObject({ about: "neighbours" });
      const settled = await say(b, flagged, "no");
      expect(settled).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER", needsDecision: null }] });
    });

    it("not sure twice, then silence: two messages without an answer still send a technician", async () => {
      const { b, state } = await neighboursAsked("C2");
      await say(b, state, "not_sure");
      await say(b, await untilAsked(b, "neighbours"), "not_sure");
      await untilAsked(b, "power");
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toEqual([]);
      later(POWER_ANSWER_REAL_MS + SECOND);
      const sent = await b.state();
      expect(sent.jobCards).toHaveLength(1);
      expect(theCase(sent).needsDecision).toBeNull();
    });

    it("while it is flagged, operations can have a technician called", async () => {
      const { b, state } = await neighboursAsked("C2");
      await say(b, state, "not_sure");
      await say(b, await untilAsked(b, "neighbours"), "not_sure");
      const sent = await b.do({ type: "request_technician" });
      expect(sent.jobCards).toHaveLength(1);
      expect(theCase(sent).needsDecision).toBeNull();
    });

    it("no answer about the neighbours: two messages, then a technician", async () => {
      const { b } = await neighboursAsked("C2");
      later(POWER_ANSWER_REAL_MS + SECOND);
      const second = await b.state();
      expect(question(second)).toMatchObject({ about: "neighbours" });
      expect(second.jobCards).toEqual([]);
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toHaveLength(1);
    });

    it("a danger comes first, and the neighbour question comes back with its whole time", async () => {
      const { b } = await neighboursAsked("C2");
      later(POWER_ANSWER_REAL_MS - 5 * SECOND);
      expect(question(await b.do({ type: "report", text: "batti jal rahi hai" }))).toBeNull();
      later(10 * SECOND);
      const again = await b.do({ type: "answer_hazard_question", answer: "no" });
      expect(question(again)).toMatchObject({ about: "neighbours" });
      expect((question(again)?.deadlineServerTime ?? 0) - Date.now()).toBe(POWER_ANSWER_REAL_MS);
    });

    it.each(["bijli nahi aayi", "abhi nahi aayi", "अभी नहीं आई", "bijli nahi hai"])("typing \"%s\" is about the station, and no answer about the neighbours", async (text) => {
      const { b, state } = await neighboursAsked("C2");
      const { state: after } = await b.send({ type: "report", text });
      expect(question(after)?.questionId).toBe(question(state)?.questionId);
      expect(texts(after)).not.toContain("have no power either");
      expect(texts(after).match(ASKED_NEIGHBOURS)).toHaveLength(1);
    });

    it("typing a plain no is an answer", async () => {
      const { b } = await neighboursAsked("C1");
      expect(texts((await b.send({ type: "report", text: "nahi" })).state)).toContain("The partner said the neighbours have no power either.");
    });
  });

  it("an answer given before the station went silent is used again", async () => {
    later(2 * MINUTE);
    const b = new Browser();
    await b.state();
    later(777);
    let state = await b.do({ type: "inject_fault", causeId: "C1" });
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      const id = theCase(state).currentCheck?.id;
      state = await b.do({ type: "answer_check", checkId: id, answer: id === "check_neighbour_power" ? "no" : "not_sure" });
    }
    await b.do({ type: "set_speed", speed });
    await b.do({ type: "inject_fault", causeId: "C10" });
    for (let i = 0; i < 24 && question(state) === null; i += 1) {
      later((30 * SECOND) / speed);
      state = await b.state();
    }
    state = await b.do({ type: "answer_power_question", answer: "no" });
    expect(question(state)).toBeNull();
    expect(state.jobCards).toEqual([]);
  });
});

it("a flagged case stands below what is urgent or dangerous, and above the rest", () => {
  const view = (id: string, more: object) => ({
    id, state: "DIAGNOSING", openedAt: 0, noTechnicianFree: false, needsDecision: null, hazard: { status: "none" }, ...more,
  });
  const cases = [
    view("old", {}), view("flagged", { openedAt: 9, needsDecision: { since: 9 } }),
    view("danger", { openedAt: 5, hazard: { status: "active" } }), view("urgent", { openedAt: 7, noTechnicianFree: true }),
  ];
  expect(openCases({ cases } as unknown as AppState).map((each) => each.id)).toEqual(["urgent", "danger", "flagged", "old"]);
});
