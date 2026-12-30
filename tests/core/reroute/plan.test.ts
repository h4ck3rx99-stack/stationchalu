import { describe, expect, it } from "vitest";
import { haversineKm, roadDistanceKm, travelMinutes } from "../../../core/geo";
import { nearestStation } from "../../../core/reroute/baseline";
import { plan, type PlanInput } from "../../../core/reroute/plan";
import { usableRangeKm } from "../../../core/reroute/range";
import { expire, release } from "../../../core/reroute/reservations";
import { THRESHOLDS } from "../../../core/types";
import { driver, north, ORIGIN, reservation, station } from "./helpers";

const run = (over: Partial<PlanInput>) =>
  plan({ drivers: [], stations: [], reservations: [], now: 1000, blockedStationIds: [], ...over });

const reasonFor = (over: Partial<PlanInput>) => {
  const [result] = run({ drivers: [driver("d1")], ...over }).results;
  return result.status === "unserved" ? result.reason : result.status;
};

describe("distance and range", () => {
  it("measures one degree of latitude and applies the road factor", () => {
    const a = { lat: 0, lng: 0 };
    const b = { lat: 1, lng: 0 };
    expect(haversineKm(a, b)).toBeCloseTo(111.195, 2);
    expect(roadDistanceKm(a, b)).toBeCloseTo(111.195 * 1.3, 2);
  });

  it("keeps a 20% reserve and never guesses a bad reading", () => {
    expect(usableRangeKm({ remainingRangeKm: 10 })).toBe(8);
    expect(usableRangeKm({ remainingRangeKm: -3 })).toBe(0);
    expect(usableRangeKm({ remainingRangeKm: Number.NaN })).toBe(0);
  });

  it("serves a driver exactly at the limit and refuses just beyond it", () => {
    // Find a distance where the limit is exact in floating point too.
    const km = Array.from({ length: 200 }, (_, i) => 2 + i / 100).find((straight) => {
      const road = roadDistanceKm(ORIGIN, north(straight));
      return usableRangeKm({ remainingRangeKm: road / 0.8 }) === road;
    });
    expect(km).toBeDefined();
    const location = north(km ?? 0);
    const limit = roadDistanceKm(ORIGIN, location) / 0.8;
    const stations = [station("s1", { location })];
    expect(run({ drivers: [driver("d1", { remainingRangeKm: limit })], stations }).results[0].status).toBe("assigned");
    const short = [driver("d1", { remainingRangeKm: limit - 1e-6 })];
    expect(reasonFor({ drivers: short, stations })).toBe("range_reserve");
  });
});

describe("plan", () => {
  it("gives the last battery to the driver with the least range", () => {
    const { results, newReservations } = run({
      drivers: [driver("far", { remainingRangeKm: 20 }), driver("low", { remainingRangeKm: 5 })],
      stations: [station("s1", { chargedStock: 1 })],
      caseId: "case-1",
    });
    expect(results.map((r) => [r.driverId, r.status])).toEqual([
      ["far", "unserved"],
      ["low", "assigned"],
    ]);
    expect(results[0]).toMatchObject({ reason: "no_charged_stock", escalatedToOperations: true });
    expect(newReservations).toHaveLength(1);
    expect(newReservations[0]).toMatchObject({
      driverId: "low",
      units: 1,
      status: "held",
      caseId: "case-1",
      createdAtSimTime: 1000,
      expiresAtSimTime: 1000 + THRESHOLDS.reservationTimeoutMs,
    });
  });

  it("moves a served driver to make room instead of leaving someone unserved", () => {
    // "low" prefers s1, but it is the only station "stuck" can reach.
    const { results } = run({
      drivers: [
        driver("low", { remainingRangeKm: 5 }),
        driver("stuck", { location: north(-4), remainingRangeKm: 7 }),
      ],
      stations: [
        station("s1", { chargedStock: 1 }),
        station("s2", { location: north(2), chargedStock: 1 }),
      ],
    });
    expect(results).toMatchObject([{ stationId: "s2" }, { stationId: "s1" }]);
  });

  it("gives the true reason when a driver cannot be served", () => {
    const near = station("s1");
    expect(reasonFor({ stations: [] })).toBe("no_station_in_range");
    expect(reasonFor({ stations: [station("s1", { location: north(50) })] })).toBe("no_station_in_range");
    expect(reasonFor({ stations: [station("s1", { chargedStock: 0 })] })).toBe("no_charged_stock");
    expect(reasonFor({ stations: [near], blockedStationIds: ["s1"] })).toBe("station_blocked");
    expect(reasonFor({ stations: [station("s1", { status: "blocked" })] })).toBe("station_blocked");
    expect(reasonFor({ stations: [station("s1", { status: "offline" })] })).toBe("station_blocked");
    // 13.5 km straight is 17.55 km by road: inside 20 km, beyond the usable 16 km.
    expect(reasonFor({ stations: [station("s1", { location: north(13.5) })] })).toBe("range_reserve");
    expect(reasonFor({ stations: [station("s1", { status: "degraded" })] })).toBe("assigned");
  });

  it("makes waiting grow with the queue and with drivers already sent", () => {
    const { results } = run({
      drivers: [driver("d1"), driver("d2"), driver("d3")],
      stations: [station("s1", { queueLength: 2 })],
    });
    expect(results.map((r) => r.status === "assigned" && r.estimatedWaitMinutes)).toEqual([6, 9, 12]);
  });

  it("does not depend on the order of drivers or stations", () => {
    const drivers = [driver("d1"), driver("d2", { location: north(1) }), driver("d3", { location: north(2) })];
    const stations = [station("s1", { chargedStock: 2 }), station("s2", { location: north(2), chargedStock: 1 })];
    const byDriver = (input: Partial<PlanInput>) =>
      Object.fromEntries(run(input).results.map((r) => [r.driverId, r]));
    expect(byDriver({ drivers: [...drivers].reverse(), stations: [...stations].reverse() })).toEqual(
      byDriver({ drivers, stations }),
    );
  });
});

