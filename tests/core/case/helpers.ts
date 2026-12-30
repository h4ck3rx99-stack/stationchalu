import { SLOT_NUMBERS, type CauseId, type SlotNumber, type StationEvent, type StationReading } from "../../../core/types";
import { foldCase, reportFailure, transition, type CaseView, type Command, type FailureRoute, type NewEvent, type TransitionResult } from "../../../core/case";
import type { CommandBody } from "../../../core/case/transition";
import { DEFAULT_STATION_ID, SIM_READ_GRID_MS, readHistory } from "../../../core/sim";

export const STATION = DEFAULT_STATION_ID;
export const SESSION = "s1";
export const CASE = "case-1";
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;

/**
 * What the gate gets for one reading time: the reading, one with no values, one
 * without the charge and status of any slot, or nothing at all.
 */
export type Loss = "none" | "blank" | "no charge" | "gone";

/** A number from 0 to 1 for a time and a seed, always the same for the same two. */
export function shareAt(readAt: number, seed: number): number {
  let t = Math.imul(readAt / SECOND + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

/** Loses one reading in four, half as blanks and half as gaps. */
export function quarterLost(seed: number, until = Infinity): (readAt: number) => Loss {
  return (readAt) => {
    if (readAt >= until) return "none";
    const share = shareAt(readAt, seed);
    return share < 0.125 ? "blank" : share < 0.25 ? "gone" : "none";
  };
}

/** A reading that arrived with no values: last seen before this one, everything unknown. */
export function blank(reading: StationReading): StationReading {
  const lastSeen = reading.readAt - SIM_READ_GRID_MS;
  return {
    ...reading, lastSeen, supplyVoltage: null, supplyPresent: null, networkUp: null,
    slots: Object.fromEntries(SLOT_NUMBERS.map((slot) => [slot, {
      ...reading.slots[slot], voltage: null, current: null, soc: null, batteryTemp: null,
      chargerTemp: null, status: null, errorCode: null, lastSeen,
    }])) as unknown as StationReading["slots"],
  };
}

function withoutCharge(reading: StationReading): StationReading {
  return {
    ...reading,
    slots: Object.fromEntries(SLOT_NUMBERS.map((slot) => [slot, { ...reading.slots[slot], soc: null, status: null }])) as unknown as StationReading["slots"],
  };
}

type Loose<T> = T extends unknown ? Omit<T, "sessionId" | "simTime" | "actor"> : never;

/** A session: an event log plus a clock, driven the way the API will drive it. */
export class Session {
  events: StationEvent[] = [];
  now = 0;
  /** Which readings get lost on their way to the gate. */
  loss: (readAt: number) => Loss = () => "none";
  /** How far back the gate gets readings. It judges the latest 3 minutes, so 4 are usually enough. */
  lookBack = 4 * MINUTE;

  constructor(seed = "seed-a") {
    this.add({ type: "session_started", seed, serverTime: 0, speed: 1 });
  }

  /** An independent copy, to try out what would happen next. */
  copy(): Session {
    const other = new Session();
    other.events = [...this.events];
    other.now = this.now;
    other.loss = this.loss;
    other.lookBack = this.lookBack;
    other.past = new Map(this.past);
    return other;
  }
  append(events: readonly NewEvent[]): void {
    for (const event of events) this.events.push({ ...event, seq: this.events.length + 1 } as StationEvent);
  }
  add(event: Loose<NewEvent>): void {
    this.append([{ ...event, sessionId: SESSION, simTime: this.now, actor: "simulator" } as NewEvent]);
  }
  wait(ms: number): this {
    this.now += ms;
    return this;
  }

  inject(causeId: CauseId, slot: SlotNumber | null, faultId = "f1"): void {
    this.add({ type: "fault_injected", stationId: STATION, causeId, slot, faultId });
  }
  repair(causeId: CauseId, slot: SlotNumber | null, faultId = "f1"): void {
    this.add({ type: "fault_repaired", stationId: STATION, causeId, slot, faultId });
  }
  place(slot: SlotNumber, id: string, soc: number | null = 40): void {
    this.add({ type: "battery_placed", stationId: STATION, slot, battery: { id, soc, inTest: true } });
  }
  retire(slot: SlotNumber | null, batteryId: string): void {
    this.add({ type: "battery_taken_out_of_service", stationId: STATION, slot, batteryId, reason: null });
  }
  remove(slot: SlotNumber, batteryId: string): void {
    this.add({ type: "battery_removed", stationId: STATION, slot, batteryId });
  }
  report(slots: SlotNumber[], caseId = CASE): void {
    this.append([{ type: "case_reported", actor: "partner", simTime: this.now, sessionId: SESSION, caseId,
      stationId: STATION, affectedSlots: slots, reportText: null, source: "partner" }]);
  }

  /** A later report, sent wherever the case rules send it. */
  reportAgain(slots: SlotNumber[], newCaseId = "case-new"): FailureRoute {
    const route = reportFailure(this.events, { sessionId: SESSION, stationId: STATION, slots,
      reportText: null, source: "driver", now: this.now, newCaseId });
    this.append(route.events);
    return route;
  }
  /** Diagnosed with no clear cause, then the partner taps "fixed". */
  tapFixed(): void {
    this.do({ type: "start_diagnosis" });
    this.do({ type: "act", causeId: null, route: "PARTNER_FIX" });
    this.do({ type: "partner_says_fixed", slot: null, note: null });
  }

  /** Rebuilt from the whole log, once per new event: the log only ever grows. */
  view(caseId = CASE): CaseView {
    if (this.cachedAt !== this.events.length) {
      this.cache.clear();
      this.cachedAt = this.events.length;
    }
    const view = this.cache.get(caseId) ?? foldCase(this.events, caseId);
    this.cache.set(caseId, view);
    return view;
  }
  private cache = new Map<string, CaseView>();
  private cachedAt = -1;

  try(body: CommandBody, caseId = CASE): TransitionResult {
    const result = transition(this.view(caseId), { ...body, now: this.now } as Command);
    if (result.ok) this.append(result.events);
    return result;
  }
  /** Runs a command that must be accepted. */
  do(body: CommandBody, caseId = CASE): Extract<TransitionResult, { ok: true }> {
    const result = this.try(body, caseId);
    if (!result.ok) throw new Error(`${body.type} refused: ${result.reason}`);
    return result;
  }
  /**
   * readHistory up to now. New events are never dated before now, so a reading
   * from before now can never change: each is computed once and kept.
   */
  private history(from: number): StationReading[] {
    const readings: StationReading[] = [];
    for (let at = Math.ceil(from / SIM_READ_GRID_MS) * SIM_READ_GRID_MS; at <= this.now; at += SIM_READ_GRID_MS) {
      const known = this.past.get(at);
      const reading = known ?? readHistory(this.events, STATION, at, at)[0];
      if (at < this.now) this.past.set(at, reading);
      readings.push(reading);
    }
    return readings;
  }
  private past = new Map<number, StationReading>();

  gate(caseId = CASE): TransitionResult {
    // Half a minute from before verification began, so the gate can explain a refusal at once.
    const from = Math.max(0, (this.view(caseId).verifyingSince ?? this.now) - 30 * SECOND);
    const history = this.history(Math.max(from, this.now - this.lookBack)).flatMap((reading) => {
      const loss = this.loss(reading.readAt);
      if (loss === "gone") return [];
      return [loss === "blank" ? blank(reading) : loss === "no charge" ? withoutCharge(reading) : reading];
    });
    return this.try({ type: "run_gate", history }, caseId);
  }
  /** Reported, diagnosed and handed to a technician for this cause. */
  toTechnician(causeId: CauseId | null, slots: SlotNumber[]): this {
    this.report(slots);
    this.do({ type: "start_diagnosis" });
    this.do({ type: "act", causeId, route: "TECHNICIAN" });
    this.do({ type: "assign_technician", technicianId: "tech-1", jobCardId: "job-1" });
    return this;
  }
}
