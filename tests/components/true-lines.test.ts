import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CASE_STATES, JOB_CARD_STATUSES, UNSERVED_REASONS, type JobCard } from "../../core/types";
import type { Db } from "../../lib/db";
import type { AppState, CaseStateView, DriverState, ShownAction } from "../../lib/engine";
import { jobLine, stepsFor } from "../../lib/client/ops";
import { driverWords } from "../../lib/i18n/drivers";
import { JOB } from "../../lib/i18n/jobs";
import type { Words } from "../../lib/i18n/reasons";
import { Browser, MINUTE, later, startServer, stopServer, theCase } from "../api/helpers";

let db: Db;
let sample: AppState;
let card: JobCard;
/** A real state with a called technician and rerouted drivers. The table below changes one thing at a time. */
beforeAll(async () => {
  db = await startServer();
  const b = new Browser();
  await b.state();
  later(MINUTE);
  await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  sample = await b.do({ type: "request_technician" });
  card = sample.jobCards[0];
});
afterAll(() => stopServer(db));

function bothLanguages({ hi, en }: Words): void {
  expect(hi).toMatch(/[\u0900-\u097F]/);
  expect(en).not.toMatch(/[\u0900-\u097F]/);
  expect(`${hi} ${en}`).not.toMatch(/undefined|null|NaN/);
}
const name = (id: string): string => sample.stations.find((station) => station.id === id)?.name ?? "?";
const said = (driver: DriverState): string => {
  const { title, why } = driverWords(driver, name);
  bothLanguages(title);
  bothLanguages(why);
  return `${title.en}. ${why.en}`;
};

describe("a driver's line says only what the state shows", () => {
  const rerouted = (): DriverState => sample.drivers[0];
  const unserved = (reason: (typeof UNSERVED_REASONS)[number], detail: string): DriverState => ({
    ...rerouted(), status: "unserved", reservation: null,
    plan: { status: "unserved", driverId: "sim-driver-a", reason, detail, escalatedToOperations: true },
  });
  const every = (): [string, DriverState][] => [
    ["on the way", { ...rerouted(), status: "on_the_way", plan: null, reservation: null }],
    ["rerouted", rerouted()],
    ["expired", { ...rerouted(), status: "expired" }],
    ...UNSERVED_REASONS.map((reason): [string, DriverState] => [reason, unserved(reason, "Usable range of 4.8 km.")]),
    ["given up", unserved("station_blocked", "Driver A's reservation ran out 2 times while this station was down. Please call the driver.")],
  ];

  it("whatever the case is doing: no line claims that somebody is busy with the driver", () => {
    for (const [, driver] of every()) expect(said(driver)).not.toMatch(/looking|searching|planning|being|will be|calling/i);
    // The words depend on the driver alone, so they are as true in one case state as in another.
    expect(driverWords.length).toBe(2);
  });

  it("each state has its own facts, and none of another", () => {
    const facts: Record<string, RegExp> = {
      sent: /sent to Station \d\. \d\.\d km by road/, home: /coming to Station 1/, ranOut: /ran out/, noPlace: /No new place yet/, call: /Operations must call/,
    };
    const expected: Record<string, string[]> = {
      "on the way": ["home"], rerouted: ["sent"], expired: ["ranOut", "noPlace"], "given up": ["ranOut", "call"],
      ...Object.fromEntries(UNSERVED_REASONS.map((reason) => [reason, ["call"]])),
    };
    for (const [label, driver] of every()) {
      const line = said(driver);
      expect(Object.keys(facts).filter((fact) => facts[fact].test(line)).sort(), `${label}: ${line}`).toEqual([...expected[label]].sort());
    }
  });

  it("names the time a reservation ran out, and gives each reason its own words", () => {
    expect(said({ ...rerouted(), status: "expired" })).toMatch(/^reservation ran out at \d:\d\d:\d\d\. No new place yet\.$/);
    expect(new Set(UNSERVED_REASONS.map((reason) => said(unserved(reason, "")))).size).toBe(UNSERVED_REASONS.length);
    expect(said(every()[every().length - 1][1])).toBe("2 reservations ran out. Operations must call this driver.");
  });

  it("the engine's own giving up is recognised, and never told as a closed station", async () => {
    const b = new Browser();
    await b.state();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    const seen = new Set<string>();
    let state = await b.state();
    for (let i = 0; i < 60 && state.drivers.some((each) => each.status !== "unserved"); i += 1) {
      later(MINUTE);
      state = await b.state();
      for (const each of state.drivers) seen.add(each.status);
    }
    expect([...seen]).toContain("rerouted");
    for (const each of state.drivers) expect(said(each)).toBe("2 reservations ran out. Operations must call this driver.");
  });
});

describe("the line on a job card is true for every job status, case state and open step", () => {
  const step: ShownAction = { slot: 8, action: "replace_full_battery", batteryId: null, message: "", text: { hi: "बदलिए", en: "Swap it" } };
  const closing = { seq: 99, simTime: 5, type: "closing", actor: "gate", text: "" };
  const table = JOB_CARD_STATUSES.flatMap((status) => CASE_STATES.flatMap((state) => [false, true].flatMap((open) => [false, true].map((before) => ({ status, state, open, before })))));

  it.each(table)("$status, $state, step open: $open, closed before: $before", ({ status, state, open, before }) => {
    const view: CaseStateView = {
      ...theCase(sample), state,
      timeline: before ? [...theCase(sample).timeline, closing] : theCase(sample).timeline,
      checklist: state !== "VERIFYING" ? null : {
        outcome: open ? "needs_action" : "waiting", conditions: null, heldSimMs: 0, requiredSimMs: 180_000, failures: [], refusal: null,
        actions: open ? [step] : [], technicianActions: open ? [step] : [],
      },
    };
    const mine = { ...card, status };
    const line = jobLine(mine, view);
    bothLanguages(JOB[line]);
    const text = JOB[line].en;
    const checking = state === "VERIFYING";
    const steps = stepsFor(mine, view);

    // Never "nothing to do" beside something to do, and never the other way round.
    if (checking && open) expect(text).not.toMatch(/nothing/i);
    expect(/step above/.test(text)).toBe(steps.length > 0);
    // "Being checked" only while the gate really checks.
    if (/are being checked/.test(text)) expect(checking).toBe(true);
    // Only a closed case, or one whose card alone is left, is finished.
    if (/finished/.test(text)) expect(state).toBe("CLOSED");
    if (/did not prove/.test(text)) expect(state !== "CLOSED" && !checking && !before).toBe(true);
    if (/opened again/.test(text)) expect(state !== "CLOSED" && before).toBe(true);
    // Somebody on the way can always say that they have arrived, somebody there can never.
    expect(/reach the station|at the station\.$/.test(text) && !/step/.test(text)).toBe(status === "assigned" || status === "en_route");
    if (/before you arrived/.test(text)) expect(status).toBe("cancelled");
  });
});
