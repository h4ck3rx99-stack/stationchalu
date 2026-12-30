import { describe, expect, it } from "vitest";
import { roadDistanceKm } from "../../../core/geo";
import { firstPass, improve, totalCostMinutes, type AssignmentProblem } from "../../../core/reroute/assign";
import { plan, type PlanInput } from "../../../core/reroute/plan";
import { usableRangeKm } from "../../../core/reroute/range";
import { isLive } from "../../../core/reroute/reservations";
import { STATION_STATUSES } from "../../../core/types";
import { driver, reservation, seeded, station } from "./helpers";

const WORLDS = 1000;

function randomWorld(seed: number): PlanInput {
  const next = seeded(seed);
  const int = (max: number) => Math.floor(next() * max);
  const place = () => ({ lat: 28.55 + next() * 0.12, lng: 77.15 + next() * 0.12 });
  const now = 1_000_000;
  const stations = Array.from({ length: 1 + int(7) }, (_, i) =>
    station(`s${i}`, {
      location: place(),
      chargedStock: int(5),
      queueLength: int(5),
      status: next() < 0.7 ? "operational" : STATION_STATUSES[int(4)],
    }),
  );
  const drivers = Array.from({ length: 1 + int(14) }, (_, i) =>
    driver(`d${i}`, { location: place(), remainingRangeKm: next() * 18, requestedAtSimTime: int(1000) }),
  );
  const reservations = Array.from({ length: int(7) }, (_, i) =>
    reservation(`r${i}`, {
      driverId: next() < 0.5 ? `d${int(drivers.length)}` : `outside${i}`,
      stationId: `s${int(stations.length)}`,
      createdAtSimTime: now - 500_000 + int(1000),
      expiresAtSimTime: now - 100_000 + int(400_000),
    }),
  );
  const blockedStationIds = stations.filter(() => next() < 0.15).map((s) => s.id);
  return { drivers, stations, reservations, now, blockedStationIds };
}

function randomProblem(seed: number, maxDrivers: number, maxStations: number): AssignmentProblem {
  const next = seeded(seed);
  const stations = 1 + Math.floor(next() * maxStations);
  return {
    travel: Array.from({ length: 1 + Math.floor(next() * maxDrivers) }, () =>
      Array.from({ length: stations }, () => (next() < 0.5 ? next() * 40 : null)),
    ),
    capacity: Array.from({ length: stations }, () => Math.floor(next() * 4)),
    ahead: Array.from({ length: stations }, () => Math.floor(next() * 5)),
  };
}

/** Every combination of the problem's drivers that can be served together. */
function servableSets(problem: AssignmentProblem): Set<string> {
  const found = new Set<string>();
  const left = [...problem.capacity];
  const visit = (d: number, served: string): void => {
    if (d === problem.travel.length) {
      found.add(served);
      return;
    }
    visit(d + 1, `${served}0`);
    problem.travel[d].forEach((minutes, s) => {
      if (minutes !== null && left[s] > 0) {
        left[s] -= 1;
        visit(d + 1, `${served}1`);
        left[s] += 1;
      }
    });
  };
  visit(0, "");
  return found;
}

const servedKey = (a: readonly (number | null)[]) => a.map((s) => (s === null ? "0" : "1")).join("");

describe(`${WORLDS} random worlds`, () => {
  it("always respects range, stock, blocked stations and one reservation per driver", () => {
    let assigned = 0;
    let unserved = 0;
    for (let seed = 0; seed < WORLDS; seed += 1) {
      const input = randomWorld(seed);
      const out = plan(input);
      const label = `seed ${seed}`;
      expect(out.results.map((r) => r.driverId), label).toEqual(input.drivers.map((d) => d.id));

      const releasedIds = new Set(out.releasedReservations.map((r) => r.reservationId));
      const before = input.reservations.filter((r) => isLive(r, input.now));
      const after = [...before.filter((r) => !releasedIds.has(r.id)), ...out.newReservations];
      expect(new Set(after.map((r) => r.id)).size, label).toBe(after.length);

      for (const result of out.results) {
        const d = input.drivers.find((x) => x.id === result.driverId)!;
        const mine = after.filter((r) => r.driverId === d.id);
        if (result.status === "unserved") {
          unserved += 1;
          expect(result.escalatedToOperations, label).toBe(true);
          expect(mine, label).toEqual([]);
          continue;
        }
        assigned += 1;
        const s = input.stations.find((x) => x.id === result.stationId)!;
        expect(mine.map((r) => [r.id, r.stationId]), label).toEqual([[result.reservationId, s.id]]);
        expect(result.distanceKm, label).toBe(roadDistanceKm(d.location, s.location));
        expect(result.distanceKm, label).toBeLessThanOrEqual(usableRangeKm(d));
        expect(["blocked", "offline"], label).not.toContain(s.status);
        expect(input.blockedStationIds, label).not.toContain(s.id);
      }

      for (const s of input.stations) {
        const total = after.filter((r) => r.stationId === s.id).length;
        // Promises to drivers outside this plan may already exceed the stock; we add none.
        if (out.newReservations.some((r) => r.stationId === s.id)) {
          expect(total, label).toBeLessThanOrEqual(s.chargedStock);
        }
      }
    }
    // The worlds must exercise both outcomes to mean anything.
    expect(assigned).toBeGreaterThan(WORLDS);
    expect(unserved).toBeGreaterThan(WORLDS);
  });

  it("gives the same output for the same input and leaves the input unchanged", () => {
    for (let seed = 0; seed < WORLDS; seed += 1) {
      const input = randomWorld(seed);
      expect(plan(input)).toEqual(plan(randomWorld(seed)));
      expect(input).toEqual(randomWorld(seed));
    }
  });
});

describe("the two passes", () => {
  it("improvement serves the same drivers and never raises total cost", () => {
    let improved = 0;
    for (let seed = 0; seed < WORLDS; seed += 1) {
      const problem = randomProblem(seed, 14, 7);
      const first = firstPass(problem);
      const second = improve(problem, first);
      const before = totalCostMinutes(problem, first);
      const after = totalCostMinutes(problem, second);
      expect(servedKey(second), `seed ${seed}`).toBe(servedKey(first));
      expect(after, `seed ${seed}`).toBeLessThanOrEqual(before);
      problem.capacity.forEach((capacity, s) => {
        expect(second.filter((x) => x === s).length, `seed ${seed}`).toBeLessThanOrEqual(capacity);
      });
      second.forEach((s, d) => {
        expect(s === null || problem.travel[d][s] !== null, `seed ${seed}`).toBe(true);
      });
      if (after < before) {
        improved += 1;
      }
    }
    expect(improved).toBeGreaterThan(50);
  });

  it("matches brute force: least range first, and nobody unserved who could be served", () => {
    for (let seed = 0; seed < 500; seed += 1) {
      const problem = randomProblem(seed, 6, 3);
      // Highest string = earlier (lower range) drivers win.
      const best = [...servableSets(problem)].sort().at(-1);
      expect(servedKey(firstPass(problem)), `seed ${seed}`).toBe(best);
    }
  });
});
