import type { CaseView } from "../../core/case";
import { plan } from "../../core/reroute/plan";
import { expire, isLive, release } from "../../core/reroute/reservations";
import type { CaseState, Driver, Reservation, Station, UnservedReason } from "../../core/types";
import type { NewLogEvent } from "./events";
import { HOME_STATION_ID, STATIONS } from "./scenario";
import type { World } from "./world";

export interface Traffic {
  readonly drivers: readonly Driver[];
  readonly reservations: readonly Reservation[];
  /** The last time each driver could not be served. */
  readonly unserved: ReadonlyMap<string, { readonly seq: number; readonly reason: UnservedReason; readonly detail: string }>;
  readonly stock: ReadonlyMap<string, { readonly chargedStock: number; readonly queueLength: number }>;
  /** The event that last gave each driver a plan. */
  readonly plannedAt: ReadonlyMap<string, number>;
  /** Every reservation that ran out: whose, and at which event. */
  readonly ranOut: readonly { readonly driverId: string; readonly seq: number }[];
}

export function traffic(world: World): Traffic {
  return world.once("traffic", () => {
    const drivers = new Map<string, Driver>();
    const reservations = new Map<string, Reservation>();
    const unserved = new Map<string, { seq: number; reason: UnservedReason; detail: string }>();
    const stock = new Map<string, { chargedStock: number; queueLength: number }>();
    const plannedAt = new Map<string, number>();
    const ranOut: { driverId: string; seq: number }[] = [];
    const finish = (id: string, status: "expired" | "released"): void => {
      const known = reservations.get(id);
      if (known !== undefined) reservations.set(id, { ...known, status });
    };
    for (const event of world.events) {
      switch (event.type) {
        case "driver_requested":
          drivers.set(event.driver.id, event.driver);
          break;
        case "station_stock_changed":
          stock.set(event.stationId, { chargedStock: event.chargedStock, queueLength: event.queueLength });
          break;
        case "reservation_created":
          reservations.set(event.reservation.id, event.reservation);
          plannedAt.set(event.reservation.driverId, event.seq);
          unserved.delete(event.reservation.driverId);
          break;
        case "driver_unserved":
          unserved.set(event.driverId, { seq: event.seq, reason: event.reason, detail: event.detail });
          plannedAt.set(event.driverId, event.seq);
          break;
        case "reservation_expired":
          finish(event.reservationId, "expired");
          ranOut.push({ driverId: event.driverId, seq: event.seq });
          break;
        case "reservation_released":
          finish(event.reservationId, "released");
          break;
      }
    }
    return { drivers: [...drivers.values()], reservations: [...reservations.values()], unserved, stock, plannedAt, ranOut };
  });
}

/** Our assumption: after this many reservations that ran out, a person must take over. */
const PLANS_PER_DISRUPTION = 2;

/** The station takes no new drivers while a case is in one of these states, or was before verifying. */
const STOPS_DRIVERS: readonly CaseState[] = ["TECHNICIAN", "WAITING_POWER", "HAZARD"];

function disrupts(view: CaseView): boolean {
  return STOPS_DRIVERS.includes(view.state);
}

export function stations(world: World): Station[] {
  const { stock } = traffic(world);
  const blocked = world.openCases.some((view) => view.state === "HAZARD" || view.hazardStatus === "active");
  return STATIONS.map((station) => {
    const status =
      station.id !== HOME_STATION_ID || world.openCases.length === 0 ? "operational" : blocked ? "blocked" : "degraded";
    return { ...station, ...stock.get(station.id), status };
  });
}

/** Expired reservations, freed ones after a closing, and a plan for drivers who need one. */
export function trafficEvents(world: World): NewLogEvent[] {
  const { drivers, reservations, plannedAt, ranOut, unserved } = traffic(world);
  const base = { simTime: world.now, sessionId: world.sessionId, actor: "system" } as const;

  const { expired } = expire(reservations, world.now);
  if (expired.length > 0) {
    return expired.map(({ id, driverId, stationId }) => ({
      ...base, type: "reservation_expired", reservationId: id, driverId, stationId,
    }));
  }

  const over = reservations.filter(
    (each) => each.status === "held" && each.caseId !== null && world.findCase(each.caseId)?.state === "CLOSED",
  );
  if (over.length > 0) {
    return release(over, "station_verified").released.map((each) => ({ ...base, type: "reservation_released", ...each }));
  }

  const cause = world.openCases.find(disrupts);
  if (cause === undefined) return [];
  // A closing ends one disruption, and a later fault starts the next. In each, a
  // driver gets a plan, one more if the reservation runs out, and then a person.
  const lastClosing = world.closings.at(-1)?.seq ?? 0;
  const free = drivers.filter(
    (driver) =>
      (unserved.get(driver.id)?.seq ?? 0) <= lastClosing &&
      !reservations.some((each) => each.driverId === driver.id && isLive(each, world.now)),
  );
  const timesRanOut = (driver: Driver): number =>
    ranOut.filter((each) => each.driverId === driver.id && each.seq > lastClosing).length;
  const givenUp = free.filter((driver) => timesRanOut(driver) >= PLANS_PER_DISRUPTION);
  if (givenUp.length > 0) {
    return givenUp.map((driver) => ({
      ...base, type: "driver_unserved", driverId: driver.id, reason: "station_blocked", raisedToOperations: true,
      detail: `${driver.displayName}'s reservation ran out ${PLANS_PER_DISRUPTION} times while this station was down. Please call the driver.`,
    }));
  }
  const waiting = free.filter((driver) => (plannedAt.get(driver.id) ?? 0) <= lastClosing || timesRanOut(driver) > 0);
  if (waiting.length === 0) return [];
  const result = plan({
    drivers: waiting,
    stations: stations(world),
    reservations,
    now: world.now,
    blockedStationIds: [HOME_STATION_ID],
    caseId: cause.caseId,
  });
  return [
    ...result.releasedReservations.map((each): NewLogEvent => ({ ...base, type: "reservation_released", ...each })),
    ...result.newReservations.map((reservation): NewLogEvent => ({ ...base, type: "reservation_created", reservation })),
    ...result.results.flatMap((each): NewLogEvent[] =>
      each.status === "unserved"
        ? [{ ...base, type: "driver_unserved", driverId: each.driverId, reason: each.reason, detail: each.detail, raisedToOperations: true }]
        : [],
    ),
  ];
}
