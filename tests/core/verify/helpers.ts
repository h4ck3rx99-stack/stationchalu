import { SLOT_NUMBERS, type SlotNumber, type SlotReading, type StationReading } from "../../../core/types";

export const SECOND = 1_000;

/** A healthy charging reading at one time. Charge rises 0.5% a minute, shown in 0.1% steps. */
export function healthy(
  at: number,
  slotChanges: Partial<Record<SlotNumber, Partial<SlotReading>>> = {},
  changes: Partial<StationReading> = {},
): StationReading {
  const soc = Math.round((40 + (0.5 * at) / 60_000) * 10) / 10;
  return {
    stationId: "sim-station-1", readAt: at, lastSeen: at,
    supplyVoltage: 230, supplyPresent: true, networkUp: true,
    slots: Object.fromEntries(
      SLOT_NUMBERS.map((slot) => [slot, {
        slot, voltage: 50, current: 8, soc, batteryTemp: 30, chargerTemp: 35,
        status: "charging", errorCode: "none", lastSeen: at,
        battery: { id: `battery-${slot}`, soc, inTest: false }, ...slotChanges[slot],
      } satisfies SlotReading]),
    ) as unknown as StationReading["slots"],
    ...changes,
  };
}

/** Times from `from` to `to`, always including `to`. */
export function times(from: number, to: number, step = 5 * SECOND): number[] {
  const list: number[] = [];
  for (let at = to; at >= from; at -= step) list.unshift(at);
  return list;
}
