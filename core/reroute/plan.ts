import { roadDistanceKm, travelMinutes } from "../geo";
import {
  THRESHOLDS,
  type AssignedRerouteResult,
  type Driver,
  type Reservation,
  type RerouteResult,
  type SimTime,
  type Station,
  type UnservedReason,
  type UnservedRerouteResult,
} from "../types";
import { firstPass, improve, SWAP_MINUTES, type AssignmentProblem } from "./assign";
import { usableRangeKm } from "./range";
import { availableStock, isLive, type ReservationRelease } from "./reservations";

export interface PlanInput {
  readonly drivers: readonly Driver[];
  readonly stations: readonly Station[];
  readonly reservations: readonly Reservation[];
  readonly now: SimTime;
  readonly blockedStationIds: readonly string[];
  /** Case that caused the rerouting, stored on each new reservation. */
  readonly caseId?: string | null;
}

export interface ReroutePlan {
  /** One result per driver, in the order the drivers were given. */
  readonly results: readonly RerouteResult[];
  readonly newReservations: readonly Reservation[];
  /**
   * Old reservations of these drivers that can no longer be honoured, such as
   * one at a station that is now blocked. The caller must record these too.
   */
  readonly releasedReservations: readonly ReservationRelease[];
}

const compare = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

const byAge = (a: Reservation, b: Reservation): number =>
  compare(a.createdAtSimTime, b.createdAtSimTime) || compare(a.id, b.id);

/** True when the station has enough batteries for this and all older live reservations. */
function isCovered(reservation: Reservation, station: Station, live: readonly Reservation[]): boolean {
  const promised = live
    .filter((r) => r.stationId === station.id && byAge(r, reservation) <= 0)
    .reduce((sum, r) => sum + r.units, 0);
  return promised <= Math.floor(station.chargedStock);
}

function unserved(driver: Driver, reason: UnservedReason, detail: string): UnservedRerouteResult {
  return { status: "unserved", driverId: driver.id, reason, detail, escalatedToOperations: true };
}

function explainUnserved(
  driver: Driver,
  stations: readonly Station[],
  isOpen: (station: Station) => boolean,
): UnservedRerouteResult {
  const usable = usableRangeKm(driver);
  const within = (km: number): Station[] =>
    stations.filter((s) => roadDistanceKm(driver.location, s.location) <= km);
  const reachable = within(usable);
  const openReachable = reachable.filter(isOpen);
  const range = `usable range of ${usable.toFixed(1)} km`;

  if (openReachable.length > 0) {
    return unserved(
      driver,
      "no_charged_stock",
      openReachable.some((s) => s.chargedStock >= 1)
        ? `Every charged battery within the ${range} is already promised to another driver.`
        : `No open station within the ${range} has a charged battery.`,
    );
  }
  if (reachable.length > 0) {
    return unserved(
      driver,
      "station_blocked",
      `Every station within the ${range} is blocked or offline.`,
    );
  }
  if (within(driver.remainingRangeKm).some(isOpen)) {
    return unserved(
      driver,
      "range_reserve",
      `An open station can only be reached by using the safety reserve, beyond the ${range}.`,
    );
  }
  return unserved(driver, "no_station_in_range", `No open station is within the ${range}.`);
}

/**
 * Sends drivers to stations. Deterministic: the same input gives the same
 * plan, and the order of drivers and stations does not change who goes where.
 * A driver id given twice is planned once.
 */
