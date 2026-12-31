import { SIM_READ_GRID_MS, readStation } from "../../core/sim";
import type { SimTime, StationEvent, StationReading, TelemetrySource } from "../../core/types";

/** More than a gate window plus the longest diagnosis history at 5 s, so nothing is computed twice in a poll. */
const MAX_KEPT = 3_000;

/**
 * What the simulator reacts to. The rest of a log, such as reports and checks,
 * changes no reading, but would be replayed for every single one.
 */
const STATION_EVENTS: readonly StationEvent["type"][] = [
  "session_started",
  "fault_injected",
  "fault_repaired",
  "battery_placed",
  "battery_removed",
  "battery_taken_out_of_service",
  "connector_reseated",
  "vents_cleared",
];
const changesStation = (event: StationEvent): boolean => STATION_EVENTS.includes(event.type);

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
    this.events = events.filter(changesStation);
  }

  /**
   * Call with the whole log whenever it has grown, or lost events at its end.
   * Readings from before the first difference are kept.
   */
  update(events: readonly StationEvent[]): void {
    const before = this.events;
    this.events = events.filter(changesStation);
    const same = Math.min(before.length, this.events.length);
    const changed = [...before.slice(same), ...this.events.slice(same)].map((event) => event.simTime);
    const from = Math.min(Infinity, ...changed);
    for (const [key, reading] of this.kept) if (reading.readAt >= from) this.kept.delete(key);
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
