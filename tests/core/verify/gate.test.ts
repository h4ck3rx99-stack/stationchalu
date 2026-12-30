import { describe, expect, it } from "vitest";
import { GATE_CONDITION_IDS, type GateConditionId, type SlotNumber, type SlotReading, type StationReading } from "../../../core/types";
import { readStation, readHistory } from "../../../core/sim";
import { evaluateGate, slotsToVerify } from "../../../core/verify";
import { inject, log, started, STATION } from "../sim/helpers";
import { SECOND, healthy, times } from "./helpers";

const END = 180 * SECOND;
const run = (history: readonly StationReading[], extra: Partial<Parameters<typeof evaluateGate>[0]> = {}) =>
  evaluateGate({ history, slots: [3], verifyingSince: 0, now: END, ...extra });
const good = times(0, END).map((at) => healthy(at));
/** Good history with slot 3 changed in some readings. */
const withSlot = (change: (at: number) => Partial<SlotReading>) => times(0, END).map((at) => healthy(at, { 3: change(at) }));
const notPassing = (report: ReturnType<typeof run>): GateConditionId[] =>
  GATE_CONDITION_IDS.filter((id) => report.conditions[id].status !== "pass");

describe("evaluateGate", () => {
  it("passes a healthy slot after exactly 3 minutes", () => {
    const report = run(good);
    expect(report).toMatchObject({
      passed: true, outcome: "passed", failures: [], actions: [], heldSimMs: END,
      windowStartSimTime: 0, windowEndSimTime: END, slots: [3],
    });
    expect(report.readingTimes).toHaveLength(37);
  });

  it("fails at 179 s and passes at 180 s", () => {
    const short = run(times(0, 179 * SECOND, SECOND).map((at) => healthy(at)), { now: 179 * SECOND });
    expect(short).toMatchObject({ passed: false, outcome: "waiting", heldSimMs: 179 * SECOND });
    expect(short.conditions.readings_fresh.detail).toBe("179 s of 180 s watched so far.");
    expect(run(times(0, END, SECOND).map((at) => healthy(at))).passed).toBe(true);
  });

  const alone: [GateConditionId, readonly StationReading[], string | number][] = [
    ["supply_voltage_in_range", times(0, END).map((at) => healthy(at, {}, at === 90_000 ? { supplyVoltage: 206 } : {})), 206],
    ["charging_current_above_threshold", withSlot((at) => (at === 90_000 ? { current: 0.5 } : {})), 0.5],
    ["soc_rising", withSlot(() => ({ soc: 40 })), 0],
    ["temperatures_normal", withSlot((at) => (at === 90_000 ? { chargerTemp: 55.1 } : {})), 55.1],
    ["temperatures_normal", withSlot((at) => (at === 90_000 ? { batteryTemp: 45.1 } : {})), 45.1],
    ["no_active_error_code", withSlot((at) => (at === 90_000 ? { errorCode: "E20" } : {})), "E20"],
  ];
  it.each(alone)("%s fails alone, naming the slot and the value", (id, history, measured) => {
    const report = run(history);
    expect(report.passed).toBe(false);
    expect(notPassing(report)).toEqual([id]);
    expect(report.conditions[id]).toMatchObject({ status: "fail", measured });
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toMatchObject({
      conditionId: id, slot: id === "supply_voltage_in_range" ? null : 3, status: "fail", measured,
    });
    expect(report.failures[0].message).not.toBe("");
  });

  it("readings_fresh fails alone when the last reading is too old", () => {
    const report = run(good, { now: END + 15_001 });
    expect(report.passed).toBe(false);
    expect(report.conditions.readings_fresh.status).toBe("unknown");
    expect(run(good, { now: END + 15_000 }).passed).toBe(true);
  });

  const unknowns: [string, Partial<SlotReading>][] = [
    ["current", { current: null }], ["soc", { soc: null }], ["batteryTemp", { batteryTemp: null }],
    ["chargerTemp", { chargerTemp: null }], ["errorCode", { errorCode: null }], ["lastSeen", { lastSeen: null }],
    ["NaN current", { current: NaN }], ["old lastSeen", { lastSeen: 40_000 }], ["lastSeen in the future", { lastSeen: END * 2 }],
  ];
  it.each(unknowns)("one unknown value is unknown, never a pass: %s", (_name, change) => {
    const report = run(withSlot((at) => (at === 90_000 ? change : {})));
    expect(report.passed).toBe(false);
    expect(report.failures.some((failure) => failure.status === "unknown")).toBe(true);
  });

  it("does not count one old observation repeated in many readings", () => {
    const frozen = times(0, END).map((at) => {
      const seen = Math.floor(at / 25_000) * 25_000;
      return { ...healthy(seen), readAt: at };
    });
    expect(run(frozen).passed).toBe(false);
  });

  it("unknown supply or a network that is down never passes", () => {
    for (const change of [{ supplyVoltage: null }, { supplyPresent: null }, { supplyPresent: false }, { networkUp: false }, { lastSeen: null }]) {
      expect(run(good.map((r) => ({ ...r, ...change }))).passed).toBe(false);
    }
  });

  it("allows a 15 s gap but not a longer one, and needs 13 readings", () => {
    const every = (step: number) => times(0, END, step).map((at) => healthy(at));
    expect(run(every(15_000)).readingTimes).toHaveLength(13);
    expect(run(every(15_000)).passed).toBe(true);
    expect(run(every(18_000)).passed).toBe(false);
    expect(run(good.filter((r) => r.readAt < 60_000 || r.readAt > 65_000)).passed).toBe(true);
    expect(run(good.filter((r) => r.readAt < 60_000 || r.readAt > 70_000)).passed).toBe(false);
  });

  it("does not depend on the order of the history, and ignores readings after now", () => {
    expect(run([...good].reverse())).toEqual(run(good));
    expect(run([...good, healthy(END + 5_000, { 3: { current: 0 } })])).toEqual(run(good));
  });

  it("tests every slot, not just the first", () => {
    const history = times(0, END).map((at) => healthy(at, { 5: { current: 0 } }));
    expect(run(history).passed).toBe(true);
    const both = run(history, { slots: [3, 5] });
    expect(both.passed).toBe(false);
    expect(both.failures.map((f) => f.slot)).toEqual([5]);
  });

  it("passes nothing when there is no slot or no reading", () => {
    expect(run(good, { slots: [] }).passed).toBe(false);
    expect(run([])).toMatchObject({ passed: false, outcome: "waiting", heldSimMs: 0 });
  });

  it("rejects readings from two stations", () => {
    expect(run(good.map((r, i) => (i % 2 ? { ...r, stationId: "other" } : r))).passed).toBe(false);
  });
});

