import type { ClockSpeed, ServerTime, SimClock, SimTime, StationEvent } from "../types";
import { MAX_CLOCK_SPEED } from "../types";

/** Reject speeds outside (0, MAX_CLOCK_SPEED]. */
export function assertValidSpeed(speed: ClockSpeed): void {
  if (!Number.isFinite(speed) || speed <= 0 || speed > MAX_CLOCK_SPEED) {
    throw new RangeError(
      `Clock speed must be a finite number in (0, ${MAX_CLOCK_SPEED}], got ${String(speed)}`,
    );
  }
}

function assertValidServerTime(serverTime: ServerTime): void {
  if (!Number.isFinite(serverTime)) {
    throw new RangeError(`Server time must be finite, got ${String(serverTime)}`);
  }
}

function isSessionStarted(event: StationEvent): event is Extract<StationEvent, { type: "session_started" }> {
  return event.type === "session_started";
}

function isSpeedChanged(
  event: StationEvent,
): event is Extract<StationEvent, { type: "clock_speed_changed" }> {
  return event.type === "clock_speed_changed";
}

/**
 * Simulated time for a server time on the current clock segment.
 *
 * Formula from core/types.ts: simTime = anchorSimTime +
 * (serverTime - anchorServerTime) * speed. A server time before the anchor
 * (clock skew between servers) is held at the anchor, so time never runs back.
 */
export function simTimeAt(clock: SimClock, serverTime: ServerTime): SimTime {
  assertValidSpeed(clock.speed);
  assertValidServerTime(serverTime);
  return clock.anchorSimTime + Math.max(0, serverTime - clock.anchorServerTime) * clock.speed;
}

/** Sort clock events by sequence number, keeping input order for ties. */
function clockEventsBySeq(events: readonly StationEvent[]): StationEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => isSessionStarted(event) || isSpeedChanged(event))
    .sort((left, right) => {
      if (left.event.seq !== right.event.seq) {
        return left.event.seq - right.event.seq;
      }
      return left.index - right.index;
    })
    .map(({ event }) => event);
}

/**
 * Rebuild the SimClock from session_started and clock_speed_changed events.
 *
 * A speed change anchors at the simulated time reached under the old speed at
 * the change event's server time, so simulated time neither moves backwards
 * nor jumps.
 */
export function rebuildClock(events: readonly StationEvent[]): SimClock {
  const ordered = clockEventsBySeq(events);
  const startedIndex = ordered.findIndex(isSessionStarted);
  if (startedIndex < 0) {
    throw new Error("Cannot rebuild clock without a session_started event");
  }
  const started = ordered[startedIndex];
  if (!isSessionStarted(started)) {
    throw new Error("Cannot rebuild clock without a session_started event");
  }
  assertValidSpeed(started.speed);
  assertValidServerTime(started.serverTime);

  let clock: SimClock = {
    anchorServerTime: started.serverTime,
    anchorSimTime: started.simTime,
    speed: started.speed,
  };

  for (const event of ordered.slice(startedIndex + 1)) {
    if (!isSpeedChanged(event)) {
      continue;
    }
    assertValidSpeed(event.speed);
    assertValidServerTime(event.serverTime);
    const anchorServerTime = Math.max(event.serverTime, clock.anchorServerTime);
    const anchorSimTime = simTimeAt(clock, anchorServerTime);
    clock = { anchorServerTime, anchorSimTime, speed: event.speed };
  }

  return clock;
}
