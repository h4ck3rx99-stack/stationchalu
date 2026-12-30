import { caseIds, foldCase, type CaseView } from "../../core/case";
import { rebuildClock } from "../../core/sim";
import type { DiagnosedCause } from "../../core/diagnose";
import type { CaseClosedEvent, JobCard, SimClock, SimTime, StationEvent, StationReading } from "../../core/types";
import { coreEvents, type LogEvent, type NewLogEvent } from "./events";
import { HOME_STATION_ID } from "./scenario";
import { CachedTelemetry } from "./telemetry";

/**
 * What is worth keeping between requests of one session. Losing it costs time,
 * nothing else. Use it for one request at a time, and throw it away if events
 * that were added to a world could not be saved.
 */
export class SessionMemory {
  readonly telemetry = new CachedTelemetry([]);
  /** Rankings frozen at a past event, by case and seq. They can never change. */
  readonly rankings = new Map<string, readonly DiagnosedCause[]>();
  /** Job cards as they were written, by id. Their status is not kept here. */
  readonly jobCards = new Map<string, JobCard>();
}

/**
 * One session's log at one simulated time. New events are added here in memory
 * and written to the database together, or not at all.
 */
export class World {
  private readonly log: LogEvent[];
  private core: StationEvent[];
  private memo = new Map<string, unknown>();
  private readonly loaded: number;

  constructor(
    readonly sessionId: string,
    events: readonly LogEvent[],
    readonly now: SimTime,
    readonly serverNow: number,
    readonly memory: SessionMemory,
    private readonly telemetry: CachedTelemetry = memory.telemetry,
  ) {
    this.log = [...events];
    this.core = coreEvents(events);
    this.loaded = events.length;
    if (telemetry === memory.telemetry) telemetry.load(this.core);
  }

  get events(): readonly LogEvent[] {
    return this.log;
  }
  get coreEvents(): readonly StationEvent[] {
    return this.core;
  }
  get lastSeq(): number {
    return this.log.at(-1)?.seq ?? 0;
  }
  /** Events added since this world was loaded. */
  get added(): readonly LogEvent[] {
    return this.log.slice(this.loaded);
  }

  /** False while an event may still be dropped, so nothing about it may be remembered. */
  isSaved(seq: number): boolean {
    return !this.added.some((event) => event.seq === seq);
  }

  append(events: readonly NewLogEvent[]): void {
    if (events.length === 0) return;
    for (const event of events) this.log.push({ ...event, seq: this.lastSeq + 1 } as LogEvent);
    this.changed(Math.min(...events.map((event) => event.simTime)));
  }

  /** Drops everything after the first `length` events. */
  rollBack(length: number): void {
    const [first] = this.log.splice(Math.max(length, this.loaded));
    if (first !== undefined) this.changed(first.simTime);
  }

  private changed(from: SimTime): void {
    this.core = coreEvents(this.log);
    this.memo = new Map();
    this.telemetry.update(this.core, from);
  }

  /** Computes once until the log changes. */
  once<Value>(key: string, make: () => Value): Value {
    if (!this.memo.has(key)) this.memo.set(key, make());
    return this.memo.get(key) as Value;
  }

  get clock(): SimClock {
    return this.once("clock", () => rebuildClock(this.core));
  }

  /** All cases, oldest first. */
  get cases(): readonly CaseView[] {
    return this.once("cases", () => caseIds(this.core).map((id) => foldCase(this.core, id)));
  }
  /**
   * Every closing that the fold accepted, oldest first, also of cases that were
   * reopened since. Only a closing carries evidence, and only the gate makes one.
   */
  get closings(): readonly CaseClosedEvent[] {
    return this.once("closings", () =>
      this.cases
        .flatMap((view) => view.timeline.flatMap(({ event, accepted }) => (accepted && "evidence" in event ? [event] : [])))
        .sort((a, b) => a.seq - b.seq),
    );
  }
  get openCases(): readonly CaseView[] {
    return this.cases.filter((view) => view.state !== "CLOSED");
  }
  findCase(id: string): CaseView | undefined {
    return this.cases.find((view) => view.caseId === id);
  }

  reading(): Promise<StationReading> {
    return this.telemetry.getStationReading(HOME_STATION_ID, this.now);
  }
  readingAt(time: SimTime): Promise<StationReading> {
    return this.telemetry.getStationReading(HOME_STATION_ID, Math.min(time, this.now));
  }
  /** Every reading from `from` until `to`, unfiltered. */
  history(from: SimTime, to: SimTime = this.now): Promise<readonly StationReading[]> {
    return this.telemetry.getReadingHistory(HOME_STATION_ID, Math.max(0, from), Math.min(to, this.now));
  }

  /** This session as it was just before event `seq`, at that event's time. */
  before(seq: number): World {
    const event = this.log.find((each) => each.seq === seq);
    if (event === undefined) throw new RangeError(`No event ${seq}`);
    const events = this.log.filter((each) => each.seq < seq);
    const telemetry = new CachedTelemetry(coreEvents(events), this.telemetry, event.simTime);
    return new World(this.sessionId, events, event.simTime, this.serverNow, this.memory, telemetry);
  }
}
