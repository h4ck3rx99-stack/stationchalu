import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const PUT = "put_good_battery_in_bad_slot";

/** Slot 3 is broken, and the partner is asked to put a good battery in it. */
async function askedToSwap(causeId: "C4" | "C7", restarts = false): Promise<[Browser, AppState]> {
  const b = new Browser(restarts);
  await b.state();
  // Between two readings, as in real use: the fault is noticed and the check asked at once.
  later(MINUTE + 1_234);
  const state = await b.do({ type: "inject_fault", causeId, slot: 3 });
  expect(theCase(state).currentCheck?.id).toBe(PUT);
  // Which battery to use is said with the check, in both languages.
  expect(theCase(state).checkHint?.en).toBe("Please use a working battery that is not full.");
  expect(theCase(state).checkHint?.hi).toContain("पूरी चार्ज न हो");
  later(15 * SECOND);
  return [b, state];
}
const confirmation = (state: AppState) =>
  theCase(state).ranking[0].evidence.find((each) => each.confirmation !== undefined)?.confirmation;
const chance = (state: AppState, causeId: string): number =>
  theCase(state).ranking.find((each) => each.causeId === causeId)?.probability ?? 0;

describe("swap answers are compared with the readings", () => {
  it.each([["one server", false], ["restarts between steps", true]])("a truthful answer is confirmed, and leads to the technician (%s)", async (_name, restarts) => {
    const [b, before] = await askedToSwap("C4", restarts);
    await b.do({ type: "place_battery", slot: 3 });
    later(45 * SECOND);
    let state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    expect(confirmation(state)).toMatchObject({ outcome: "confirmed", measured: { slot: 3, currentA: 0 } });
    expect(chance(state, "C4")).toBeGreaterThan(chance(before, "C4") + 0.2);
    // 79.5% with today's table, just under the 80% line, so one more check follows.
    if (theCase(state).state === "DIAGNOSING") {
      state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "does_not_charge" });
    }
    expect(theCase(state).state).toBe("TECHNICIAN");
    expect(theCase(state).checksThisCase).toBeLessThanOrEqual(2);
    expect(state.jobCards[0].suggestedPart).toBe("charger_module");
  });

  it.each([1, 1_234, 4_999, 5_000])("keeps the symptoms that were seen %s ms after the last reading", async (offset) => {
    const b = new Browser();
    await b.state();
    later(MINUTE + offset);
    const before = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const summaries = (state: AppState) => theCase(state).ranking[0].evidence.map((each) => each.summary);
    expect(summaries(before)).toContain("Slot 3 has no charging current.");
    later(20 * SECOND);
    const after = await b.state();
    expect(theCase(after).ranking[0].causeId).toBe("C4");
    expect(chance(after, "C4")).toBeCloseTo(chance(before, "C4"), 6);
    expect(summaries(after)).toContain("Slot 3 has no charging current.");
  });

  it("a wrong answer is not counted, and the same check is asked again once", async () => {
    const [b, before] = await askedToSwap("C7");
    await b.do({ type: "place_battery", slot: 3 });
    later(45 * SECOND);
    let state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    expect(confirmation(state)).toMatchObject({ outcome: "conflict", measured: { slot: 3 } });
    expect(confirmation(state)?.reason).toContain("the partner said the opposite");
    expect(chance(state, "C4")).toBeLessThanOrEqual(chance(before, "C4") + 0.02);
    expect(theCase(state)).toMatchObject({ state: "DIAGNOSING", currentCheck: { id: PUT }, checkFollowUp: "ask_again", checksThisRound: 2 });

    later(30 * SECOND);
    state = await b.do({ type: "answer_check", checkId: PUT, answer: "charges" });
    expect(confirmation(state)).toMatchObject({ outcome: "confirmed" });
    expect(theCase(state).ranking[0].causeId).toBe("C7");
    expect(theCase(state).currentCheck?.id).not.toBe(PUT);
  });

  it("wrong twice is never asked a third time", async () => {
    const [b] = await askedToSwap("C7");
    await b.do({ type: "place_battery", slot: 3 });
    later(45 * SECOND);
    let state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    later(30 * SECOND);
    state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    for (let i = 0; i < 6 && theCase(state).currentCheck !== null; i += 1) {
      expect(theCase(state).currentCheck?.id).not.toBe(PUT);
      state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "not_sure" });
    }
    expect(theCase(state).checksThisCase).toBeLessThanOrEqual(6);
    expect(theCase(state).state).not.toBe("DIAGNOSING");
  });

  it("a full spare proves nothing: asked again with a battery that is not full", async () => {
    const [b] = await askedToSwap("C7");
    await b.do({ type: "place_battery", slot: 3, battery: "full" });
    later(45 * SECOND);
    let state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    expect(confirmation(state)).toMatchObject({ outcome: "battery_full" });
    expect(theCase(state)).toMatchObject({ currentCheck: { id: PUT }, checkFollowUp: "ask_again_not_full" });
    expect(theCase(state).checkHint?.hi).toBeTruthy();

    later(10 * SECOND);
    await b.do({ type: "place_battery", slot: 3 });
    later(45 * SECOND);
    state = await b.do({ type: "answer_check", checkId: PUT, answer: "charges" });
    expect(confirmation(state)).toMatchObject({ outcome: "confirmed" });
    expect(theCase(state).ranking[0].causeId).toBe("C7");
  });

  it("an answer with no swap in the readings is kept, but marked as not confirmed", async () => {
    const [b, before] = await askedToSwap("C4");
    later(45 * SECOND);
    const state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    expect(confirmation(state)).toMatchObject({ outcome: "unconfirmed" });
    expect(chance(state, "C4")).toBeGreaterThan(chance(before, "C4"));
  });

  it("remembers the symptoms when the partner answers hours later", async () => {
    const [b] = await askedToSwap("C4");
    await b.do({ type: "place_battery", slot: 3 });
    later(5 * 60 * MINUTE);
    const state = await b.do({ type: "answer_check", checkId: PUT, answer: "does_not_charge" });
    expect(confirmation(state)).toMatchObject({ outcome: "confirmed" });
    expect(theCase(state).ranking[0].causeId).toBe("C4");
  });

  it("the bad battery that was swapped out counts as out of service, and the good one does not", async () => {
    const [b] = await askedToSwap("C7");
    await b.do({ type: "place_battery", slot: 3 });
    later(45 * SECOND);
    let state = await b.do({ type: "answer_check", checkId: PUT, answer: "charges" });
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "not_sure" });
    }
    expect(theCase(state).actingCause).toBe("C7");
    if (theCase(state).state === "TECHNICIAN") await b.do({ type: "technician_arrive" });
    await b.do({ type: "say_fixed" });
    state = await b.watch(4 * MINUTE, (each) => theCase(each).state === "CLOSED");
    // No further swap was needed: the good battery stayed in and proved the slot.
    expect(theCase(state).state).toBe("CLOSED");
    const id = b.cookie?.split("=")[1] ?? "";
    const retired = (await db.loadSession(id, 0))?.events.filter((event) => event.type === "battery_taken_out_of_service");
    expect(retired?.map((event) => event.payload.batteryId)).toEqual(["sim-battery-03"]);
  });
});
