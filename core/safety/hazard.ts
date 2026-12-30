import { THRESHOLDS, type HazardStatus, type HazardTrigger, type SlotReading } from "../types";
import type { ReportLevel } from "./report";

/**
 * - "hazard": at least one temperature is at or above its limit.
 * - "normal": both temperatures are known and below their limits.
 * - "unknown": no hazard seen, but a temperature is missing. Not a clearance.
 */
export type ReadingHazardLevel = "hazard" | "normal" | "unknown";

export interface ReadingHazard {
  readonly level: ReadingHazardLevel;
  readonly triggers: readonly HazardTrigger[];
}

export type TemperatureReading = Pick<SlotReading, "batteryTemp" | "chargerTemp">;

const atOrAbove = (value: number | null, limit: number): boolean => value !== null && value >= limit;
const isKnown = (value: number | null): boolean => value !== null && !Number.isNaN(value);

export function hazardFromReading(reading: TemperatureReading): ReadingHazard {
  const triggers: HazardTrigger[] = [];
  if (atOrAbove(reading.batteryTemp, THRESHOLDS.batteryHazardTempC)) {
    triggers.push("battery_temperature");
  }
  if (atOrAbove(reading.chargerTemp, THRESHOLDS.chargerCriticalTempC)) {
    triggers.push("charger_temperature");
  }
  if (triggers.length > 0) {
    return { level: "hazard", triggers };
  }
  const known = isKnown(reading.batteryTemp) && isKnown(reading.chargerTemp);
  return { level: known ? "normal" : "unknown", triggers };
}

export type HazardAnswer = "yes" | "no" | "not_sure";

export type HazardInput =
  | { readonly type: "report"; readonly level: ReportLevel }
  | { readonly type: "reading"; readonly level: ReadingHazardLevel }
  | {
      readonly type: "answer";
      readonly answer: HazardAnswer;
      /** What the tapped item covers, for the event log. Never changes the outcome. */
      readonly triggers?: readonly HazardTrigger[];
    }
  /** No reply to the hazard question in time. */
  | { readonly type: "timeout" }
  | { readonly type: "technician_sign_off" };

/**
 * The only rules for moving between hazard states.
 *
 * `active` leaves only by technician sign-off. `asking` leaves safely only by
 * "no". A hazard reading, a clear report or a "yes" activates from any state.
 */
export function hazardTransition(status: HazardStatus, input: HazardInput): HazardStatus {
  if (status === "active") {
    return input.type === "technician_sign_off" ? "signed_off" : "active";
  }
  switch (input.type) {
    case "reading":
      return input.level === "hazard" ? "active" : status;
    case "report":
      if (input.level === "clear") {
        return "active";
      }
      return input.level === "ambiguous" ? "asking" : status;
    case "answer":
      if (input.answer === "yes") {
        return "active";
      }
      if (status !== "asking") {
        return status;
      }
      return input.answer === "no" ? "none" : "active";
    case "timeout":
      // A late timer, after the question was answered, changes nothing.
      return status === "asking" ? "active" : status;
    case "technician_sign_off":
      return status;
  }
}