describe("reservations", () => {
  it("cannot expire before the driver could arrive, even at the longest allowed range", () => {
    const location = north(60);
    const road = roadDistanceKm(ORIGIN, location);
    const out = run({
      // The tiny extra only absorbs floating-point rounding at the limit.
      drivers: [driver("d1", { remainingRangeKm: road / 0.8 + 1e-9 })],
      stations: [station("s1", { location })],
    });
    const travelMs = travelMinutes(road) * 60_000;
    expect(travelMs).toBeGreaterThan(THRESHOLDS.reservationTimeoutMs);
    expect(out.newReservations[0].expiresAtSimTime).toBe(
      1000 + Math.ceil(travelMs) + THRESHOLDS.reservationTimeoutMs,
    );
  });

  const stations = [station("s1", { chargedStock: 1 })];

  it("counts live reservations against stock, and expiry returns the stock", () => {
    const reservations = [reservation("r1")];
    expect(reasonFor({ stations, reservations, now: 599_999 })).toBe("no_charged_stock");
    expect(reasonFor({ stations, reservations, now: 600_000 })).toBe("assigned");

    const done = expire([...reservations, reservation("r2", { expiresAtSimTime: 700_000 })], 600_000);
    expect(done.expired.map((r) => r.id)).toEqual(["r1"]);
    expect(done.reservations.map((r) => r.status)).toEqual(["expired", "held"]);
    expect(expire(done.reservations, 600_000).expired).toEqual([]);
  });

  it("releases held reservations with the reason and returns their stock", () => {
    const { reservations, released } = release(
      [reservation("r1"), reservation("r2", { status: "fulfilled" })],
      "station_verified",
    );
    expect(released).toEqual([
      { reservationId: "r1", driverId: "other", stationId: "s1", reason: "station_verified" },
    ]);
    expect(reservations.map((r) => r.status)).toEqual(["released", "fulfilled"]);
    expect(reasonFor({ stations, reservations })).toBe("assigned");
  });

  it("keeps a driver's valid reservation instead of adding a second one", () => {
    const out = run({
      drivers: [driver("d1")],
      stations,
      reservations: [reservation("r1", { driverId: "d1" })],
    });
    expect(out.results[0]).toMatchObject({ status: "assigned", reservationId: "r1" });
    expect(out.newReservations).toEqual([]);
    expect(out.releasedReservations).toEqual([]);
  });

  it("replaces a reservation at a station that is now blocked", () => {
    const input = {
      drivers: [driver("d1")],
      reservations: [reservation("r1", { driverId: "d1" })],
      blockedStationIds: ["s1"],
    };
    const moved = run({ ...input, stations: [...stations, station("s2")] });
    expect(moved.results[0]).toMatchObject({ status: "assigned", stationId: "s2" });
    expect(moved.releasedReservations).toMatchObject([{ reservationId: "r1", reason: "reassigned" }]);
    const stuck = run({ ...input, stations });
    expect(stuck.results[0]).toMatchObject({ status: "unserved", reason: "station_blocked" });
    expect(stuck.releasedReservations).toMatchObject([{ reservationId: "r1", reason: "cancelled" }]);
  });

  it("drops the newest promise when stock falls below what was promised", () => {
    const out = run({
      drivers: [driver("d1"), driver("d2")],
      stations,
      reservations: [
        reservation("r2", { driverId: "d2", createdAtSimTime: 5 }),
        reservation("r1", { driverId: "d1", createdAtSimTime: 1 }),
      ],
    });
    expect(out.results).toMatchObject([{ reservationId: "r1" }, { reason: "no_charged_stock" }]);
  });
});

describe("nearestStation baseline", () => {
  it("picks the nearest station even with no stock and out of range", () => {
    const far = driver("d1", { remainingRangeKm: 0.1 });
    const stations = [station("s1", { location: north(9) }), station("s2", { location: north(3), chargedStock: 0 })];
    expect(nearestStation(far, stations)).toMatchObject({ baseline: "nearest_station", stationId: "s2" });
    expect(nearestStation(far, [])).toBeNull();
  });
});
