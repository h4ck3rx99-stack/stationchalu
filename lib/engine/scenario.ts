/**
 * The simulated town: made-up stations, drivers and technicians. None of this
 * is real data, and the places are only points on a map.
 */
import type { GeoPoint, Station, Technician } from "../../core/types";
import { DEFAULT_STATION_ID } from "../../core/sim";
import type { NewLogEvent } from "./events";

export const HOME_STATION_ID = DEFAULT_STATION_ID;

const near = (north: number, east: number): GeoPoint => ({ lat: 28.6 + north * 0.009, lng: 77.2 + east * 0.0102 });

/** `chargedStock` and `queueLength` here are only the starting values; the log holds the current ones. */
export const STATIONS: readonly Omit<Station, "status">[] = [
  { id: HOME_STATION_ID, name: "Station 1 (this station)", location: near(0, 0), slotCount: 8, chargedStock: 4, queueLength: 0 },
  { id: "sim-station-2", name: "Station 2", location: near(1.6, 0.8), slotCount: 8, chargedStock: 3, queueLength: 1 },
  { id: "sim-station-3", name: "Station 3", location: near(-1.2, 2.1), slotCount: 8, chargedStock: 5, queueLength: 0 },
  { id: "sim-station-4", name: "Station 4", location: near(0.4, -1.3), slotCount: 8, chargedStock: 0, queueLength: 2 },
  { id: "sim-station-5", name: "Station 5", location: near(-5.5, -4), slotCount: 8, chargedStock: 7, queueLength: 0 },
];

/** Two drivers who are on their way to this station. */
const DRIVERS = [
  { id: "sim-driver-a", displayName: "Driver A", location: near(0.7, 0.3), remainingRangeKm: 6 },
  { id: "sim-driver-b", displayName: "Driver B", location: near(-0.6, 0.9), remainingRangeKm: 9 },
] as const;

export const TECHNICIANS: readonly Omit<Technician, "available">[] = [
  { id: "sim-tech-1", name: "Technician 1", location: near(2.4, -1.5), skills: ["charger", "general"], vanParts: ["charger_module", "connector"] },
  { id: "sim-tech-2", name: "Technician 2", location: near(-1.8, 1.1), skills: ["electrical"], vanParts: ["supply_unit"] },
  { id: "sim-tech-3", name: "Technician 3", location: near(1.1, 2.7), skills: ["battery"], vanParts: ["battery"] },
  { id: "sim-tech-4", name: "Technician 4", location: near(-3.2, -0.4), skills: ["network", "general"], vanParts: ["router"] },
];

/** The first events of every session. */
export function openingEvents(sessionId: string, seed: string, serverTime: number): NewLogEvent[] {
  const base = { simTime: 0, actor: "system", sessionId } as const;
  return [
    { ...base, type: "session_started", seed, serverTime, speed: 1 },
    ...STATIONS.map(({ id, chargedStock, queueLength }): NewLogEvent => ({
      ...base, type: "station_stock_changed", stationId: id, chargedStock, queueLength,
    })),
    ...DRIVERS.map((driver): NewLogEvent => ({
      ...base, type: "driver_requested", driver: { ...driver, requestedAtSimTime: 0 },
    })),
  ];
}
