import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Db } from "../../lib/db";
import { isUrgent, openCases } from "../../lib/client/ops";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { Browser, MINUTE, SECOND, later, powerCut, startServer, stopServer, theCase } from "./helpers";

/** Nobody can come. In one session the cases of a power cut merge, so four jobs beside it cannot be made by commands. */
const everybodyIsAway = vi.hoisted(() => ({ now: true }));
vi.mock("../../core/dispatch/choose", async (original) => {
  const real = await original<typeof import("../../core/dispatch/choose")>();
  return {
    ...real,
    choose: (input: Parameters<typeof real.choose>[0]) =>
      real.choose(everybodyIsAway.now ? { ...input, technicians: input.technicians.map((each) => ({ ...each, available: false })) } : input),
  };
});

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));
beforeEach(() => {
  everybodyIsAway.now = true;
});

it("two unanswered messages about the power make a case urgent while nobody is free, until somebody is sent", async () => {
  const b = await powerCut(60);
  await b.watch(MINUTE, (state) => theCase(state).power?.question != null);
  expect((await b.state()).cases.filter(isUrgent)).toEqual([]);
  later(POWER_ANSWER_REAL_MS + SECOND);
  await b.state();
  later(POWER_ANSWER_REAL_MS + SECOND);
  let state = await b.state();
  expect(state.jobCards).toEqual([]);
  const urgent = openCases(state)[0];
  expect(isUrgent(urgent)).toBe(true);
  expect(urgent).toMatchObject({ state: "TECHNICIAN", noTechnicianFree: true });
  // It has waited since the second message ran out, and goes on waiting.
  expect(urgent.timeline.find((each) => each.text === "No readings, and no answer to 2 messages about the power.")?.simTime).toBe(urgent.noTechnicianSince);
  later(MINUTE);
  state = await b.state();
  expect(theCase(state)).toMatchObject({ noTechnicianFree: true, noTechnicianSince: urgent.noTechnicianSince });

  everybodyIsAway.now = false;
  later(SECOND);
  state = await b.state();
  expect(state.jobCards).toMatchObject([{ status: "en_route" }]);
  expect(state.cases.filter(isUrgent)).toEqual([]);
});

it("the same when the neighbours have power, so that the fault is at the station", async () => {
  const b = new Browser();
  await b.state();
  await b.do({ type: "report", text: "slot 3 charge nahi ho raha" });
  await b.do({ type: "inject_fault", causeId: "C2" });
  await b.do({ type: "set_speed", speed: 60 });
  const answer = async (about: string, said: string) => {
    const state = await b.watch(2 * MINUTE, (each) => theCase(each).power?.question?.about === about);
    const question = theCase(state).power?.question;
    expect(question).toMatchObject({ about });
    return b.do({ type: "answer_power_question", caseId: "case-1", questionId: question?.questionId, answer: said });
  };
  await answer("power", "no");
  // Not sure is for operations to decide, and nobody is missing yet.
  expect((await answer("neighbours", "not_sure")).cases.filter(isUrgent)).toEqual([]);
  expect((await answer("neighbours", "not_sure")).cases).toMatchObject([{ needsDecision: {}, noTechnicianFree: false }]);
  await answer("power", "no");
  let state = await answer("neighbours", "yes");
  expect(state.jobCards).toEqual([]);
  const urgent = openCases(state)[0];
  expect(isUrgent(urgent)).toBe(true);
  expect(urgent.timeline.find((each) => each.text === "The neighbours have power, but the station still has no supply.")?.simTime).toBe(urgent.noTechnicianSince);

  everybodyIsAway.now = false;
  later(SECOND);
  state = await b.state();
  expect(state.jobCards).toHaveLength(1);
  expect(state.cases.filter(isUrgent)).toEqual([]);
});
