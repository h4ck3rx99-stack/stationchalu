import { describe, expect, it } from "vitest";
import type { SlotNumber, SlotReading, StationReading } from "../../../core/types";
import { extractFeatures } from "../../../core/diagnose";
import { RECENT_WINDOW_MS, supersededChecks } from "../../../core/diagnose/features";
import { NOW, NO_VALUES, STALE_STATION, station } from "./helpers";

function values(
  reading: StationReading | null,
  affectedSlots: SlotNumber[] = [3],
  history: StationReading[] = [],
): Record<string, string> {
  return Object.fromEntries(
    extractFeatures({ reading, affectedSlots, history }).map((f) => [f.id, f.values.join("|")]),
  );
}

/** Slot 3's current over time, 10 s apart, ending now. */
function currents(list: (number | null)[], changes: Partial<StationReading> = {}): StationReading[] {
  return list.map((current, i) => {
    const at = NOW - (list.length - 1 - i) * 10_000;
    return station({ 3: { current } }, { readAt: at, lastSeen: at, ...changes }, { lastSeen: at });
  });
}

describe("extractFeatures", () => {
  it("reads a dead slot in a healthy station", () => {
    expect(values(station({ 3: { current: 0, status: "fault", errorCode: "E1" } }))).toEqual({
      link: "ok", supply: "in_range", spread: "one", current: "none", batteryVoltage: "normal",
      chargerTemp: "normal", batteryTemp: "normal", error: "present",
    });
  });

  it("gives nothing without a reading, and only the link when all is stale", () => {
    expect(values(null)).toEqual({});
    expect(values(STALE_STATION)).toEqual({ link: "down" });
  });

  it("ignores values that are present but older than the stale limit", () => {
    const old = NOW - 30_001;
    const reading = station({ 3: { current: 0, voltage: 0 } }, { lastSeen: old, supplyPresent: false, supplyVoltage: 0 }, { lastSeen: old });
    expect(values(reading)).toEqual({ link: "down" });
    const edge = station({}, { lastSeen: NOW - 30_000 }, { lastSeen: NOW - 30_000 });
    expect(values(edge)).toHaveProperty("link", "ok");
  });

  it("calls the link down when every value is missing, even if it was just seen", () => {
    const nothing = { supplyVoltage: null, supplyPresent: null, networkUp: null };
    const reading = station({}, nothing, NO_VALUES);
    expect(values(reading)).toEqual({ link: "down" });
    expect(values(reading, [1, 2, 3, 4])).toEqual({ link: "down" });
    // The router check must stay worth asking.
    const seen = extractFeatures({ reading, affectedSlots: [3] }).map((f) => f.observation);
    expect(supersededChecks(seen).has("check_router_light")).toBe(false);
    // Any one fresh value means readings are arriving; an old one does not.
    expect(values(station({ 5: { current: 12 } }, nothing, NO_VALUES))).toHaveProperty("link", "ok");
    const old = station({ 5: { current: 12, lastSeen: NOW - 30_001 } }, nothing, NO_VALUES);
    expect(values(old)).toEqual({ link: "down" });
  });

  it("treats null and non-finite numbers as unknown, never as zero", () => {
    const bad = station({ 3: { ...NO_VALUES } }, { supplyVoltage: null, supplyPresent: null });
    expect(values(bad)).toEqual({ link: "ok", spread: "one" });
    const nan = values(station({ 3: { current: NaN, voltage: Infinity, chargerTemp: NaN } }));
    expect(nan).not.toHaveProperty("current");
    expect(nan).not.toHaveProperty("batteryVoltage");
    expect(nan).not.toHaveProperty("chargerTemp");
  });

  it.each([
    [206.9, "out_of_range"], [207, "in_range"], [253, "in_range"], [253.1, "out_of_range"], [0, "absent"],
  ])("reads supply at %s V as %s", (supplyVoltage, expected) => {
    expect(values(station({}, { supplyVoltage }))).toHaveProperty("supply", expected);
  });

  it("keeps both options open when supply is present but its voltage is unknown", () => {
    expect(values(station({}, { supplyVoltage: null }))).toHaveProperty("supply", "out_of_range|in_range");
  });

  it("notices supply that was out of range earlier in the window", () => {
    const past = station({}, { readAt: NOW - 20_000, lastSeen: NOW - 20_000, supplyVoltage: 180 });
    expect(values(station(), [3], [past])).toHaveProperty("supply", "out_of_range");
  });

  it("forgets a supply dip and current changes older than the recent window", () => {
    const dip = (age: number) =>
      station({}, { readAt: NOW - age, lastSeen: NOW - age, supplyVoltage: 180 }, { lastSeen: NOW - age });
    expect(values(station(), [3], [dip(RECENT_WINDOW_MS)])).toHaveProperty("supply", "out_of_range");
    expect(values(station(), [3], [dip(RECENT_WINDOW_MS + 1)])).toHaveProperty("supply", "in_range");

    const flapping = currents([12, 0, 12, 0]);
    const later = NOW + RECENT_WINDOW_MS;
    const now = station({ 3: { current: 0 } }, { readAt: later, lastSeen: later }, { lastSeen: later });
    expect(values(now, [3], flapping)).toHaveProperty("current", "none");
  });

  it("does not count the effects of a lost supply as separate facts", () => {
    const dead = station({}, { supplyPresent: false, supplyVoltage: 0 }, { current: 0, voltage: 0, errorCode: "E9" });
    expect(Object.keys(values(dead)).sort()).toEqual(["batteryTemp", "chargerTemp", "link", "supply"]);
  });

  it("counts affected slots, and needs a working slot before saying one or few", () => {
    const off: Partial<SlotReading> = { current: 0 };
    expect(values(station({ 3: off, 5: off }))).toHaveProperty("spread", "few");
    expect(values(station({}, {}, off))).toHaveProperty("spread", "many");
    expect(values(station({ 3: { ...off, lastSeen: NOW } }, {}, { lastSeen: null }))).not.toHaveProperty("spread");
  });

  it("finds the affected slot itself when none was reported", () => {
    const found = values(station({ 6: { current: 0 } }), []);
    expect(found).toMatchObject({ spread: "one", current: "none" });
  });

  it("does not call a full battery or an empty slot a fault", () => {
    const full = station({ 3: { current: 0, soc: 100, status: "full" }, 5: { ...NO_VALUES, current: 0, status: "idle" } });
    expect(values(full, [])).not.toHaveProperty("spread");
    expect(values(full, [3])).not.toHaveProperty("current");
  });

  it.each([
    [0, "none"], [0.09, "none"], [0.1, "trickle"], [0.99, "trickle"], [1, "normal"],
  ])("reads %s A as %s", (current, expected) => {
    expect(values(station({ 3: { current } }))).toHaveProperty("current", expected);
  });

  it("needs current to drop and return before calling it intermittent", () => {
    const flapping = currents([12, 0, 12, 0]);
    expect(values(flapping[3], [3], flapping)).toHaveProperty("current", "intermittent");
    expect(values(flapping[3], [3], [...flapping].reverse())).toHaveProperty("current", "intermittent");
    const failed = currents([12, 12, 0, 0]);
    expect(values(failed[3], [3], failed)).toHaveProperty("current", "none");
    const gaps = currents([12, null, 12, 12]);
    expect(values(gaps[3], [3], gaps)).toHaveProperty("current", "normal");
  });

  it("does not blame the connector for current lost in a supply dip", () => {
    const dip = currents([12, 0, 12, 12]);
    const cut = dip.map((r, i) => (i === 1 ? { ...r, supplyPresent: false, supplyVoltage: 0 } : r));
    expect(values(cut[3], [3], cut)).toHaveProperty("current", "normal");
  });
});