describe("where the 3 minutes start", () => {
  const long = times(0, 400_000).map((at) => healthy(at));
  it.each([
    ["verification began", { verifyingSince: 100_000 }],
    ["the slot was changed", { slotChangedAt: { 3: 100_000 } }],
  ])("not before %s", (_name, extra) => {
    expect(run(long, { ...extra, now: 279_999 }).passed).toBe(false);
    expect(run(long, { ...extra, now: 280_000 }).passed).toBe(true);
  });

  it("a change to a slot that is not under test does not matter", () => {
    expect(run(long, { slotChangedAt: { 5: 100_000 }, now: 180_000 }).passed).toBe(true);
  });

  it("a different battery seen in the slot starts it again, even with no event", () => {
    const swapped = long.map((r) => (r.readAt < 100_000 ? r : healthy(r.readAt, { 3: { battery: { id: "new", soc: 41, inTest: true } } })));
    expect(run(swapped, { now: 275_000 }).passed).toBe(false);
    expect(run(swapped, { now: 280_000 }).passed).toBe(true);
  });

  it("a slot that recovers can pass once it has been good for 3 minutes", () => {
    const cooling = long.map((r) => (r.readAt < 100_000 ? healthy(r.readAt, { 3: { current: 0, chargerTemp: 60 } }) : r));
    expect(run(cooling, { now: 270_000 })).toMatchObject({ passed: false, outcome: "waiting", heldSimMs: 170_000 });
    expect(run(cooling, { now: 280_000 }).passed).toBe(true);
  });
});

describe("state of charge", () => {
  it("copes with 0.1% steps, including one step back", () => {
    const wobble = withSlot((at) => ({ soc: Math.round((40 + at / 120_000 - (at % 20_000 === 0 ? 0.1 : 0)) * 10) / 10 }));
    expect(run(wobble).conditions.soc_rising.status).toBe("pass");
  });

  it("one step up is not a rise, two steps are", () => {
    expect(run(withSlot((at) => ({ soc: at < 90_000 ? 40 : 40.1 }))).conditions.soc_rising.status).toBe("fail");
    expect(run(withSlot((at) => ({ soc: at < 90_000 ? 40 : 40.2 }))).conditions.soc_rising.status).toBe("pass");
  });

  it("a real fall fails even if the charge ends higher", () => {
    const dip = run(withSlot((at) => ({ soc: at < 60_000 ? 40 : at < 90_000 ? 39.8 : 42 })));
    expect(dip.conditions.soc_rising).toMatchObject({ status: "fail", measured: -0.2 });
  });

  it.each([
    ["at 100%", () => ({ soc: 100, status: "full" as const })],
    ["marked full", () => ({ status: "full" as const })],
    ["that fills up on the way", (at: number) => ({ soc: Math.min(100, 99 + at / 120_000) })],
  ])("a full battery never passes and is asked to be replaced: %s", (_name, change) => {
    const report = run(withSlot(change));
    expect(report).toMatchObject({ passed: false, outcome: "needs_action" });
    expect(report.conditions.soc_rising.detail).toContain("Put in a battery that is not full");
    expect(report.actions[0]).toMatchObject({ slot: 3, action: "replace_full_battery" });
  });

  it("an empty slot asks for a battery", () => {
    const empty = run(withSlot(() => ({ battery: null, soc: null, current: 0, batteryTemp: null, status: "idle" })));
    expect(empty).toMatchObject({ passed: false, outcome: "needs_action" });
    expect(empty.actions[0]).toMatchObject({ slot: 3, action: "insert_battery" });
  });
});

