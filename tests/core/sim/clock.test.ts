import { describe, expect, it } from "vitest";
import type { StationEvent } from "../../../core/types";
import { MAX_CLOCK_SPEED } from "../../../core/types";
import { assertValidSpeed, rebuildClock, simTimeAt } from "../../../core/sim";
import { log } from "./helpers";

function clockLog(speed: number, ...changes: [serverTime: number, speed: number][]): StationEvent[] {
  return log(
    { type: "session_started", simTime: 500, seed: "s", serverTime: 1_000, speed },
    ...changes.map(([serverTime, next]) => ({
      type: "clock_speed_changed" as const,
      simTime: 0,
      serverTime,
      speed: next,
    })),
  );
}

describe("simulated clock", () => {
  const events = clockLog(1, [2_000, 60], [3_000, 0.5], [5_000, 10]);

  it("matches a hand-worked example across several speed changes", () => {
    // 500 + 1000*1 = 1500; + 1000*60 = 61500; + 2000*0.5 = 62500; + 100*10 = 63500
    expect(simTimeAt(rebuildClock(events), 5_100)).toBe(63_500);
  });

  it("does not jump at a speed change and never runs backwards", () => {
    let previous = 499;
    for (let server = 1_000; server <= 6_000; server += 10) {
      const known = events.filter((event) => "serverTime" in event && event.serverTime <= server);
      const now = simTimeAt(rebuildClock(known), server);
      expect(now).toBeGreaterThan(previous);
      expect(now - previous).toBeLessThanOrEqual(600);
      previous = now;
    }
  });

  it("is rebuilt from sequence order, not array order", () => {
    expect(rebuildClock([...events].reverse())).toEqual(rebuildClock(events));
  });

  it("holds time when a server clock is behind the anchor", () => {
    const clock = rebuildClock(events);
    expect(simTimeAt(clock, 4_000)).toBe(clock.anchorSimTime);
    // A change stamped earlier than the previous one must not rewind either.
    const skewed = rebuildClock(clockLog(1, [3_000, 10], [2_500, 2]));
    expect(simTimeAt(skewed, 3_000)).toBe(2_500);
  });

  it("rejects speeds outside (0, MAX_CLOCK_SPEED]", () => {
    for (const speed of [0, -1, MAX_CLOCK_SPEED + 0.001, NaN, Infinity]) {
      expect(() => assertValidSpeed(speed)).toThrow(RangeError);
      expect(() => rebuildClock(clockLog(speed))).toThrow(RangeError);
      expect(() => rebuildClock(clockLog(1, [2_000, speed]))).toThrow(RangeError);
    }
    expect(() => assertValidSpeed(MAX_CLOCK_SPEED)).not.toThrow();
  });

  it("needs a session_started event", () => {
    expect(() => rebuildClock([])).toThrow(/session_started/);
  });
});
