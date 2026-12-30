import { describe, expect, it } from "vitest";
import type { SlotReading, StationReading } from "../../core/types";
import { evaluateGate } from "../../core/verify";
import { withText } from "../../lib/engine/handling";
import { conditionStates, failureReason, type ConditionCode } from "../../lib/engine/reasons";
import { healthy, times } from "../core/verify/helpers";

const END = 180_000;
const run = (slot: (at: number) => Partial<SlotReading>, station: Partial<StationReading> = {}, from = 0) =>
  evaluateGate({
    history: times(from, END).map((at) => healthy(at, { 3: slot(at) }, station)),
    slots: [3], verifyingSince: 0, now: END,
  });

/** The codes hang on the gate's own wording, so each is checked against the real gate. */
describe("each reason of the gate has its own code, with slot, value and unit", () => {
  const cases: [ConditionCode, ReturnType<typeof run>, Record<string, unknown>][] = [
    ["no_current", run(() => ({ current: 0 })), { slot: 3, measured: 0, unit: "A" }],
    ["low_current", run(() => ({ current: 0.3 })), { slot: 3, measured: 0.3, unit: "A" }],
    ["current_unknown", run(() => ({ current: null })), { slot: 3, measured: null }],
    ["no_supply", run(() => ({}), { supplyPresent: false, supplyVoltage: 0 }), { slot: null, measured: 0, unit: "V" }],
    ["supply_out_of_range", run(() => ({}), { supplyVoltage: 180 }), { slot: null, measured: 180, unit: "V" }],
    ["supply_unknown", run(() => ({}), { supplyVoltage: null }), { slot: null, measured: null }],
    ["battery_full", run(() => ({ soc: 100 })), { slot: 3, measured: 100, unit: "%" }],
    ["charge_not_rising", run(() => ({ soc: 40 })), { slot: 3, measured: 0, unit: "%" }],
    ["charge_fell", run((at) => ({ soc: at < 90_000 ? 40 : 39 })), { slot: 3, measured: -1, unit: "%" }],
    ["charge_unknown", run(() => ({ soc: null })), { slot: 3, measured: null }],
    ["charger_hot", run(() => ({ chargerTemp: 60 })), { slot: 3, measured: 60, unit: "°C" }],
    ["battery_hot", run(() => ({ batteryTemp: 50 })), { slot: 3, measured: 50, unit: "°C" }],
    ["temperature_unknown", run(() => ({ batteryTemp: null })), { slot: 3, measured: null }],
    ["error_code", run(() => ({ errorCode: "E20" })), { slot: 3, measured: "E20" }],
    ["slot_fault", run(() => ({ status: "fault" })), { slot: 3, measured: "fault" }],
    ["error_unknown", run(() => ({ errorCode: null })), { slot: 3, measured: null }],
    ["still_watching", run(() => ({}), {}, 60_000), { slot: null, measured: 120, unit: "s" }],
    ["good_so_far", run(() => ({}), {}, 60_000), { slot: 3 }],
    ["readings_incomplete", run((at) => (at === 90_000 ? { lastSeen: null } : {})), { slot: null }],
    ["waiting_for_readings",
      evaluateGate({ history: times(0, END - 20_000).map((at) => healthy(at)), slots: [3], verifyingSince: 0, now: END }),
      { slot: null }],
    ["still_offline", evaluateGate({ history: [], slots: [3], verifyingSince: 0, now: END, offlineIsTheFault: true }), { slot: null }],
    ["no_readings_yet", evaluateGate({ history: [], slots: [3], verifyingSince: 0, now: END }), { slot: null }],
    ["over_hazard_limit",
      evaluateGate({ history: times(0, END).map((at) => healthy(at, { 6: { batteryTemp: 70 } })), slots: [3], verifyingSince: 0, now: END }),
      { slot: 6, measured: 70, unit: "°C" }],
  ];
  it.each(cases)("%s", (code, report, values) => {
    const reason = report.failures.map(failureReason).find((each) => each.code === code);
    expect(reason, JSON.stringify(report.failures.map(failureReason))).toMatchObject(values);
    expect(reason?.message).not.toMatch(/Put in|Take (the|battery)/);
    const { conditionId } = reason ?? {};
    if (conditionId && code !== "good_so_far") expect(conditionStates(report.conditions)[conditionId]).toMatchObject({ code, slot: values.slot });
  });

  it("ok", () => {
    for (const state of Object.values(conditionStates(run(() => ({})).conditions))) expect(state.code).toBe("ok");
  });
});

it("an empty battery id counts as unknown in the texts", () => {
  const action = { slot: 6, action: "remove_retired_battery", message: "" } as const;
  expect(withText({ ...action, batteryId: "b-1" }).text.en).toBe("Please take battery b-1 out of slot 6. It is out of service.");
  const unknown = withText({ ...action, batteryId: "" });
  expect(unknown).toMatchObject({ batteryId: null, text: { en: "A battery that is out of service is still in a slot. Please take it out." } });
});
