import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState, CaseStateView } from "../../lib/engine";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { Browser, MINUTE, SECOND, honestAnswer, later, startServer, stopServer, theCase } from "./helpers";

/**
 * Two bugs that the evaluator found in T12a review round 2. These tests must
 * never be removed.
 */
let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const texts = (state: AppState): string => theCase(state).timeline.map((each) => each.text).join("\n");
const question = (state: AppState): CaseStateView["power"] extends infer P ? (P extends { question: infer Q } ? Q : null) : never =>
  (theCase(state).power?.question ?? null) as never;

describe.each([1, 10, 60])("at x%i", (speed) => {
  /** Lets simulated minutes pass, with a poll every simulated half minute. */
  const pass = async (b: Browser, minutes: number, until: (state: AppState) => boolean = () => false): Promise<AppState> => {
    let state = await b.state();
    for (let i = 0; i < minutes * 2 && !until(state); i += 1) {
      later((30 * SECOND) / speed);
      state = await b.state();
    }
    return state;
  };
  const opened = async (): Promise<Browser> => {
    later(2 * MINUTE);
    const b = new Browser();
    await b.state();
    later(777);
    await b.do({ type: "set_speed", speed });
    return b;
  };
  const untilAsked = async (b: Browser, kind: "power" | "neighbours"): Promise<AppState> => {
    const state = await pass(b, 11, (each) => question(each) !== null);
    expect(question(state)).toMatchObject({ about: kind });
    return state;
  };
  const say = (b: Browser, state: AppState, answer: string): Promise<AppState> =>
    b.do({ type: "answer_power_question", caseId: "case-1", questionId: question(state)?.questionId, answer });

  describe("B1: a trip must never wait for ever", () => {
    /**
     * What went wrong: the readings of a trip (C2) and of a power cut are the
     * same. The case waited for power, one honest "No" ended the questions, and
     * a partner who never answered was asked for ever. Nobody was ever sent.
     */
    const tripped = async (causeId = "C2"): Promise<Browser> => {
      const b = await opened();
      expect(theCase(await b.do({ type: "report", text: "slot 3 charge nahi ho raha" })).currentCheck?.id).toBe("reseat_connector");
      await b.do({ type: "inject_fault", causeId });
      const state = await pass(b, 2, (each) => theCase(each).state === "WAITING_POWER");
      expect(theCase(state).state).toBe("WAITING_POWER");
      return b;
    };

    it("no, and the neighbours have power: it is the station, so a technician goes", async () => {
      const b = await tripped();
      const next = await say(b, await untilAsked(b, "power"), "no");
      expect(question(next)).toMatchObject({ about: "neighbours" });
      await say(b, next, "yes");
      const sent = await pass(b, 3, (each) => each.jobCards.length > 0);
      expect(sent.jobCards).toHaveLength(1);
      expect(theCase(sent)).toMatchObject({ state: "TECHNICIAN", failedFixes: [] });
      expect(theCase(sent).ranking[0].causeId).toBe("C2");
      expect(texts(sent)).toContain("The neighbours have power, but the station still has no supply.");
    });

    it("never an answer: two messages, then a technician", async () => {
      const b = await tripped();
      await untilAsked(b, "power");
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toEqual([]);
      later(POWER_ANSWER_REAL_MS + SECOND);
      const sent = await b.state();
      expect(sent.jobCards).toHaveLength(1);
      expect(texts(sent)).toContain("No answer to 2 messages about the power.");
    });

    it("one message about the power and one about the neighbours count together, and a tap starts again", async () => {
      const b = await tripped();
      const asked = await say(b, await untilAsked(b, "power"), "no");
      expect(question(asked)).toMatchObject({ about: "neighbours" });
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect(question(await b.state())).toMatchObject({ about: "neighbours" });
      await b.send({ type: "report", text: "ek minute" });
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toEqual([]);
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toHaveLength(1);
    });

    // Until T12c this sent a technician. Now a person at operations decides, and the case is still never forgotten.
    it("not sure about the neighbours: asked once more after 10 minutes, then operations have to decide", async () => {
      const b = await tripped();
      const asked = await say(b, await untilAsked(b, "power"), "no");
      expect(question(await say(b, asked, "not_sure"))).toBeNull();
      expect(question(await pass(b, 9))).toBeNull();
      const flagged = await say(b, await untilAsked(b, "neighbours"), "not_sure");
      expect(flagged.jobCards).toEqual([]);
      expect(theCase(flagged).needsDecision).toEqual({ since: flagged.clock.simTime });
      // And it is still asked every 10 minutes: silence from here on sends a technician.
      await untilAsked(b, "power");
      later(POWER_ANSWER_REAL_MS + SECOND);
      await b.state();
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toHaveLength(1);
    });

    it("not sure about the neighbours in the check already counts as the first time", async () => {
      const b = await opened();
      let state = await b.do({ type: "inject_fault", causeId: "C2" });
      for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
        const id = theCase(state).currentCheck?.id ?? "";
        state = await b.do({ type: "answer_check", checkId: id, answer: "not_sure" });
      }
      expect(theCase(state).state).toBe("WAITING_POWER");
      expect(theCase(state).needsDecision).toBeNull();
      const flagged = await say(b, await untilAsked(b, "neighbours"), "not_sure");
      expect(theCase(flagged).needsDecision).not.toBeNull();
      expect(flagged.jobCards).toEqual([]);
    });

    it("the neighbours are dark too: waits, asks about the power every 10 minutes, and sends nobody", async () => {
      const b = await tripped("C1");
      let state = await say(b, await say(b, await untilAsked(b, "power"), "no"), "no");
      expect(theCase(state)).toMatchObject({ state: "WAITING_POWER", power: { question: null } });
      for (let i = 0; i < 2; i += 1) {
        expect(question(await pass(b, 9))).toBeNull();
        state = await say(b, await untilAsked(b, "power"), "no");
        expect(question(state)).toBeNull();
      }
      expect(state.jobCards).toEqual([]);
    });

    it("the area comes back but the station does not: an old answer does not keep it waiting", async () => {
      for (const yes of [true, false]) {
        const b = await tripped("C1");
        let state = await say(b, await say(b, await untilAsked(b, "power"), "no"), "no");
        await b.do({ type: "inject_fault", causeId: "C2" });
        await b.do({ type: "repair", faultId: "fault-1" });
        // With `yes` they mean the area. Otherwise they mean the station, which has none.
        for (let i = 0; i < 8 && state.jobCards.length === 0; i += 1) {
          state = await pass(b, 11, (each) => question(each) !== null || each.jobCards.length > 0);
          const open = question(state);
          if (open !== null) state = await say(b, state, open.about === "neighbours" || yes ? "yes" : "no");
        }
        expect(state.jobCards, `yes ${yes}`).toHaveLength(1);
      }
    });

    it("a check asked while the supply was already gone does not wait for ever either", async () => {
      const b = await opened();
      const state = await b.do({ type: "inject_fault", causeId: "C2" });
      expect(theCase(state).currentCheck).not.toBeNull();
      await pass(b, 9);
      expect((await b.state()).jobCards).toEqual([]);
      await pass(b, 2);
      later(POWER_ANSWER_REAL_MS + SECOND);
      await b.state();
      later(POWER_ANSWER_REAL_MS + SECOND);
      expect((await b.state()).jobCards).toHaveLength(1);
    });
  });

  describe("B2: a power cut must not hide a failed repair", () => {
    /**
     * What went wrong: the move to WAITING_POWER made C1 the acting cause, so
     * the repair that failed after the cut was not counted, no technician went,
     * and the same step was offered again.
     */
    const FIXED_BY_PARTNER = ["C6", "C7", "C8"] as const;
    const repaired = async (causeId: string): Promise<Browser> => {
      const b = await opened();
      await b.do({ type: "set_speed", speed: 1 });
      await b.do({ type: "inject_fault", causeId, slot: 3 });
      let state = await b.watch(4 * MINUTE, (each) => each.cases.length > 0);
      for (let i = 0; i < 6 && theCase(state).state === "DIAGNOSING"; i += 1) {
        const id = theCase(state).currentCheck?.id ?? "";
        const swap = id === "put_good_battery_in_bad_slot" && causeId !== "C6";
        // With C6 the first answer is a wrong "it charges", which is what leads to this step.
        const answer = causeId === "C6" ? theCase(state).currentCheck?.answers[0].id
          : id === "reseat_connector" ? "does_not_charge" : honestAnswer(state, theCase(state), id);
        later(5 * SECOND);
        if (swap) await b.do({ type: "place_battery", slot: 3 });
        await b.watch((swap ? 90 : 20) * SECOND);
        state = await b.do({ type: "answer_check", checkId: id, answer });
      }
      if (theCase(state).state === "PARTNER_FIX") {
        if (causeId === "C6") await b.do({ type: "answer_check", checkId: "reseat_connector", answer: "charges" });
        else {
          await b.do({ type: "place_battery", slot: 3 });
          await b.do({ type: "say_fixed" });
        }
      }
      expect(theCase(await b.state())).toMatchObject({ state: "VERIFYING", actingCause: causeId });
      return b;
    };
    /** The end of the story, with and without a power cut in the middle. */
    const end = async (causeId: string, cut: boolean): Promise<AppState> => {
      const b = await repaired(causeId);
      // Now the repair cannot hold: the charger dies too.
      await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
      if (cut) {
        const lost = await b.do({ type: "inject_fault", causeId: "C1" });
        await b.do({ type: "set_speed", speed });
        expect(theCase(await pass(b, 2)).state).toBe("WAITING_POWER");
        await b.do({ type: "repair", faultId: lost.simulator.faults.find((each) => each.causeId === "C1")?.faultId });
      } else await b.do({ type: "set_speed", speed });
      return pass(b, 8, (each) => theCase(each).failedFixes.length > 0 && theCase(each).state !== "VERIFYING");
    };

    it.each(FIXED_BY_PARTNER)("%s, repaired by the partner: counts as failed, and a technician goes", async (causeId) => {
      for (const cut of [false, true]) {
        const state = await end(causeId, cut);
        expect(theCase(state), `cut ${cut}`).toMatchObject({ state: "TECHNICIAN", failedFixes: [causeId] });
        expect(state.jobCards, `cut ${cut}`).toHaveLength(1);
        expect(texts(state)).toContain(`${causeId}: verification failed.`);
        expect(texts(state)).not.toContain("C1: verification failed");
      }
    });

    /** The power goes and comes back. Before that, `speed` begins. */
    const cutAndBack = async (b: Browser): Promise<void> => {
      const lost = await b.do({ type: "inject_fault", causeId: "C1" });
      await b.do({ type: "set_speed", speed });
      expect(theCase(await pass(b, 2)).state).toBe("WAITING_POWER");
      await b.do({ type: "repair", faultId: lost.simulator.faults.find((each) => each.causeId === "C1")?.faultId });
    };

    it("repaired by a technician: counts as failed just as without the cut", async () => {
      const story = async (cut: boolean): Promise<AppState> => {
        const b = await opened();
        await b.do({ type: "set_speed", speed: 1 });
        await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
        await b.do({ type: "request_technician" });
        await b.do({ type: "technician_arrive" });
        await b.do({ type: "repair", faultId: "fault-1" });
        later(10 * SECOND);
        await b.do({ type: "sign_off", causeId: "C4" });
        await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
        if (cut) await cutAndBack(b);
        else await b.do({ type: "set_speed", speed });
        return pass(b, 8, (each) => theCase(each).failedFixes.length > 0 && theCase(each).state !== "VERIFYING");
      };
      const [without, withCut] = [theCase(await story(false)), theCase(await story(true))];
      expect(without.failedFixes).toHaveLength(1);
      expect([withCut.state, withCut.failedFixes, withCut.currentCheck?.id]).toEqual([without.state, without.failedFixes, without.currentCheck?.id]);
    });

    it("a good repair is not blamed for the missing power, and the case closes", async () => {
      const b = await repaired("C8");
      await cutAndBack(b);
      let state = await b.state();
      for (let i = 0; i < 40 && theCase(state).state !== "CLOSED"; i += 1) {
        const slot = theCase(state).checklist?.actions.find((each) => each.action !== "wait" && each.action !== "make_safe")?.slot;
        if (slot) await b.send({ type: "place_battery", slot });
        state = await pass(b, 1);
        expect(theCase(state).failedFixes).toEqual([]);
      }
      expect(theCase(state).state).toBe("CLOSED");
      expect(state.jobCards).toEqual([]);
    });

    it("a step that nobody had done yet when the power went did not fail", async () => {
      const b = await opened();
      await b.do({ type: "set_speed", speed: 1 });
      await b.do({ type: "inject_fault", causeId: "C8", slot: 3 });
      expect(theCase(await b.watch(4 * MINUTE, (each) => each.cases[0]?.state === "PARTNER_FIX")).actingCause).toBe("C8");
      await cutAndBack(b);
      const state = await pass(b, 8, (each) => !["VERIFYING", "WAITING_POWER"].includes(theCase(each).state));
      expect(theCase(state)).toMatchObject({ state: "PARTNER_FIX", actingCause: "C8", failedFixes: [] });
      expect(state.jobCards).toEqual([]);
    });
  });
});
