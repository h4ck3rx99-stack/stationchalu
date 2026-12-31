import type { NewEvent } from "../../core/case";
import type { SwapCheckId, SwapOutcome } from "../../core/diagnose";
import type { PowerAnswer } from "../../core/safety";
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

/** A question about the power was sent to the partner, during a wait for power. */
export interface PowerQuestionAskedEvent {
  readonly type: "power_question_asked";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "system";
  readonly sessionId: string;
  readonly caseId: string;
  /** Server time, because a person answers in real time whatever the speed of the clock. */
  readonly deadlineServerTime: number;
  /** `unconfirmed`: the readings show no supply, but nobody has said that the area is dark too. */
  readonly why: "silent" | "unconfirmed";
  /** Whether it is back, or whether the neighbours have it. Absent in older logs: whether it is back. */
  readonly about?: PowerTopic;
}

export type PowerTopic = "power" | "neighbours";

/** The partner did something while we waited for an answer, so they are there and get the whole time again. */
export interface PartnerSeenEvent {
  readonly type: "partner_seen";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "partner";
  readonly sessionId: string;
  readonly caseId: string;
  readonly deadlineServerTime: number;
}

/**
 * A screen that was paused or hidden shows the open message again, so it gets
 * its whole time. It says nothing about whether the partner is there.
 */
export interface MessageShownAgainEvent {
  readonly type: "message_shown_again";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "system";
  readonly sessionId: string;
  readonly caseId: string;
  readonly deadlineServerTime: number;
}

/** The partner has until then to answer the open check: the station is silent, so nothing else would go on. */
export interface CheckMessageEvent {
  readonly type: "check_message";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "system";
  readonly sessionId: string;
  readonly caseId: string;
  readonly message: 1 | 2;
  readonly deadlineServerTime: number;
}

/** `withdrawn`: a danger or new readings came first, so it says nothing about the partner. */
export type PowerQuestionOutcome = PowerAnswer | "unanswered" | "withdrawn";

export interface PowerQuestionClosedEvent {
  readonly type: "power_question_closed";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "partner" | "system";
  readonly sessionId: string;
  readonly caseId: string;
  readonly outcome: PowerQuestionOutcome;
  /** What had been asked. Absent in older logs: whether the power is back. */
  readonly about?: PowerTopic;
  /** What the partner typed, if they typed the answer. */
  readonly text: string | null;
}

/**
 * "Yes" or "Not sure" to a danger question whose danger had been signed off
 * before the answer arrived. For the record only: it changes nothing.
 */
export interface LateDangerAnswerEvent {
  readonly type: "late_danger_answer";
  readonly seq: number;
  readonly simTime: number;
  readonly actor: "partner";
  readonly sessionId: string;
  readonly caseId: string;
  readonly questionId: string;
  readonly answer: string;
}

type EngineEvent = LateDangerAnswerEvent | TechnicianArrivedEvent | SwapComparedEvent | PowerQuestionAskedEvent | PowerQuestionClosedEvent | PartnerSeenEvent | MessageShownAgainEvent | CheckMessageEvent;
type WithoutSeq<T> = T extends unknown ? Omit<T, "seq"> : never;
export type LogEvent = StationEvent | EngineEvent;
/** An event before the log gives it a `seq`. */
export type NewLogEvent = NewEvent | WithoutSeq<EngineEvent>;

const ENGINE_TYPES: ReadonlySet<string> = new Set<EngineEvent["type"]>([
  "late_danger_answer", "technician_arrived", "swap_compared", "power_question_asked", "power_question_closed", "partner_seen", "message_shown_again", "check_message",
]);

export function coreEvents(events: readonly LogEvent[]): StationEvent[] {
  return events.filter((event): event is StationEvent => !ENGINE_TYPES.has(event.type));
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
