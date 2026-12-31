import { describe, expect, it } from "vitest";
import type { SlotReading, StationReading } from "../../../core/types";
import { confirmSwapAnswer, type ConfirmSwapInput } from "../../../core/diagnose/confirm";
import { ASKED, DEAD, MOVED, NOW, NO_VALUES, SPARE, rising, spareCharges, spareFails, timeline } from "./helpers";

const confirm = (history: StationReading[], changes: Partial<ConfirmSwapInput> = {}) =>
  confirmSwapAnswer({
    checkId: "put_good_battery_in_bad_slot", answer: "charges", history, slot: 3, askedAt: ASKED, now: NOW, ...changes,
  });

/** battery-3 goes to slot 1; slot 3 is left empty. */
const moved = (slot1: Partial<SlotReading>) =>
  timeline({ 3: DEAD }, () => ({
    1: { ...slot1, battery: { id: "battery-3", soc: 45, inTest: false } },
    3: { ...DEAD, voltage: 0, soc: null, battery: null },
  }));

describe("confirmSwapAnswer", () => {
  it("confirms a true answer and gives the measured values", () => {
    expect(confirm(spareCharges)).toMatchObject({
      outcome: "confirmed", measured: { slot: 3, batteryId: "spare", currentA: 12, socChange: 0.4 },
    });
    const failed = confirm(spareFails, { answer: "does_not_charge" });
    expect(failed).toMatchObject({ outcome: "confirmed", measured: { currentA: 0 } });
    expect(failed.reason).toContain("not charging");
  });

  it("finds a conflict in either direction", () => {
    expect(confirm(spareCharges, { answer: "does_not_charge" }).outcome).toBe("conflict");
    expect(confirm(spareFails).outcome).toBe("conflict");
  });

  it("follows the moved battery to whichever slot it went into", () => {
    const move = { checkId: "move_battery_to_good_slot" } as const;
    expect(confirm(moved({}), move)).toMatchObject({ outcome: "confirmed", measured: { slot: 1, batteryId: "battery-3" } });
    expect(confirm(moved(DEAD), move)).toMatchObject({ outcome: "conflict", measured: { slot: 1 } });
  });

  it("is unconfirmed, never a conflict, when the battery did not really move", () => {
    const still = timeline({ 3: DEAD }, () => ({ 3: DEAD }));
    for (const checkId of ["move_battery_to_good_slot", "put_good_battery_in_bad_slot"] as const) {
      expect(confirm(still, { checkId })).toMatchObject({ outcome: "unconfirmed", measured: null });
    }
    // Putting the suspect battery back is not a test with a good one.
    const back = timeline({ 3: { ...DEAD, battery: null } }, () => ({ 3: DEAD }));
    expect(confirm(back, { suspectBatteryId: "battery-3" }).outcome).toBe("unconfirmed");
    expect(confirm(spareFails, { askedAt: MOVED + 5_000 }).outcome).toBe("unconfirmed");
  });

  it("says so when the battery is full, whatever the answer, and never calls it a conflict", () => {
    for (const full of [{ soc: 100 }, { status: "full" }, { soc: null, battery: { ...SPARE, soc: 100 } }] as const) {
      const history = timeline({ 3: DEAD }, () => ({ 3: { current: 0, battery: SPARE, ...full } }));
      for (const answer of ["charges", "does_not_charge"]) {
        expect(confirm(history, { answer }).outcome).toBe("battery_full");
        // One look is enough, even too soon to judge the current.
        expect(confirm(history, { answer, now: MOVED + 5_000 }).outcome).toBe("battery_full");
      }
    }
  });

  it("is unconfirmed for a lost supply, or current that comes and goes", () => {
    const cut = spareFails.map((r) => (r.readAt > MOVED ? { ...r, supplyPresent: false, supplyVoltage: 0 } : r));
    expect(confirm(cut).outcome).toBe("unconfirmed");
    const flicker = timeline({ 3: DEAD }, (t) => ({ 3: { battery: SPARE, current: t % 10_000 === 0 ? 12 : 0 } }));
    expect(confirm(flicker).outcome).toBe("unconfirmed");
  });

  it("is unconfirmed when readings are stale, missing or too few", () => {
    expect(confirm([]).outcome).toBe("unconfirmed");
    expect(confirm(spareFails.filter((r) => r.readAt < MOVED)).outcome).toBe("unconfirmed");
    expect(confirm(spareFails.filter((r) => r.readAt < ASKED - 30_000 || r.readAt > ASKED)).outcome).toBe("unconfirmed");
    expect(confirm(spareFails, { now: MOVED + 15_000 }).outcome).toBe("unconfirmed");
    const offline = timeline({ 3: DEAD }, () => ({ 3: { ...NO_VALUES, battery: SPARE } }));
    expect(confirm(offline).outcome).toBe("unconfirmed");
    // The same old measurement read again and again is still one measurement.
    const frozen = spareFails.map((r) =>
      r.readAt <= MOVED + 10_000 ? r : { ...r, slots: { ...r.slots, 3: { ...r.slots[3], lastSeen: MOVED + 10_000 } } });
    expect(confirm(frozen, { now: MOVED + 35_000 }).outcome).toBe("unconfirmed");
  });

  it("uses charge level: a clear rise counts without a current reading, and must not contradict one", () => {
    const soc = (current: number | null, level: (t: number) => number) =>
      timeline({ 3: DEAD }, (t) => ({ 3: { battery: SPARE, current, soc: level(t) } }));
    expect(confirm(soc(null, rising)).outcome).toBe("confirmed");
    expect(confirm(soc(null, () => 45)).outcome).toBe("unconfirmed");
    expect(confirm(soc(0, rising)).outcome).toBe("unconfirmed");
    expect(confirm(soc(12, (t) => 45 - rising(t) + 45)).outcome).toBe("unconfirmed");
  });

  it("ignores what happens after the answer", () => {
    const later = spareCharges.map((r) => ({
      ...r, readAt: r.readAt + 90_000, slots: { ...r.slots, 3: { ...r.slots[3], lastSeen: r.readAt + 90_000 } },
    }));
    expect(confirm([...later, ...spareFails], { answer: "does_not_charge" }).outcome).toBe("confirmed");
  });

  it("has nothing to compare for not_sure", () => {
    expect(confirm(spareFails, { answer: "not_sure" })).toMatchObject({ outcome: "unconfirmed", measured: null });
  });
});
