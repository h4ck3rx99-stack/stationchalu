import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAUSE_IDS } from "../../core/types";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { Browser, MINUTE, SECOND, honestAnswer, later, leaveAlone, powerCut, startServer, stopServer, theCase, waitingFor } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const WIDE = ["C1", "C2", "C3", "C10"];

/** Does the next thing that the partner's screen asks for. False if it asks for nothing. */
async function partnerStep(b: Browser, state: AppState, honest: boolean): Promise<boolean> {
  const view = theCase(state);
  const step = view.currentCheck ?? view.partnerFix;
  if (step !== null && view.state !== "CLOSED") {
    if (view.partnerFix !== null && step.id === "put_good_battery_in_bad_slot") {
      await b.send({ type: "place_battery", slot: view.affectedSlots[0] ?? 1 });
      return (await b.send({ type: "say_fixed" })).ok;
    }
    const answer = honest ? honestAnswer(state, view, step.id) : step.answers[0].id;
    await b.send({ type: "answer_check", checkId: step.id, answer });
    return true;
  }
  const slot = view.checklist?.actions.find((each) => /battery/.test(each.action))?.slot;
  return slot !== undefined && slot !== null && (await b.send({ type: "place_battery", slot })).ok;
}

describe("LIVE: no open case waits for ever for nothing", () => {
  // The partner stops answering after 0, 1, 2 ... steps, honest or not, and contact may be lost right then.
  it.each(CAUSE_IDS)("%s, whenever the partner stops and whether or not contact is lost", async (causeId) => {
    for (const honest of [true, false]) {
      for (const silence of [false, true]) {
        for (let steps = 0; steps < 5; steps += 1) {
          later(2 * MINUTE);
          const b = new Browser();
          await b.state();
          later(777);
          await b.do({ type: "inject_fault", causeId, ...(WIDE.includes(causeId) ? {} : { slot: 3 }) });
          let state = await b.watch(3 * MINUTE, (each) => each.cases.length > 0);
          for (let i = 0; i < steps && (await partnerStep(b, state, honest)); i += 1) {
            later(MINUTE);
            state = await b.state();
          }
          if (silence && causeId !== "C10") await b.do({ type: "inject_fault", causeId: "C10" });
          const stuck = waitingFor(await leaveAlone(b)).filter((each) => each.for === null);
          expect(stuck, `honest ${honest}, silence ${silence}, after ${steps} steps`).toEqual([]);
        }
      }
    }
  }, 30_000);

  // The partner answers the first questions about the power like this, and then stops answering.
  it.each([1, 10, 60])("a power cut without readings, whatever is answered about the power, at x%i", async (speed) => {
    const answers = [[], ["no"], ["not_sure", "no"], ["yes"], ["no", "yes"]];
    for (const back of ["nothing", "power", "station"]) {
      for (const said of answers) {
        later(2 * MINUTE);
        const b = await powerCut(speed);
        let state = await b.state();
        for (const answer of said) {
          for (let i = 0; i < 40 && !theCase(state).power?.question; i += 1) {
            later((MINUTE / speed) + SECOND);
            state = await b.state();
          }
          state = await b.do({ type: "answer_power_question", answer });
        }
        if (back !== "nothing") await b.do({ type: "repair", faultId: "fault-1" });
        if (back === "station") await b.do({ type: "repair", faultId: "fault-2" });
        // Two messages take 2 real minutes, which is 2 hours at x60.
        const stuck = waitingFor(await leaveAlone(b, 60 + 4 * speed)).filter((each) => each.for === null);
        expect(stuck, `x${speed}, ${back} came back, answers: ${said.join()}`).toEqual([]);
      }
    }
  }, 60_000);

  it("during a check that waits for a battery, with contact lost", async () => {
    const b = new Browser();
    await b.state();
    await b.do({ type: "report", text: "station theek nahi hai" });
    await b.do({ type: "say_fixed" });
    await b.watch(MINUTE);
    await b.do({ type: "inject_fault", causeId: "C10" });
    expect(waitingFor(await leaveAlone(b, 16))).toEqual([{ id: "case-1 TECHNICIAN", for: "technician" }]);
  });
});
