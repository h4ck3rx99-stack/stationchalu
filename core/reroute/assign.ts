/** Our assumption: one battery swap takes about 3 minutes. */
export const SWAP_MINUTES = 3;

/** Smaller gains are floating-point noise; ignoring them guarantees an end. */
const MIN_GAIN_MINUTES = 1e-6;

/**
 * The assignment puzzle with drivers and stations as indexes. Drivers are in
 * serving order (least usable range first).
 */
export interface AssignmentProblem {
  /** travel[d][s]: minutes, or null when driver d must not be sent to station s. */
  readonly travel: readonly (readonly (number | null)[])[];
  /** Batteries free to promise at each station. */
  readonly capacity: readonly number[];
  /** People already ahead of anyone we assign now. */
  readonly ahead: readonly number[];
}

/** Station index for each driver, or null when unserved. */
export type Assignment = readonly (number | null)[];

function countPerStation(problem: AssignmentProblem, assignment: Assignment): number[] {
  const counts = problem.capacity.map(() => 0);
  for (const s of assignment) {
    if (s !== null) {
      counts[s] += 1;
    }
  }
  return counts;
}

/** Wait for the next person to join a station that has `assigned` new drivers. */
function nextWait(problem: AssignmentProblem, s: number, assigned: number): number {
  return (problem.ahead[s] + assigned) * SWAP_MINUTES;
}

/** Total travel plus waiting, in minutes, over all served drivers. */
export function totalCostMinutes(problem: AssignmentProblem, assignment: Assignment): number {
  const counts = problem.capacity.map(() => 0);
  let total = 0;
  assignment.forEach((s, d) => {
    if (s !== null) {
      total += (problem.travel[d][s] ?? Infinity) + nextWait(problem, s, counts[s]);
      counts[s] += 1;
    }
  });
  return total;
}

interface PathStep {
  readonly station: number;
  /** The driver who would move to `station`. */
  readonly driver: number;
  readonly previous: PathStep | null;
}

/**
 * Finds room for a driver whose reachable stations are all full by moving
 * already served drivers to other stations they can reach. Nobody is dropped.
 */
function makeRoom(
  problem: AssignmentProblem,
  assignment: (number | null)[],
  counts: number[],
  driver: number,
): void {
  const seen = new Set<number>();
  const steps: PathStep[] = [];
  const explore = (d: number, previous: PathStep | null): void => {
    problem.travel[d].forEach((minutes, station) => {
      if (minutes !== null && problem.capacity[station] > 0 && !seen.has(station)) {
        seen.add(station);
        steps.push({ station, driver: d, previous });
      }
    });
  };

  explore(driver, null);
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (counts[step.station] < problem.capacity[step.station]) {
      counts[step.station] += 1;
      for (let at: PathStep | null = step; at !== null; at = at.previous) {
        assignment[at.driver] = at.station;
      }
      return;
    }
    assignment.forEach((s, d) => {
      if (s === step.station) {
        explore(d, step);
      }
    });
  }
}

/**
 * First pass: serve drivers in order, each at the cheapest station with room.
 * A driver stays unserved only if no rearrangement of the drivers served
 * before them could make room.
 */
export function firstPass(problem: AssignmentProblem): Assignment {
  const assignment: (number | null)[] = problem.travel.map(() => null);
  const counts = problem.capacity.map(() => 0);

  problem.travel.forEach((row, d) => {
    let best: number | null = null;
    let bestCost = Infinity;
    row.forEach((minutes, s) => {
      if (minutes === null || counts[s] >= problem.capacity[s]) {
        return;
      }
      const cost = minutes + nextWait(problem, s, counts[s]);
      if (cost < bestCost) {
        best = s;
        bestCost = cost;
      }
    });
    if (best === null) {
      makeRoom(problem, assignment, counts, d);
    } else {
      assignment[d] = best;
      counts[best] += 1;
    }
  });
  return assignment;
}

/**
 * Second pass: repeatedly apply the single move or swap that saves the most
 * minutes. Served drivers stay served, and each step lowers the total cost.
 */
export function improve(problem: AssignmentProblem, start: Assignment): Assignment {
  const assignment = [...start];
  const counts = countPerStation(problem, assignment);
  const { travel, capacity } = problem;

  for (;;) {
    let bestGain = MIN_GAIN_MINUTES;
    let apply: (() => void) | null = null;

    for (let d = 0; d < assignment.length; d += 1) {
      const from = assignment[d];
      if (from === null) {
        continue;
      }
      const current = travel[d][from] ?? Infinity;

      for (let to = 0; to < capacity.length; to += 1) {
        const minutes = travel[d][to];
        if (to === from || minutes === null || counts[to] >= capacity[to]) {
          continue;
        }
        const gain =
          current +
          nextWait(problem, from, counts[from] - 1) -
          (minutes + nextWait(problem, to, counts[to]));
        if (gain > bestGain) {
          bestGain = gain;
          apply = () => {
            assignment[d] = to;
            counts[from] -= 1;
            counts[to] += 1;
          };
        }
      }

      for (let other = d + 1; other < assignment.length; other += 1) {
        const to = assignment[other];
        if (to === null || to === from) {
          continue;
        }
        const mine = travel[d][to];
        const theirs = travel[other][from];
        if (mine === null || theirs === null) {
          continue;
        }
        // Station counts do not change in a swap, so waiting cancels out.
        const gain = current + (travel[other][to] ?? Infinity) - mine - theirs;
        if (gain > bestGain) {
          bestGain = gain;
          apply = () => {
            assignment[d] = to;
            assignment[other] = from;
          };
        }
      }
    }

    if (apply === null) {
      return assignment;
    }
    apply();
  }
}
