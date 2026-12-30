import { SIM_READ_GRID_MS, readStation } from "../../core/sim";
import type { SimTime, StationEvent, StationReading, TelemetrySource } from "../../core/types";

/** More than a gate window plus the longest diagnosis history at 5 s, so nothing is computed twice in a poll. */
const MAX_KEPT = 1_500;

/**
 * The simulated telemetry, remembering what it has already computed. A reading
 * depends only on events up to its own time, so it stays valid until an event
 * with the same or an earlier time is added.
 */
export class CachedTelemetry implements TelemetrySource {
  private readonly kept = new Map<string, StationReading>();
  private events: readonly StationEvent[];

  /** `shared` may be asked for readings from before `sharedBefore`, where both logs agree. */
  constructor(
    events: readonly StationEvent[],
    private readonly shared: CachedTelemetry | null = null,
    private readonly sharedBefore: SimTime = -Infinity,
  ) {
    this.events = events;
  }

  /** Call with the log as loaded. It must begin with the events this source already has. */
  load(events: readonly StationEvent[]): void {
    const added = events.slice(this.events.length);
    this.update(events, Math.min(Infinity, ...added.map((event) => event.simTime)));
  }

  /** Call after every append, with the time of the earliest new event. */
  update(events: readonly StationEvent[], changedFrom: SimTime): void {
    this.events = events;
    for (const [key, reading] of this.kept) if (reading.readAt >= changedFrom) this.kept.delete(key);
  }

  private at(stationId: string, time: SimTime): StationReading {
    if (this.shared !== null && time < this.sharedBefore) return this.shared.at(stationId, time);
    const key = `${stationId}@${time}`;
    const known = this.kept.get(key);
    if (known !== undefined) return known;
    const reading = readStation(this.events, stationId, time);
    if (this.kept.size >= MAX_KEPT) {
      const oldest = this.kept.keys().next();
      if (!oldest.done) this.kept.delete(oldest.value);
    }
    this.kept.set(key, reading);
    return reading;
  }

  async getStationReading(stationId: string, atSimTime: SimTime): Promise<StationReading> {
    return this.at(stationId, atSimTime);
  }

  /** The same readings as `readHistory` in core/sim: every grid time in the range, none left out. */
  async getReadingHistory(stationId: string, from: SimTime, to: SimTime): Promise<readonly StationReading[]> {
    const start = this.events.find((event) => event.type === "session_started")?.simTime ?? Infinity;
    const readings: StationReading[] = [];
    const first = Math.ceil(Math.max(from, start) / SIM_READ_GRID_MS) * SIM_READ_GRID_MS;
    for (let time = first; time <= to; time += SIM_READ_GRID_MS) readings.push(this.at(stationId, time));
    return readings;
  }
}
