import type { NewEvent } from "../../core/case";
import type { SwapCheckId, SwapOutcome } from "../../core/diagnose";
import type { StationEvent } from "../../core/types";
import type { EventRow } from "../db";

/**
 * `core/types.ts` has no event for a technician reaching the station, or for how
 * a battery-swap answer compared with the readings, so the engine adds its own.
 * `core/` never sees them: use `coreEvents`.
 */
export interface TechnicianArrivedEvent {
  readonly type: "technician_arrived";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "technician";
  readonly sessionId: string;
  readonly caseId: string;
  readonly technicianId: string;
  readonly jobCardId: string;
}

/** Written once, right after a swap answer: what diagnosis made of it. */
export interface SwapComparedEvent {
  readonly type: "swap_compared";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "system";
  readonly sessionId: string;
  readonly caseId: string;
  readonly checkId: SwapCheckId;
  /** The check_answered event this is about. */
  readonly answerSeq: number;
  readonly outcome: SwapOutcome;
}

type EngineEvent = TechnicianArrivedEvent | SwapComparedEvent;
export type LogEvent = StationEvent | EngineEvent;
/** An event before the log gives it a `seq`. */
export type NewLogEvent = NewEvent | Omit<TechnicianArrivedEvent, "seq"> | Omit<SwapComparedEvent, "seq">;

export function coreEvents(events: readonly LogEvent[]): StationEvent[] {
  return events.filter((event) => event.type !== "technician_arrived" && event.type !== "swap_compared");
}

export function toRow(event: LogEvent, serverTime: number): EventRow {
  const payload: Record<string, unknown> = { ...event };
  for (const column of ["seq", "simTime", "type", "sessionId"]) delete payload[column];
  return { seq: event.seq, simTime: event.simTime, serverTime, type: event.type, payload };
}

/** Rows are written only by `toRow`, so their shape is known. Columns win over the payload. */
export function fromRow(row: EventRow, sessionId: string): LogEvent {
  return { ...row.payload, seq: row.seq, simTime: row.simTime, type: row.type, sessionId } as unknown as LogEvent;
}
