import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAUSE_IDS, CHECK_IDS, PART_IDS } from "../../core/types";
import { CHECKS } from "../../core/safety";
import { roadDistanceKm, ROAD_DISTANCE_FACTOR } from "../../core/geo";
import type { Db } from "../../lib/db";
import { checkLines, downtime, isDanger, isUrgent, jobsToShow, mapFrame, mapKm, openCases } from "../../lib/client/ops";
import { ANSWERS, CHECKS_DONE, JOB, OUTCOMES, PARTS, causeWords } from "../../lib/i18n/jobs";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "../api/helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

describe("words", () => {
  const all = [
    ...CAUSE_IDS.map((id) => [id, causeWords(id)] as const), ...PART_IDS.map((id) => [id, PARTS[id]] as const),
    ...CHECK_IDS.map((id) => [id, CHECKS_DONE[id]] as const),
    ...Object.entries(ANSWERS), ...Object.entries(OUTCOMES), ...Object.entries(JOB),
  ];
  it.each(all)("%s has Hindi and English", (_id, words) => {
    expect(words.hi).toMatch(/[\u0900-\u097F]/);
    expect(words.en).not.toMatch(/[\u0900-\u097F]/);
  });
  it("knows every answer of every check", () => {
    for (const { answers } of Object.values(CHECKS)) for (const { id } of answers) expect(ANSWERS).toHaveProperty(id);
  });
});

describe("downtime in simulated time", () => {
  const at = (type: string, simTime: number) => ({ type, simTime, seq: simTime, actor: type === "case_reported" ? "partner" : "gate", text: "" });
  it("runs while the case is open and stops when it closes", () => {
    const timeline = [at("case_reported", 100)];
    expect(downtime({ openedAt: 100, timeline }, 700)).toBe(600);
    expect(downtime({ openedAt: 100, timeline: [...timeline, at("case_closed", 400)] }, 9_000)).toBe(300);
  });
  it("goes on after a check that did not pass", () => {
    expect(downtime({ openedAt: 0, timeline: [at("case_reported", 0), at("gate_result", 200)] }, 500)).toBe(500);
  });
  it("stops at a real closing, as the server logs it", async () => {
    const b = new Browser();
    await b.state();
    later(MINUTE);
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "say_fixed" });
    const state = await b.watch(5 * MINUTE, (each) => theCase(each).state === "CLOSED");
    const view = theCase(state);
    expect(downtime(view, state.clock.simTime + 60 * MINUTE)).toBe((view.closedAt ?? 0) - view.openedAt);
  });
  it("leaves out the time between closing and opening again, and counts a second report once", () => {
    const timeline = [at("case_reported", 0), at("case_reported", 50), at("case_closed", 200), at("case_reported", 1_000)];
    expect(downtime({ openedAt: 0, timeline }, 1_300)).toBe(500);
  });
});

it("puts a danger above older cases, for operations and for technicians", async () => {
  const b = new Browser();
  await b.state();
  await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  await b.do({ type: "request_technician" });
  later(MINUTE);
  const state = await b.do({ type: "report", text: "slot 6 se dhuan nikal raha hai", slot: 6 });
  expect(state.cases.filter((view) => view.state !== "CLOSED")).toHaveLength(2);
  const [first, second] = openCases(state);
  expect(isDanger(first)).toBe(true);
  expect(isDanger(second)).toBe(false);
  expect(second.openedAt).toBeLessThan(first.openedAt);
  expect(jobsToShow(state)[0].caseId).toBe(first.id);
});

it("shows on the job card what was answered, and whether the readings agreed", async () => {
  const b = new Browser();
  await b.state();
  later(MINUTE);
  let state = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  later(15 * SECOND);
  await b.do({ type: "place_battery", slot: 3 });
  later(45 * SECOND);
  state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "does_not_charge" });
  if (theCase(state).currentCheck !== null) state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "does_not_charge" });
  const [card] = jobsToShow(state);
  expect(checkLines(card)).toMatchObject([
    { checkId: "put_good_battery_in_bad_slot", slot: 3, answer: "does_not_charge", outcome: "confirmed" },
    { checkId: "reseat_connector", outcome: null },
  ]);
});

it("draws what is near to scale with north up, and puts a far station at the edge", async () => {
  const state = await new Browser().state();
  const points = [...state.stations.map((each) => each.location), ...state.drivers.map((each) => each.driver.location)];
  const frame = mapFrame(points, 520, 560, 60);
  for (const point of points) {
    const { x, y } = frame.at(point);
    expect(x).toBeGreaterThanOrEqual(59);
    expect(x).toBeLessThanOrEqual(461);
    expect(y).toBeGreaterThanOrEqual(59);
    expect(y).toBeLessThanOrEqual(501);
  }
  const far = state.stations.filter((each) => frame.at(each.location).far).map((each) => each.id);
  expect(far).toEqual(["sim-station-5"]);
  const [home, ...others] = points;
  for (const other of others.filter((point) => !frame.at(point).far)) {
    const [a, c] = [frame.at(home), frame.at(other)];
    const straightKm = roadDistanceKm(home, other) / ROAD_DISTANCE_FACTOR;
    expect(Math.hypot(a.x - c.x, a.y - c.y) / frame.perKm).toBeCloseTo(straightKm, 1);
    expect(mapKm(home, other)).toBeCloseTo(straightKm, 1);
    if (other.lat > home.lat) expect(c.y).toBeLessThan(a.y);
  }
});

it("puts a case that nobody comes to above everything, counts its wait, and stops when someone is sent", async () => {
  const b = new Browser();
  await b.state();
  await b.do({ type: "report", text: "smoke", slot: 1 });
  let state = await b.state();
  for (const slot of [2, 4, 5, 7]) {
    later(SECOND);
    state = await b.do({ type: "report", text: "not charging", slot });
    const caseId = state.cases.find((view) => view.affectedSlots.includes(slot as 2))?.id;
    state = await b.do({ type: "request_technician", caseId });
  }
  const urgent = openCases(state)[0];
  expect(state.cases.filter(isUrgent)).toEqual([urgent]);
  expect(isDanger(urgent)).toBe(false);
  expect(isDanger(openCases(state)[1])).toBe(true);
  expect(urgent.noTechnicianSince).not.toBeNull();
  for (const view of state.cases) if (!view.noTechnicianFree) expect(view.noTechnicianSince).toBeNull();

  // The wait goes on from the same moment.
  later(2 * MINUTE);
  const later1 = theCase(await b.state(), urgent.id);
  expect(later1).toMatchObject({ noTechnicianFree: true, noTechnicianSince: urgent.noTechnicianSince });

  // A danger in the middle of the wait does not start it again, and comes first among the urgent ones.
  state = await b.do({ type: "report", text: "smoke from the slot", slot: urgent.affectedSlots[0] });
  expect(theCase(state, urgent.id)).toMatchObject({ state: "HAZARD", noTechnicianSince: urgent.noTechnicianSince });

  // The first technician is free again: somebody is sent, and it is no longer urgent.
  const smoke = state.cases.find((view) => view.affectedSlots.includes(1))?.id;
  await b.do({ type: "technician_arrive", caseId: smoke });
  await b.do({ type: "sign_off", caseId: smoke });
  state = await b.state();
  expect(state.cases.filter(isUrgent)).toEqual([]);
});
