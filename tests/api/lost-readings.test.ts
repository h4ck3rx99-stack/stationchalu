import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { Browser, MINUTE, SECOND, followTheScreens, later, startServer, stopServer, theCase } from "./helpers";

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
    // Not a second longer than 10 minutes of silence: then someone who can help is sent.
    expect(theCase(await b.watch(8 * MINUTE)).state).toBe("VERIFYING");
    const sent = await b.watch(2 * MINUTE, (each) => theCase(each).state !== "VERIFYING");
    expect(theCase(sent)).toMatchObject({ state: "TECHNICIAN", round: 1, failedFixes: [], lastFailure: null });
    expect(theCase(sent).timeline.some((each) => each.text === "No readings for 10 minutes, and the partner cannot go on.")).toBe(true);
    // For a silent station that is the network technician, with a router.
    expect(sent.jobCards).toMatchObject([{ status: "en_route", suggestedPart: "router" }]);
    expect(sent.technicians.find((each) => each.id === sent.jobCards[0].technicianId)?.skills).toContain("network");

    later(3 * 60 * MINUTE);
    expect((await b.state()).jobCards).toHaveLength(1);
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-1" });
    expect(theCase(await b.watch(MINUTE, (each) => theCase(each).state === "VERIFYING")).state).toBe("VERIFYING");
    const checking = await b.watch(10 * SECOND);
    // By now the other batteries are full as well.
    expect(theCase(checking).checklist?.actions.map((each) => [each.slot, each.action])).toContainEqual([8, "replace_full_battery"]);
    expect((await followTheScreens(b)).at(-1)).toBe("CLOSED");
  });

  it("asking for a technician works during a check, also while nothing can be read", async () => {
    const b = await opened();
    await b.do({ type: "report", text: "station theek nahi hai" });
    await b.do({ type: "say_fixed" });
    await b.do({ type: "inject_fault", causeId: "C10" });
    later(40 * SECOND);
    const asked = await b.do({ type: "request_technician" });
    expect(theCase(asked)).toMatchObject({ state: "TECHNICIAN", failedFixes: [] });
    expect(asked.jobCards).toHaveLength(1);
  });
});

it("contact lost during a power cut: a technician after 10 minutes, as nobody would see the power return", async () => {
  const b = await opened();
  let state = await b.do({ type: "inject_fault", causeId: "C1" });
  for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
    const id = theCase(state).currentCheck?.id;
    state = await b.do({ type: "answer_check", checkId: id, answer: id === "check_neighbour_power" ? "no" : "not_sure" });
  }
  // With readings, a power cut never gets a technician, however long it lasts.
  later(60 * MINUTE);
  expect(await b.state()).toMatchObject({ cases: [{ state: "WAITING_POWER" }], jobCards: [] });
  await b.do({ type: "inject_fault", causeId: "C10" });
  expect(theCase(await b.watch(9 * MINUTE)).state).toBe("WAITING_POWER");
  state = await b.watch(2 * MINUTE);
  expect(theCase(state)).toMatchObject({ state: "TECHNICIAN", failedFixes: [] });
  expect(state.jobCards).toMatchObject([{ status: "en_route" }]);
});

describe("a technician who is on the job is not sent twice", () => {
  const jobsOf = (state: AppState) => state.jobCards.map((each) => each.status);

  it("not by asking again, in any state", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    const again = await b.send({ type: "request_technician" });
    expect(again).toMatchObject({ ok: true, reason: { code: "technician_already_sent" } });
    expect(jobsOf(again.state)).toEqual(["en_route"]);

    // During a check that started while the technician is still on the way: the check goes on.
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "say_fixed" });
    const during = await b.do({ type: "request_technician" });
    expect(theCase(during).state).toBe("VERIFYING");
    expect(jobsOf(during)).toEqual(["en_route"]);
    expect(theCase(await b.watch(4 * MINUTE)).state).toBe("CLOSED");
  });

  it("not when a check goes silent and comes back, more than once", async () => {
    const b = await opened();
    await b.do({ type: "report", text: "station theek nahi hai" });
    await b.do({ type: "say_fixed" });
    await b.watch(10 * SECOND);
    for (let fault = 1; fault <= 3; fault += 1) {
      await b.do({ type: "inject_fault", causeId: "C10" });
      const sent = await b.watch(12 * MINUTE, (each) => theCase(each).state === "TECHNICIAN");
      expect(theCase(sent).state).toBe("TECHNICIAN");
      expect(jobsOf(sent)).toEqual(["en_route"]);
      await b.do({ type: "repair", faultId: `fault-${fault}` });
      expect(theCase(await b.watch(2 * MINUTE, (each) => theCase(each).state === "VERIFYING")).state).toBe("VERIFYING");
      // Long enough for the gate to see slot 8's battery again.
      await b.watch(10 * SECOND);
    }
  });

  it("an earlier request does not end the check after the technician's own work", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "sign_off" });
    const closed = await b.watch(4 * MINUTE, (each) => theCase(each).state !== "VERIFYING");
    expect(theCase(closed).state).toBe("CLOSED");
    expect(jobsOf(closed)).toEqual(["done"]);
  });
});
