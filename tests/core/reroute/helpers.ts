import type { Driver, Reservation, Station } from "../../../core/types";

export const ORIGIN = { lat: 28.6, lng: 77.2 };

/** A point `km` north of the origin in a straight line. */
export const north = (km: number) => ({
  lat: ORIGIN.lat + (km / 6371) * (180 / Math.PI),
  lng: ORIGIN.lng,
});

export const driver = (id: string, over: Partial<Driver> = {}): Driver => ({
  id,
  displayName: id,
  location: ORIGIN,
  remainingRangeKm: 20,
  requestedAtSimTime: 0,
  ...over,
});

export const station = (id: string, over: Partial<Station> = {}): Station => ({
  id,
  name: id,
  location: ORIGIN,
  slotCount: 8,
  status: "operational",
  chargedStock: 5,
  queueLength: 0,
  ...over,
});

export const reservation = (id: string, over: Partial<Reservation> = {}): Reservation => ({
  id,
  driverId: "other",
  stationId: "s1",
  createdAtSimTime: 0,
  expiresAtSimTime: 600_000,
  status: "held",
  units: 1,
  caseId: null,
  ...over,
});

/** Small seeded generator (mulberry32), so every random world can be replayed. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