describe("when a fix has failed", () => {
  const dead = times(0, 700_000).map((at) => healthy(at, { 3: { current: 0, errorCode: "E20" } }));
  it("shows the failing value at once, but waits 3 minutes before giving up", () => {
    const early = run(dead, { now: 10_000 });
    expect(early).toMatchObject({ passed: false, outcome: "waiting" });
    expect(early.failures.map((f) => f.message)).toContain("Slot 3: charging current is 0 A; needs more than 0.5 A.");
    expect(run(dead, { now: END }).outcome).toBe("failed");
  });

  it("an error on a slot with a full battery is still a failure", () => {
    expect(run(withSlot(() => ({ soc: 100, errorCode: "E20" }))).outcome).toBe("failed");
  });

  it("gives up after 10 minutes on a slot that looks good only now and then", () => {
    const flapping = times(0, 600_000).map((at) => healthy(at, { 3: { current: at % 20_000 < 10_000 ? 0 : 8 } }));
    expect(run(flapping, { now: 595_000 }).outcome).toBe("waiting");
    expect(run(flapping.filter((r) => r.readAt <= 595_000), { now: 600_000 }).outcome).toBe("failed");
  });
});

describe("hand-picked readings of a loose connector", () => {
  const events = log(started(), inject("C6", 2, 0));
  const c6 = (history: readonly StationReading[], now: number) =>
    evaluateGate({ history, slots: [2], verifyingSince: 0, now });

  it("rejects polls that hit only the good half (evaluator note N1)", () => {
    const polls = times(40_000, 220_000, 20_000).flatMap((t) => [t + 11_000, t + 19_000]);
    const history = polls.map((at) => readStation(events, STATION, at));
    expect(history.every((r) => (r.slots[2].current ?? 0) > 0.5 && r.slots[2].errorCode === "none")).toBe(true);
    expect(c6(history, polls[polls.length - 1]).passed).toBe(false);
  });

  it("rejects a real history with the bad readings left out", () => {
    const all = readHistory(events, STATION, 0, 400_000);
    const picked = all.filter((r) => (r.slots[2].current ?? 0) > 0.5);
    const longest = Math.max(...picked.slice(1).map((r, i) => r.readAt - picked[i].readAt));
    expect(longest).toBeLessThanOrEqual(15_000);
    expect(c6(picked, picked[picked.length - 1].readAt).passed).toBe(false);
    expect(c6(all, 400_000).passed).toBe(false);
  });
});

describe("slotsToVerify", () => {
  const ALL: SlotNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];
  it("tests the slot for a slot fault, with a known-good battery for charger faults", () => {
    expect(slotsToVerify({ causeId: "C4", affectedSlots: [3] })).toEqual({ slots: [3], useKnownGoodBattery: true, retireBadBattery: false });
  });
  it("asks for the bad battery to leave service for C7 and C8", () => {
    for (const causeId of ["C7", "C8"] as const) {
      expect(slotsToVerify({ causeId, affectedSlots: [3] })).toMatchObject({ slots: [3], retireBadBattery: true });
    }
  });
  it("tests every in-service slot for station-wide causes, or when no slot is known", () => {
    for (const causeId of ["C1", "C2", "C3", "C10"] as const) {
      expect(slotsToVerify({ causeId, affectedSlots: [3] }).slots).toEqual(ALL);
    }
    expect(slotsToVerify({ causeId: "C4", affectedSlots: [] }).slots).toEqual(ALL);
    expect(slotsToVerify({ causeId: "C1", affectedSlots: [3], inServiceSlots: [1, 2] }).slots).toEqual([1, 2, 3]);
  });
  it("adds slots that were given a battery during the case", () => {
    expect(slotsToVerify({ causeId: "C6", affectedSlots: [3], refilledSlots: [5] }).slots).toEqual([3, 5]);
  });
});