export function plan(input: PlanInput): ReroutePlan {
  const { now } = input;
  const blocked = new Set(input.blockedStationIds);
  const isOpen = (s: Station): boolean =>
    s.status !== "blocked" && s.status !== "offline" && !blocked.has(s.id);

  const drivers = [...new Map(input.drivers.map((d) => [d.id, d])).values()];
  const stations = [...input.stations].sort((a, b) => compare(a.id, b.id));
  const stationById = new Map(stations.map((s) => [s.id, s]));
  const live = input.reservations.filter((r) => isLive(r, now)).sort(byAge);

  // Keep promises that still hold; drop the rest so those drivers are planned again.
  const kept = new Map<string, Reservation>();
  const dropped: Reservation[] = [];
  for (const driver of drivers) {
    for (const reservation of live.filter((r) => r.driverId === driver.id)) {
      const station = stationById.get(reservation.stationId);
      const holds =
        !kept.has(driver.id) &&
        station !== undefined &&
        isOpen(station) &&
        roadDistanceKm(driver.location, station.location) <= usableRangeKm(driver) &&
        isCovered(reservation, station, live);
      if (holds) {
        kept.set(driver.id, reservation);
      } else {
        dropped.push(reservation);
      }
    }
  }
  const droppedIds = new Set(dropped.map((r) => r.id));
  const promised = live.filter((r) => !droppedIds.has(r.id));

  const waiting = drivers
    .filter((d) => !kept.has(d.id))
    .sort(
      (a, b) =>
        compare(usableRangeKm(a), usableRangeKm(b)) ||
        compare(a.requestedAtSimTime, b.requestedAtSimTime) ||
        compare(a.id, b.id),
    );
  const problem: AssignmentProblem = {
    travel: waiting.map((d) =>
      stations.map((s) => {
        const km = roadDistanceKm(d.location, s.location);
        return isOpen(s) && km <= usableRangeKm(d) ? travelMinutes(km) : null;
      }),
    ),
    capacity: stations.map((s) => availableStock(s, promised, now)),
    ahead: stations.map(
      (s) => s.queueLength + promised.filter((r) => r.stationId === s.id).length,
    ),
  };
  const assignment = improve(problem, firstPass(problem));

  const usedIds = new Set(input.reservations.map((r) => r.id));
  const newId = (driverId: string, stationId: string): string => {
    const base = `reservation:${stationId}:${driverId}:${now}`;
    let id = base;
    for (let n = 2; usedIds.has(id); n += 1) {
      id = `${base}:${n}`;
    }
    usedIds.add(id);
    return id;
  };

  const results = new Map<string, RerouteResult>();
  const newReservations: Reservation[] = [];

  for (const [driverId, reservation] of kept) {
    const driver = drivers.find((d) => d.id === driverId);
    const station = stationById.get(reservation.stationId);
    if (driver === undefined || station === undefined) {
      continue;
    }
    const olderPromises = promised.filter(
      (r) => r.stationId === station.id && byAge(r, reservation) < 0,
    ).length;
    results.set(driverId, {
      status: "assigned",
      driverId,
      stationId: station.id,
      reservationId: reservation.id,
      distanceKm: roadDistanceKm(driver.location, station.location),
      estimatedWaitMinutes: (station.queueLength + olderPromises) * SWAP_MINUTES,
    });
  }

  waiting.forEach((driver, d) => {
    const s = assignment[d];
    if (s === null) {
      results.set(driver.id, explainUnserved(driver, stations, isOpen));
      return;
    }
    const station = stations[s];
    const minutes = problem.travel[d][s] ?? 0;
    // Drivers sent to the same station are served in order of arrival.
    const arriveEarlier = assignment.filter((other, o) => {
      const theirs = problem.travel[o][s] ?? 0;
      return other === s && (theirs < minutes || (theirs === minutes && o < d));
    }).length;
    const reservation: Reservation = {
      id: newId(driver.id, station.id),
      driverId: driver.id,
      stationId: station.id,
      createdAtSimTime: now,
      // Travel time comes first, so it cannot expire before the driver could arrive.
      expiresAtSimTime: now + Math.ceil(minutes * 60_000) + THRESHOLDS.reservationTimeoutMs,
      status: "held",
      units: 1,
      caseId: input.caseId ?? null,
    };
    newReservations.push(reservation);
    const result: AssignedRerouteResult = {
      status: "assigned",
      driverId: driver.id,
      stationId: station.id,
      reservationId: reservation.id,
      distanceKm: roadDistanceKm(driver.location, station.location),
      estimatedWaitMinutes: (problem.ahead[s] + arriveEarlier) * SWAP_MINUTES,
    };
    results.set(driver.id, result);
  });

  return {
    results: drivers.flatMap((d) => results.get(d.id) ?? []),
    newReservations,
    releasedReservations: dropped.map((r) => ({
      reservationId: r.id,
      driverId: r.driverId,
      stationId: r.stationId,
      reason: results.get(r.driverId)?.status === "assigned" ? "reassigned" : "cancelled",
    })),
  };
}
