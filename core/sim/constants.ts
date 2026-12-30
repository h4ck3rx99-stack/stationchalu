import type { CauseId } from "../types";

/** All numbers here are our own simulation assumptions, not real station data. */

/** Fixed simulated read grid; noise also changes once per grid tick. */
export const SIM_READ_GRID_MS = 5_000;

/** Healthy charging SOC rise in percent per simulated minute. */
export const SOC_RISE_PER_MINUTE = 0.5;

/** A deeply discharged battery (C8) holds at most this much charge. */
export const DEEP_DISCHARGE_MAX_SOC = 4;

/** C6 loose connector: contact is lost for 10 s, then back for 10 s, from injection. */
export const CONNECTOR_CYCLE_MS = 20_000;
export const CONNECTOR_DROP_MS = 10_000;

/**
 * Codes describe the symptom a charger can sense, not the cause, so diagnosis
 * is not handed the answer: C1/C2 share a code, and so do C4/C7. C10 has none
 * because the station itself is fine.
 */
export const SIM_ERROR_CODES = {
  C0: "E90",
  C1: "E10",
  C2: "E10",
  C3: "E11",
  C4: "E20",
  C5: "E30",
  C6: "E22",
  C7: "E20",
  C8: "E21",
  C9: "E31",
} as const satisfies Readonly<Record<Exclude<CauseId, "C10">, string>>;

/** Which code shows when several faults hit one slot: safety first, then supply. */
export const ERROR_PRIORITY = ["C9", "C5", "C1", "C2", "C3", "C4", "C6", "C8", "C7", "C0"] as const;
