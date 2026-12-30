import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

describe.each([
  ["one server", false],
  ["a server that restarts between any two steps", true],
])("the six demo steps, with no LLM key, on %s", (_name, restarts) => {
  it("goes from a broken charger to a case that closes itself", async () => {
    const b = new Browser(restarts);
    const fresh = await b.state();
    expect(fresh).toMatchObject({ simulated: true, storage: "memory", basicMode: true, cases: [], station: { status: "operational" } });
    expect(fresh.drivers.map((each) => each.status)).toEqual(["on_the_way", "on_the_way"]);

    // 1. Break slot 3's charger.
    later(MINUTE + 1_234);
    const broken = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });

    // 2. The agent notices, and the partner says in Hindi that it isn't charging.
    expect(theCase(broken)).toMatchObject({ state: "DIAGNOSING", affectedSlots: [3] });
    later(4 * SECOND);
    const reported = await b.do({ type: "report", text: "भैया, बैटरी चार्ज नहीं हो रही है" });
    expect(reported.cases).toHaveLength(1);
    expect(theCase(reported).affectedSlots).toEqual([3]);

    // 3. It asks for one check, and the ranking visibly shifts.
    const before = theCase(reported);
    expect(before.currentCheck?.textHi).toBeTruthy();
    expect(before.ranking[0].causeId).toBe("C4");
    later(20 * SECOND);
    let state = await b.do({ type: "answer_check", checkId: before.currentCheck?.id, answer: "does_not_charge" });
    expect(theCase(state).ranking[0].probability).toBeGreaterThan(before.ranking[0].probability + 0.15);

    // 4. A technician is sent with the right part, and two drivers are rerouted.
    if (theCase(state).currentCheck !== null) {
      state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "does_not_charge" });
    }
    expect(theCase(state).state).toBe("TECHNICIAN");
    const [card] = state.jobCards;
    expect(card).toMatchObject({ status: "en_route", suggestedPart: "charger_module", affectedSlots: [3], hazardActive: false });
    expect(card.rankedCauses[0].causeId).toBe("C4");
    expect(card.checksDone.length).toBeGreaterThan(0);
    expect(state.technicians.find((each) => each.id === card.technicianId)).toMatchObject({ available: false });
    expect(state.technicians.find((each) => each.id === card.technicianId)?.vanParts).toContain("charger_module");
    expect(state.drivers.map((each) => each.status)).toEqual(["rerouted", "rerouted"]);
    for (const { plan } of state.drivers) expect(plan).not.toMatchObject({ stationId: state.station.id });

    // 5. Someone taps "Fixed" while it is still broken. The agent refuses and shows that no current is flowing.
    later(1_234);
    const believed = theCase(state).ranking;
    for (let taps = 0; taps < 2; taps += 1) {
      const tapped = await b.send({ type: "say_fixed" });
      expect(tapped).toMatchObject({ ok: false, notice: null, error: { code: "still_broken" } });
      expect(tapped.error?.message).toContain("Slot 3: no current, 0 A");
      expect(tapped.reason).toMatchObject({ code: "no_current", conditionId: "charging_current_above_threshold", slot: 3, measured: 0, unit: "A" });
      expect(theCase(tapped.state)).toMatchObject({ state: "TECHNICIAN", closedAt: null, checklist: null, failedFixes: [] });
      expect(theCase(tapped.state).ranking).toEqual(believed);
    }

    // 6. Repair the slot. The checklist turns green and the case closes itself.
    await b.do({ type: "technician_arrive" });
    later(5 * SECOND);
    await b.do({ type: "repair", faultId: state.simulator.faults[0].faultId });
    expect(theCase(await b.do({ type: "sign_off" }))).toMatchObject({ state: "VERIFYING", checklist: { outcome: "waiting" } });
    state = await b.watch(4 * MINUTE, (each) => theCase(each).state === "CLOSED");
    expect(theCase(state)).toMatchObject({ state: "CLOSED", checklist: { outcome: "passed" } });
    for (const condition of Object.values(theCase(state).checklist?.conditions ?? {})) expect(condition).toMatchObject({ status: "pass", code: "ok" });
    expect(state.station.status).toBe("operational");
    expect(state.drivers.map((each) => each.status)).toEqual(["on_the_way", "on_the_way"]);
    expect(state.jobCards[0].status).toBe("done");
    expect(state.technicians.every((each) => each.available)).toBe(true);
    const closing = theCase(state).timeline.filter((each) => each.type === "case_closed");
    expect(closing).toMatchObject([{ actor: "gate" }]);
  });

  it("goes back to diagnosis when nothing is repaired, and never closes", async () => {
    const b = new Browser(restarts);
    await b.state();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    await b.do({ type: "technician_arrive" });
    // The technician says it is done, but it is not.
    expect(theCase(await b.do({ type: "sign_off", causeId: "C4" })).checklist?.failures[0].message).toContain("no current");
    const state = await b.watch(4 * MINUTE, (each) => theCase(each).round === 2);
    expect(theCase(state)).toMatchObject({ round: 2, closedAt: null, failedFixes: ["C4"] });
    expect(theCase(state).lastFailure).toContain("Slot 3: no current, 0 A");
    expect(theCase(state).lastFailureReason).toMatchObject({ code: "no_current", slot: 3, measured: 0, unit: "A" });
    // The partner had asked for a technician, so the next one is on the way.
    expect(state.jobCards.map((each) => each.status)).toEqual(["done", "en_route"]);
    expect((await b.watch(3 * MINUTE)).cases.every((each) => each.state !== "CLOSED")).toBe(true);
  });
});

it("a Fixed tap during diagnosis is refused with the reason, and starts the gate once the readings are good", async () => {
  const b = new Browser();
  await b.state();
  await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  later(3 * SECOND);
  const tapped = await b.send({ type: "say_fixed" });
  expect(tapped).toMatchObject({ ok: false, error: { code: "still_broken" } });
  expect(tapped.error?.message).toContain("Slot 3: no current, 0 A");
  expect(theCase(tapped.state).state).toBe("DIAGNOSING");
  await b.do({ type: "repair", faultId: "fault-1" });
  expect(theCase(await b.do({ type: "say_fixed" })).state).toBe("VERIFYING");
  expect(theCase(await b.watch(4 * MINUTE)).state).toBe("CLOSED");
});

it("gives the real reason even when Fixed is tapped before the first reading after the fault", async () => {
  const b = new Browser();
  await b.state();
  later(SECOND);
  await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  await b.do({ type: "request_technician" });
  later(SECOND);
  expect((await b.send({ type: "say_fixed" })).error?.message).toContain("Slot 3: no current, 0 A");
});
