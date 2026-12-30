import { roadDistanceKm } from "../geo";
import type { Driver, Station } from "../types";

export interface NearestStationBaselineResult {
  readonly baseline: "nearest_station";
  readonly driverId: string;
  readonly stationId: string;
  readonly distanceKm: number;
}

/**
 * EVALUATION BASELINE ONLY, never used to send a real driver. Picks the
 * nearest station given and ignores stock, range, queue and status.
 */
export function nearestStation(
  driver: Pick<Driver, "id" | "location">,
  stations: readonly Station[],
): NearestStationBaselineResult | null {
  let best: NearestStationBaselineResult | null = null;
  for (const station of stations) {
    const distanceKm = roadDistanceKm(driver.location, station.location);
    if (
      best === null ||
      distanceKm < best.distanceKm ||
      (distanceKm === best.distanceKm && station.id < best.stationId)
    ) {
      best = { baseline: "nearest_station", driverId: driver.id, stationId: station.id, distanceKm };
    }
  }
  return best;
}
