import { describe, expect, it } from "vitest";
import { hazardFromReading, hazardTransition, type HazardInput } from "../../../core/safety/hazard";
import { HAZARD_STATUSES, THRESHOLDS, type HazardStatus } from "../../../core/types";

const { batteryHazardTempC, chargerCriticalTempC, chargerOverheatTempC } = THRESHOLDS;

describe("hazardFromReading", () => {
  it.each([
    [batteryHazardTempC, 30, "hazard", ["battery_temperature"]],
    [batteryHazardTempC - 0.1, 30, "normal", []],
    [30, chargerCriticalTempC, "hazard", ["charger_temperature"]],
    [30, chargerCriticalTempC - 0.1, "normal", []],
    [30, chargerCriticalTempC + 0.1, "hazard", ["charger_temperature"]],
    [30, chargerOverheatTempC, "normal", []],
    [90, 90, "hazard", ["battery_temperature", "charger_temperature"]],
    [null, 30, "unknown", []],
    [30, null, "unknown", []],
    [null, null, "unknown", []],
    [Number.NaN, 30, "unknown", []],
    [null, 90, "hazard", ["charger_temperature"]],
    [90, null, "hazard", ["battery_temperature"]],
  ] as const)("battery %s, charger %s -> %s", (batteryTemp, chargerTemp, level, triggers) => {
    expect(hazardFromReading({ batteryTemp, chargerTemp })).toEqual({ level, triggers });
  });
});

describe("hazardTransition", () => {
  // Expected next status from none, asking, active, signed_off, in that order.
  const table: readonly (readonly [HazardInput, readonly HazardStatus[]])[] = [
    [{ type: "report", level: "clear" }, ["active", "active", "active", "active"]],
    [{ type: "report", level: "ambiguous" }, ["asking", "asking", "active", "asking"]],
    [{ type: "report", level: "none" }, ["none", "asking", "active", "signed_off"]],
    [{ type: "reading", level: "hazard" }, ["active", "active", "active", "active"]],
    [{ type: "reading", level: "normal" }, ["none", "asking", "active", "signed_off"]],
    [{ type: "reading", level: "unknown" }, ["none", "asking", "active", "signed_off"]],
    [{ type: "answer", answer: "yes" }, ["active", "active", "active", "active"]],
    [{ type: "answer", answer: "no" }, ["none", "none", "active", "signed_off"]],
    [{ type: "answer", answer: "not_sure" }, ["none", "active", "active", "signed_off"]],
    [{ type: "timeout" }, ["none", "active", "active", "signed_off"]],
    [{ type: "technician_sign_off" }, ["none", "asking", "signed_off", "signed_off"]],
  ];

  const pairs = table.flatMap(([input, results]) =>
    HAZARD_STATUSES.map((status, i) => [status, JSON.stringify(input), input, results[i]] as const),
  );
  it.each(pairs)("%s + %s", (status, _label, input, expected) => {
    expect(hazardTransition(status, input)).toBe(expected);
  });
});
