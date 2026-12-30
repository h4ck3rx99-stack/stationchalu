import type { SlotBattery, SlotNumber } from "../types";

/** Default simulated station id used across the app and tests. */
export const DEFAULT_STATION_ID = "sim-station-1";

/** Deterministic default station: 8 occupied slots, varied SOC, one full battery and one spare. */
export interface SimInitialStation {
  readonly stationId: string;
  readonly slots: Readonly<Record<SlotNumber, SlotBattery>>;
  /** Known-good spare battery kept outside the slots for swapping checks. */
  readonly spareBattery: SlotBattery;
}

/**
 * Deterministic default station for a simulated session.
 *
 * Slot 8 holds a full battery and a spare known-good battery is available for
 * tests that need a non-full battery in a bad slot.
 */
export function initialStation(): SimInitialStation {
  return {
    stationId: DEFAULT_STATION_ID,
    slots: {
      1: { id: "sim-battery-01", soc: 18.4, inTest: false },
      2: { id: "sim-battery-02", soc: 32.7, inTest: false },
      3: { id: "sim-battery-03", soc: 46.2, inTest: false },
      4: { id: "sim-battery-04", soc: 58.9, inTest: false },
      5: { id: "sim-battery-05", soc: 71.5, inTest: false },
      6: { id: "sim-battery-06", soc: 83.3, inTest: false },
      7: { id: "sim-battery-07", soc: 92.6, inTest: false },
      8: { id: "sim-battery-08", soc: 100.0, inTest: false },
    },
    spareBattery: { id: "sim-battery-spare", soc: 47.5, inTest: false },
  };
}
