import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Db } from "../../lib/db";
import { isUrgent, openCases } from "../../lib/client/ops";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { MINUTE, SECOND, later, powerCut, startServer, stopServer, theCase } from "./helpers";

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
