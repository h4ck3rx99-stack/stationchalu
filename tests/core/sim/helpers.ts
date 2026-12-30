import type { CauseId, SlotNumber, StationEvent, StationReading } from "../../../core/types";
import { DEFAULT_STATION_ID } from "../../../core/sim";

export const STATION = DEFAULT_STATION_ID;
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Draft = DistributiveOmit<StationEvent, "seq" | "sessionId" | "actor">;

/** Builds a log, numbering events in the order given. */
export function log(...drafts: Draft[]): StationEvent[] {
  return drafts.map(
    (draft, index) =>
      ({ ...draft, seq: index + 1, sessionId: "s1", actor: "simulator" }) as StationEvent,
  );
}

export function started(seed = "seed-a", simTime = 0): Draft {
  return { type: "session_started", simTime, seed, serverTime: 0, speed: 1 };
}

export function inject(
  causeId: CauseId,
  slot: SlotNumber | null,
  simTime: number,
  faultId = `f-${causeId}`,
): Draft {
  return { type: "fault_injected", stationId: STATION, simTime, causeId, slot, faultId };
}

export function repair(
  causeId: CauseId,
  slot: SlotNumber | null,
  simTime: number,
  faultId = `f-${causeId}`,
): Draft {
  return { type: "fault_repaired", stationId: STATION, simTime, causeId, slot, faultId };
}

export function place(
  slot: SlotNumber,
  id: string,
  soc: number | null,
  simTime: number,
): Draft {
  return {
    type: "battery_placed",
    stationId: STATION,
    simTime,
    slot,
    battery: { id, soc, inTest: false },
  };
}

export function remove(slot: SlotNumber, batteryId: string, simTime: number): Draft {
  return { type: "battery_removed", stationId: STATION, simTime, slot, batteryId };
}

/** One field of one slot across readings, failing if any value is unknown. */
export function series(
  readings: readonly StationReading[],
  slot: SlotNumber,
  field: "voltage" | "current" | "soc" | "batteryTemp" | "chargerTemp",
): number[] {
  return readings.map((reading) => {
    const value = reading.slots[slot][field];
    if (value === null) throw new Error(`${field} is null at ${reading.readAt}`);
    return value;
  });
}
