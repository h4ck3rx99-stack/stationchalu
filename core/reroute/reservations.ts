import type { Reservation, ReservationReleaseReason, SimTime, Station } from "../types";

/** Live means it still holds stock: held, and its expiry time has not arrived. */
export function isLive(reservation: Reservation, now: SimTime): boolean {
  return reservation.status === "held" && now < reservation.expiresAtSimTime;
}

/** Charged batteries at a station that are not promised to anyone. Never below 0. */
export function availableStock(
  station: Pick<Station, "id" | "chargedStock">,
  reservations: readonly Reservation[],
  now: SimTime,
): number {
  const promised = reservations
    .filter((r) => r.stationId === station.id && isLive(r, now))
    .reduce((sum, r) => sum + r.units, 0);
  const free = Math.floor(station.chargedStock) - promised;
  return free > 0 ? free : 0;
}

export interface ExpireResult {
  /** Every reservation passed in, with due ones marked expired. */
  readonly reservations: readonly Reservation[];
  /** Only the ones that expired in this call, one per event to record. */
  readonly expired: readonly Reservation[];
}

/** Marks held reservations whose time is up. Their stock is free again. */
export function expire(reservations: readonly Reservation[], now: SimTime): ExpireResult {
  const expired: Reservation[] = [];
  const next = reservations.map((r): Reservation => {
    if (r.status !== "held" || isLive(r, now)) {
      return r;
    }
    const done: Reservation = { ...r, status: "expired" };
    expired.push(done);
    return done;
  });
  return { reservations: next, expired };
}

/** Matches the fields of a reservation_released event. */
export interface ReservationRelease {
  readonly reservationId: string;
  readonly driverId: string;
  readonly stationId: string;
  readonly reason: ReservationReleaseReason;
}

export interface ReleaseResult {
  /** Every reservation passed in, with held ones marked released. */
  readonly reservations: readonly Reservation[];
  readonly released: readonly ReservationRelease[];
}

/** Releases every held reservation passed in. Finished ones are left alone. */
export function release(
  reservations: readonly Reservation[],
  reason: ReservationReleaseReason,
): ReleaseResult {
  const released: ReservationRelease[] = [];
  const next = reservations.map((r): Reservation => {
    if (r.status !== "held") {
      return r;
    }
    released.push({ reservationId: r.id, driverId: r.driverId, stationId: r.stationId, reason });
    return { ...r, status: "released" };
  });
  return { reservations: next, released };
}
