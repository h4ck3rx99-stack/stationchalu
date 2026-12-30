/**
 * Stable codes with values, so that screens can word a reason in any language.
 * `core/` gives conditions, values and an English message; where only the
 * message tells two reasons apart, it is read here and nowhere else.
 */
import {
  GATE_CONDITION_IDS,
  type GateConditionId,
  type GateConditionResult,
  type GateMeasurement,
  type GateResult,
  type SlotNumber,
} from "../../core/types";
import type { GateFailure } from "../../core/verify";
import type { ShownAction } from "./handling";

export const CONDITION_CODES = [
  "ok",
  /** Nothing wrong yet, but the 3 minutes are not over. */
  "good_so_far",
  "no_readings_yet",
  "still_watching",
  /** Some came, but the newest are missing. */
  "waiting_for_readings",
  /** The fault is that the station is offline, and it still is. */
  "still_offline",
  "readings_incomplete",
  "no_supply",
  "supply_out_of_range",
  "supply_unknown",
  "no_current",
  "low_current",
  "current_unknown",
  "battery_full",
  "charge_fell",
  "charge_not_rising",
  "charge_unknown",
  "charger_hot",
  "battery_hot",
  "over_hazard_limit",
  "temperature_unknown",
  "error_code",
  "slot_fault",
  "error_unknown",
] as const;
export type ConditionCode = (typeof CONDITION_CODES)[number];

/** Why something was refused or has not passed. `message` is English and safe to show as it is. */
export interface Reason {
  /** A condition code, an action, or the code of a refusal such as `too_hot`. */
  readonly code: string;
  readonly conditionId: GateConditionId | null;
  readonly slot: SlotNumber | null;
  readonly measured: GateMeasurement;
  readonly unit: string | null;
  readonly message: string;
}

export interface ConditionState extends GateConditionResult {
  readonly code: ConditionCode;
  /** The slot behind this result, or null if it concerns the station or all slots. */
  readonly slot: SlotNumber | null;
}

/**
 * Sentences that ask for a battery to be handled. Those belong in the actions
 * only, where they are checked for safety first.
 */
export function factsOnly(text: string): string {
  return text.replace(/\s*\b(?:Put in|Take (?:the|battery))\b[^.]*\./g, "").trim();
}

export function conditionCode({ id, status, measured, detail }: GateConditionResult): ConditionCode {
  const text = detail ?? "";
  if (status === "pass") return "ok";
  if (status === "unknown" && id !== "readings_fresh") {
    if (/\bso far\.$/.test(text)) return "good_so_far";
    if (text === "No readings yet.") return "no_readings_yet";
    return ({
      supply_voltage_in_range: "supply_unknown",
      charging_current_above_threshold: "current_unknown",
      soc_rising: "charge_unknown",
      temperatures_normal: "temperature_unknown",
      no_active_error_code: "error_unknown",
    } as const)[id];
  }
  switch (id) {
    case "readings_fresh":
      if (text.includes("still offline")) return "still_offline";
      if (text.includes("none have come") || text === "No readings yet.") return "no_readings_yet";
      if (text.startsWith("Waiting for readings")) return "waiting_for_readings";
      return text.includes("watched so far") ? "still_watching" : "readings_incomplete";
    case "supply_voltage_in_range":
      return text.includes("has no supply") ? "no_supply" : "supply_out_of_range";
    case "charging_current_above_threshold":
      return text.includes("no current") ? "no_current" : "low_current";
    case "soc_rising":
      if (text.includes("battery is full")) return "battery_full";
      return text.includes("charge fell") ? "charge_fell" : "charge_not_rising";
    case "temperatures_normal":
      if (text.includes("hazard limit")) return "over_hazard_limit";
      return text.includes("charger is at") ? "charger_hot" : "battery_hot";
    case "no_active_error_code":
      return measured === "fault" || measured === "offline" ? "slot_fault" : "error_code";
  }
}

function slotIn(text: string | null): SlotNumber | null {
  const found = /^Slot ([1-8])\b/.exec(text ?? "")?.[1];
  return found === undefined ? null : (Number(found) as SlotNumber);
}

export function conditionStates(
  conditions: Readonly<Record<GateConditionId, GateConditionResult>>,
): Record<GateConditionId, ConditionState> {
  const state = (id: GateConditionId): ConditionState => {
    const condition = conditions[id];
    const detail = condition.detail === null ? null : factsOnly(condition.detail);
    return { ...condition, detail, code: conditionCode(condition), slot: slotIn(condition.detail) };
  };
  return Object.fromEntries(GATE_CONDITION_IDS.map((id) => [id, state(id)])) as Record<GateConditionId, ConditionState>;
}

export function failureReason({ conditionId, slot, status, measured, unit, message }: GateFailure): Reason {
  return {
    code: conditionCode({ id: conditionId, status, measured, unit, detail: message }),
    conditionId, slot, measured, unit,
    message: factsOnly(message),
  };
}

export function actionReason({ action, slot, message }: ShownAction): Reason {
  return { code: action, conditionId: null, slot, measured: null, unit: null, message };
}

/** What a partner can see comes first. The same order as the gate's own failures. */
const TELLING_ORDER: readonly GateConditionId[] = [
  "charging_current_above_threshold",
  "supply_voltage_in_range",
  "no_active_error_code",
  "temperatures_normal",
  "soc_rising",
  "readings_fresh",
];

/** The gate ran out of time without enough readings to tell whether the fix worked. */
export function cannotVerify(message: string): Reason {
  return { code: "cannot_verify", conditionId: "readings_fresh", slot: null, measured: null, unit: null, message };
}

/** The most telling failure of a gate result from the log. */
export function resultReason({ conditions }: GateResult): Reason | null {
  const all = TELLING_ORDER.map((id) => conditions[id]);
  const worst = all.find((each) => each.status === "fail") ?? all.find((each) => each.status === "unknown");
  if (worst === undefined) return null;
  const { id, status, measured, unit, detail } = worst;
  return failureReason({ conditionId: id, slot: slotIn(detail), status: status === "fail" ? "fail" : "unknown", measured, unit, message: detail ?? "" });
}
