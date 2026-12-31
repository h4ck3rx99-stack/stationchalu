import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const opened = async (): Promise<Browser> => {
  const b = new Browser();
  await b.state();
  later(777);
  return b;
};
const jobs = (state: AppState) => state.jobCards.map((each) => each.status);
const faults = (state: AppState) => state.simulator.faults.map((each) => [each.causeId, each.slot]);

describe("a technician at the station can always act", () => {
  /** The check could not be verified, so the case is being diagnosed again while the technician is on the way. */
  const diagnosingAgain = async (): Promise<Browser> => {
    const b = await opened();
    await b.do({ type: "place_battery", slot: 8 });
    let before = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    // Sent because of the diagnosis. Nobody asked for one.
    for (let i = 0; i < 4 && theCase(before).currentCheck !== null; i += 1) {
      before = await b.do({ type: "answer_check", checkId: theCase(before).currentCheck?.id, answer: "does_not_charge" });
    }
    expect(theCase(before).state).toBe("TECHNICIAN");
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "say_fixed" });
    later(20 * SECOND);
    await b.do({ type: "inject_fault", causeId: "C10" });
    const state = await b.watch(15 * MINUTE, (each) => theCase(each).round === 2);
    expect(theCase(state).state).toBe("DIAGNOSING");
    expect(jobs(state)).toEqual(["en_route"]);
    return b;
  };

  it("arriving while the case is diagnosed again: the technician takes over, and can sign off", async () => {
    const b = await diagnosingAgain();
    const here = await b.do({ type: "technician_arrive" });
    expect(theCase(here)).toMatchObject({ state: "TECHNICIAN", currentCheck: null, failedFixes: [] });
    expect(jobs(here)).toEqual(["on_site"]);
    // Honest: nobody was called, the one who is here goes on.
    expect(theCase(here).timeline.at(-1)).toMatchObject({ actor: "system", type: "case_state_changed" });
    expect(theCase(here).timeline.at(-1)?.text).toContain("the technician is already here and takes over.");
    await b.do({ type: "repair", faultId: "fault-2" });
    expect(theCase(await b.do({ type: "sign_off" })).state).toBe("VERIFYING");
    const closed = await b.watch(4 * MINUTE, (each) => theCase(each).state === "CLOSED");
    expect(theCase(closed).state).toBe("CLOSED");
    expect(jobs(closed)).toEqual(["done"]);
  });

  it("already here when a check fails: goes on, with the same job card", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "say_fixed" });
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const state = await b.watch(4 * MINUTE, (each) => theCase(each).round === 2);
    expect(theCase(state)).toMatchObject({ round: 2, state: "TECHNICIAN" });
    expect(jobs(state)).toEqual(["on_site"]);
  });

  it("signing off on a hot slot is still refused", async () => {
    const b = await diagnosingAgain();
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-2" });
    await b.do({ type: "inject_fault", causeId: "C9", slot: 3 });
    await b.watch(3 * MINUTE, (each) => theCase(each).state === "HAZARD");
    expect(await b.send({ type: "sign_off" })).toMatchObject({ ok: false, error: { code: "not_cooling" } });
  });
});

describe("a battery fault goes with its battery", () => {
  it.each(["C7", "C8", "C9"])("%s: the slot is not broken once the battery is gone, and can break again", async (causeId) => {
    const b = await opened();
    const broken = await b.do({ type: "inject_fault", causeId, slot: 3 });
    expect(faults(broken)).toEqual([[causeId, 3]]);
    const swapped = await b.do({ type: "place_battery", slot: 3 });
    expect(faults(swapped)).toEqual([]);
    expect(faults(await b.do({ type: "inject_fault", causeId, slot: 3 }))).toEqual([[causeId, 3]]);
    expect((await b.state()).simulator.faults[0].faultId).toBe("fault-2");
  });

  it("is listed where the battery is, and can be repaired there", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C7", slot: 3 });
    const moved = await b.do({ type: "place_battery", slot: 5, fromSlot: 3 });
    expect(faults(moved)).toEqual([["C7", 5]]);
    expect(moved.physical.slots[5].light).toBe("fault");
    const repaired = await b.do({ type: "repair", faultId: "fault-1" });
    expect(faults(repaired)).toEqual([]);
    expect(repaired.physical.slots[5].light).toBe("charging");
  });

  it("a charger fault stays with the slot", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    expect(faults(await b.do({ type: "place_battery", slot: 3 }))).toEqual([["C4", 3]]);
  });
});
