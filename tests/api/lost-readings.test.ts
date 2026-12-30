import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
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

describe("contact is lost while a fix is being checked", () => {
  it("cannot verify: no cause is blamed, and the partner may still fix it", async () => {
    const b = await opened();
    // So that nothing is left for a person to do once the whole station is under test.
    await b.do({ type: "place_battery", slot: 8 });
    // A healthy slot, reported and said to be fixed.
    await b.do({ type: "report", text: "not charging", slot: 3 });
    expect(theCase(await b.do({ type: "say_fixed" })).state).toBe("VERIFYING");
    later(20 * SECOND);
    await b.do({ type: "inject_fault", causeId: "C10" });
    const waiting = await b.watch(5 * MINUTE);
    expect(theCase(waiting)).toMatchObject({ state: "VERIFYING", failedFixes: [] });
    expect(theCase(waiting).checklist?.failures[0]).toMatchObject({ code: "waiting_for_readings", conditionId: "readings_fresh" });

    const ended = await b.watch(8 * MINUTE, (each) => theCase(each).state !== "VERIFYING");
    expect(theCase(ended)).toMatchObject({ round: 2, failedFixes: [], lastFailureReason: { code: "cannot_verify" } });
    expect(theCase(ended).lastFailure).toMatch(/^Cannot verify: no readings/);
    expect(theCase(ended).timeline.some((each) => each.text === "The verification could not be completed.")).toBe(true);
    // It goes on with a question, not at once with a technician for a "failed fix".
    expect(theCase(ended).state).toBe("DIAGNOSING");
    expect(theCase(ended).currentCheck).not.toBeNull();
  });

  it("a battery that has to be replaced stays on the list, but nobody is asked to touch it blindly", async () => {
    const b = await opened();
    await b.do({ type: "report", text: "station theek nahi hai" });
    await b.do({ type: "say_fixed" });
    expect(theCase(await b.watch(10 * SECOND)).checklist?.actions).toMatchObject([{ slot: 8, action: "replace_full_battery" }]);
    await b.do({ type: "inject_fault", causeId: "C10" });
    const silent = await b.watch(MINUTE);
    expect(theCase(silent).checklist).toMatchObject({ outcome: "needs_action", actions: [{ slot: 8, action: "wait" }] });
    // Far beyond the 10 minutes, and beyond the hour of readings that the gate gets first.
    later(3 * 60 * MINUTE);
    const later3h = await b.state();
    expect(theCase(later3h)).toMatchObject({ state: "VERIFYING", failedFixes: [], checklist: { actions: [{ slot: 8, action: "wait" }] } });
    await b.do({ type: "repair", faultId: "fault-1" });
    // By now the others are full as well.
    expect(theCase(await b.watch(10 * SECOND)).checklist?.actions.map((each) => [each.slot, each.action])).toContainEqual([8, "replace_full_battery"]);
  });
});
