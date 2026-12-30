import type { GeoPoint } from "./types";

const EARTH_RADIUS_KM = 6371;

/** Our assumption: city roads are about 1.3 times the straight-line distance. */
export const ROAD_DISTANCE_FACTOR = 1.3;

/** Our assumption: average speed in city traffic, for drivers and technicians. */
export const AVERAGE_SPEED_KMPH = 25;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Straight-line (great circle) distance. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const sinLat = Math.sin(toRadians(b.lat - a.lat) / 2);
  const sinLng = Math.sin(toRadians(b.lng - a.lng) / 2);
  const h =
    sinLat * sinLat + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** Estimated road distance: straight line times ROAD_DISTANCE_FACTOR. */
export function roadDistanceKm(a: GeoPoint, b: GeoPoint): number {
  return haversineKm(a, b) * ROAD_DISTANCE_FACTOR;
}

export function travelMinutes(distanceKm: number): number {
  return (distanceKm / AVERAGE_SPEED_KMPH) * 60;
}
