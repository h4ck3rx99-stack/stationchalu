/** Plain English names for the ids on the station and case screens. */
import type { CaseState, CauseId, CheckId, GateConditionId, PartId } from "../../core/types";

export const CAUSE_NAMES: Readonly<Record<CauseId, string>> = {
  C0: "Something else",
  C1: "Power cut in the area",
  C2: "Station supply tripped",
  C3: "Low or unstable voltage",
  C4: "Charger failed",
  C5: "Charger overheated",
  C6: "Loose or dirty connector",
  C7: "Battery protection fault",
  C8: "Battery deeply discharged",
  C9: "Battery overheating",
  C10: "Station offline only",
};

/** These hit the whole station, so they need no slot. */
export const STATION_WIDE: readonly CauseId[] = ["C1", "C2", "C3", "C10"];

export const CASE_TITLES: Readonly<Record<CaseState, string>> = {
  REPORTED: "Fault reported",
  DIAGNOSING: "Finding the cause",
  PARTNER_FIX: "The partner is trying a safe fix",
  WAITING_POWER: "Waiting for the power to return",
  TECHNICIAN: "A technician is needed",
  VERIFYING: "Checking the live readings",
  CLOSED: "Closed by the live readings",
  HAZARD: "Danger: all checks are stopped",
  REOPENED: "The same fault is back",
};

export const CHECK_NAMES: Readonly<Record<CheckId, string>> = {
  look_slot_light: "slot light",
  check_neighbour_power: "power at the neighbours",
  read_display_code: "display code",
  move_battery_to_good_slot: "this battery in a good slot",
  put_good_battery_in_bad_slot: "good battery in this slot",
  reseat_connector: "reseat the connector",
  clear_vents: "clear the vents",
  check_router_light: "router light",
};

export const CONDITION_NAMES: Readonly<Record<GateConditionId, string>> = {
  charging_current_above_threshold: "Current is flowing",
  soc_rising: "Charge is rising",
  supply_voltage_in_range: "Supply voltage is right",
  temperatures_normal: "Temperatures are normal",
  no_active_error_code: "No error code",
  readings_fresh: "Readings are fresh",
};

/** What each condition needs, shown while nothing is being measured. */
export const CONDITION_NEEDS: Readonly<Record<GateConditionId, string>> = {
  charging_current_above_threshold: "over 0.5 A",
  soc_rising: "at least 0.2%",
  supply_voltage_in_range: "207 to 253 V",
  temperatures_normal: "up to 55 °C",
  no_active_error_code: "none",
  readings_fresh: "3 min, no gaps",
};

export const PART_NAMES: Readonly<Record<PartId, string>> = {
  charger_module: "a charger module",
  connector: "a connector",
  battery: "a battery",
  router: "a router",
  supply_unit: "a supply unit",
  none: "no part needed",
};

export const CONFIRMATION_LABELS = {
  confirmed: "Confirmed by the readings",
  unconfirmed: "Partner-reported, not confirmed",
  conflict: "Not counted",
  battery_full: "Not counted",
} as const;

const swapIds = (text: string, names: Readonly<Record<string, string>>): string =>
  Object.entries(names).reduce((result, [id, name]) => result.replaceAll(id, name), text);

/** The engine's timeline text with names in place of ids. */
export function friendly(text: string): string {
  return swapIds(text, CHECK_NAMES)
    .replace(/^(C10|C\d): (.)/, (_all, id: CauseId, first: string) => `${CAUSE_NAMES[id]}: ${first}`)
    .replace(/\bsim-tech-(\d+)\b/, "$1")
    .replace(/: ([a-z]+(?:_[a-z]+)+)\.$/, (_all, answer: string) => `: ${answer.replaceAll("_", " ")}.`);
}
