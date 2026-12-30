import type { CauseId, SlotNumber, StationEvent } from "../../../core/types";
import { foldCase, reportFailure, transition, type CaseView, type Command, type FailureRoute, type NewEvent, type TransitionResult } from "../../../core/case";
import type { CommandBody } from "../../../core/case/transition";
import { DEFAULT_STATION_ID, readHistory } from "../../../core/sim";

export const STATION = DEFAULT_STATION_ID;
export const SESSION = "s1";
export const CASE = "case-1";
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;

type Loose<T> = T extends unknown ? Omit<T, "sessionId" | "simTime" | "actor"> : never;

/** A session: an event log plus a clock, driven the way the API will drive it. */
export class Session {
  events: StationEvent[] = [];
  now = 0;

  constructor(seed = "seed-a") {
    this.add({ type: "session_started", seed, serverTime: 0, speed: 1 });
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
  gate(caseId = CASE): TransitionResult {
    // Half a minute from before verification began, so the gate can explain a refusal at once.
    const from = Math.max(0, (this.view(caseId).verifyingSince ?? this.now) - 30 * SECOND);
    // The gate judges the latest 3 minutes, so 4 are enough however long it has been.
    const history = readHistory(this.events, STATION, Math.max(from, this.now - 4 * MINUTE), this.now);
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
