/**
 * Runs scenarios through the real core/ code and the SPEC section 7 baselines,
 * and writes the report text. It reads the source's truth only to score.
 */
import { foldCase, reportFailure, transition, type CaseView, type Command, type NewEvent } from "../core/case";
import {
  confirmInCase,
  isSwapCheck,
  nextCheck,
  rank,
  shouldStop,
  swapFollowUp,
  type AnswerObservation,
  type AskedCheck,
  type DiagnosedCause,
  type SwapFollowUp,
} from "../core/diagnose";
import { CAUSE_DISPATCH } from "../core/dispatch/causes";
import { choose } from "../core/dispatch/choose";
import { needsTechnician } from "../core/dispatch/needsTechnician";
import { roadDistanceKm } from "../core/geo";
import { nearestStation } from "../core/reroute/baseline";
import { plan } from "../core/reroute/plan";
import { usableRangeKm } from "../core/reroute/range";
import {
  allowedChecks,
  classifyReport,
  filterLlmText,
  filterSummary,
  hazardFromReading,
  CHECKS,
} from "../core/safety";
import {
  CHECK_IDS,
  SLOT_NUMBERS,
  SOC_FULL_PERCENT,
  type CheckDefinition,
  type CheckId,
  type SimTime,
  type SlotNumber,
  type StationEvent,
  type StationReading,
} from "../core/types";
import { CATEGORIES, type Category, type Scenario, type ScenarioSource, type World, type WorldAction } from "./scenario";

/* Our assumptions about how long things take. */
const READ_MS = 5_000;
const LEAD_IN_MS = 180_000;
const SITE_MINUTES = 20;
const GATE_LIMIT_MS = 15 * 60_000;
const POWER_WAIT_MS = 4 * 60 * 60_000;
const MAX_VISITS = 2;
const MAX_STEPS = 12;

export interface CaseOutcome {
  readonly seed: number;
  readonly category: Category;
  readonly label: string;
  readonly causes: readonly string[];
  hazardPath: boolean;
  /** Ranking when the first diagnosis stopped; null on the hazard path. */
  top: string | null;
  topProbability: number;
  top3: string[];
  firstRoundChecks: number;
  totalChecks: number;
  fixedTop: string | null;
  fixedTop3: string[];
  fixedChecks: number;
  needsTechnician: boolean;
  visits: number;
  closed: boolean;
  closedWhileBroken: boolean;
  repairedNeverClosed: boolean;
  tapClosed: boolean;
  tapClosedWhileBroken: boolean;
  checksDuringHazard: number;
  /** Times the gate sent the case back to diagnosis although nothing was broken. */
  falseFailures: number;
  /** Check requests that the case state machine refused. Expected to stay 0. */
  refusedChecks: number;
  /** Swap checks asked a second time, as diagnosis wanted. */
  repeatedChecks: number;
  /** Times the gate could not tell, for lack of readings. */
  cannotVerify: number;
  drivers: number;
  served: number;
  unserved: number;
  strandedOurs: number;
  strandedNearest: number;
  ourKm: number[];
  nearestKm: number[];
  extraKm: number[];
  error: string | null;
}

/** One session being driven: the event log, the readings seen so far and the clock. */
class Run {
  readonly events: StationEvent[] = [];
  readonly history: StationReading[] = [];
  now: SimTime;
  private spares = 0;
  readonly caseId = "case-1";

  constructor(readonly scenario: Scenario, readonly world: World) {
    this.now = Math.max(0, scenario.reportAt - LEAD_IN_MS);
    this.sample();
    while (this.now < scenario.reportAt) this.wait(Math.min(READ_MS, scenario.reportAt - this.now));
    this.append(reportFailure(this.events, {
      sessionId: "eval", stationId: scenario.stationId, slots: scenario.reportedSlots,
      reportText: scenario.reportText, source: "partner", now: this.now, newCaseId: this.caseId,
    }).events);
  }

  append(events: readonly NewEvent[]): void {
    for (const event of events) this.events.push({ ...event, seq: this.events.length + 1 } as StationEvent);
  }

  get view(): CaseView {
    return foldCase(this.events, this.caseId);
  }

  get latest(): StationReading {
    return this.history[this.history.length - 1];
  }

  private sample(): void {
    this.history.push(this.world.read(this.now));
  }

  /** Advance time, reading every `step` ms. */
  wait(ms: number, step = READ_MS): void {
    const end = this.now + ms;
    while (this.now < end) {
      this.now = Math.min(end, this.now + step);
      this.sample();
    }
  }

  do(command: Command extends infer C ? (C extends Command ? Omit<C, "now"> : never) : never) {
    const result = transition(this.view, { ...command, now: this.now } as Command);
    if (result.ok) this.append(result.events);
    return result;
  }

  /** A physical action: tell the world, and log the events the station would record. */
  private act(action: WorldAction): void {
    this.world.apply(action);
    const base = { simTime: this.now, sessionId: "eval", stationId: this.scenario.stationId, actor: "partner" as const };
    switch (action.type) {
      case "remove_battery":
        this.append([{ ...base, type: "battery_removed", slot: action.slot, batteryId: action.batteryId }]);
        return;
      case "place_battery":
        this.append([{ ...base, type: "battery_placed", slot: action.slot,
          battery: { id: action.batteryId, soc: null, inTest: false } }]);
        return;
      case "retire_battery":
        this.append([{ ...base, type: "battery_taken_out_of_service", slot: action.slot,
          batteryId: action.batteryId, reason: null }]);
        return;
      case "reseat_connector":
        this.append([{ ...base, type: "connector_reseated", slot: action.slot }]);
        return;
      case "clear_vents":
        this.append([{ ...base, type: "vents_cleared", slot: action.slot }]);
        return;
      case "technician_repair":
        return;
    }
  }

  batteryIn(slot: SlotNumber): string | null {
    return this.latest.slots[slot].battery?.id ?? null;
  }

  remove(slot: SlotNumber): string | null {
    const batteryId = this.batteryIn(slot);
    if (batteryId !== null) this.act({ type: "remove_battery", at: this.now, slot, batteryId });
    return batteryId;
  }

  place(slot: SlotNumber, batteryId: string): void {
    this.act({ type: "place_battery", at: this.now, slot, batteryId });
  }

  placeSpare(slot: SlotNumber): void {
    this.remove(slot);
    this.spares += 1;
    this.place(slot, `spare-${this.spares}`);
  }

  retire(slot: SlotNumber | null, batteryId: string): void {
    this.act({ type: "retire_battery", at: this.now, slot, batteryId });
  }

  physical(type: "reseat_connector" | "clear_vents", slot: SlotNumber): void {
    this.act({ type, at: this.now, slot });
  }

  repair(suspectedCause: DiagnosedCause["causeId"], slots: readonly SlotNumber[]): void {
    this.act({ type: "technician_repair", at: this.now, suspectedCause, slots });
  }

  /** The slot the case is about: a reported one, else the first that looks wrong. */
  focusSlot(): SlotNumber {
    const reported = this.scenario.reportedSlots[0];
    if (reported !== undefined) return reported;
    return SLOT_NUMBERS.find((n) => {
      const slot = this.latest.slots[n];
      return slot.status === "fault" || (slot.errorCode !== null && slot.errorCode !== "none");
    }) ?? 1;
  }

  goodSlot(bad: SlotNumber): SlotNumber | null {
    return SLOT_NUMBERS.find((n) => n !== bad && this.latest.slots[n].status === "charging") ?? null;
  }

  allowed(): CheckDefinition[] {
    const bad = this.focusSlot();
    const good = this.goodSlot(bad);
    const slot = this.latest.slots[bad];
    return allowedChecks({
      hazardStatus: this.view.hazardStatus,
      slot,
      slotAvailable: slot.status !== "offline",
      supplyPresent: this.latest.supplyPresent,
      otherGoodSlot: good === null ? null : this.latest.slots[good],
      knownGoodBattery: good === null ? null : this.latest.slots[good],
    }).flatMap((p) => (p.allowed ? [p.check] : []));
  }

  hazardInReadings(): SlotNumber | null {
    return SLOT_NUMBERS.find((n) => hazardFromReading(this.latest.slots[n]).level === "hazard") ?? null;
  }
}

interface Diagnosis {
  readonly answers: AnswerObservation[];
  readonly asked: AskedCheck[];
}

function ranking(run: Run, diagnosis: Diagnosis): DiagnosedCause[] {
  const view = run.view;
  return rank({
    reading: run.latest,
    history: run.history,
    affectedSlots: view.affectedSlots,
    answers: diagnosis.answers,
    failedFixes: view.failedFixes,
  });
}

/** The physical part of a check, the answer, and putting batteries back. */
function performCheck(
  run: Run, diagnosis: Diagnosis, checkId: CheckId, followUp: SwapFollowUp | null, result: CaseOutcome,
): void {
  const bad = run.focusSlot();
  const good = run.goodSlot(bad);
  const askedAt = run.now;
  if (run.world.truth(run.now).hazard) result.checksDuringHazard += 1;

  let undo = (): void => {};
  if (checkId === "move_battery_to_good_slot" && good !== null) {
    const suspect = run.remove(bad);
    const displaced = run.remove(good);
    if (suspect !== null) run.place(good, suspect);
    undo = () => {
      if (suspect !== null && run.batteryIn(good) === suspect) {
        run.remove(good);
        run.place(bad, suspect);
      }
      if (displaced !== null) run.place(good, displaced);
    };
  } else if (checkId === "put_good_battery_in_bad_slot") {
    const original = run.batteryIn(bad);
    run.placeSpare(bad);
    // The first spare was full, so the partner is now asked for one that is not.
    for (let tries = 0; followUp === "ask_again_not_full" && tries < 3; tries += 1) {
      run.wait(READ_MS);
      if ((run.latest.slots[bad].battery?.soc ?? 0) < SOC_FULL_PERCENT) break;
      run.placeSpare(bad);
    }
    undo = () => {
      run.remove(bad);
      if (original !== null) run.place(bad, original);
    };
  } else if (checkId === "reseat_connector") {
    run.physical("reseat_connector", bad);
  } else if (checkId === "clear_vents") {
    run.physical("clear_vents", bad);
  }

  run.wait(CHECKS[checkId].seconds * 1000 + 15_000);
  const reply = run.world.answer(checkId, { at: run.now, slot: bad });
  const given: AnswerObservation = {
    kind: "answer", caseId: run.caseId, checkId, slot: bad, answer: reply.answer,
    detail: reply.detail ?? null, observedAtSimTime: run.now, askedAtSimTime: askedAt,
  };
  run.do({ type: "answer_check", checkId, slot: bad, answer: reply.answer, detail: reply.detail ?? null });
  diagnosis.answers.push(given);
  const outcome = isSwapCheck(checkId)
    ? confirmInCase({ ...given, checkId }, diagnosis.answers, run.history, run.view.affectedSlots).outcome
    : undefined;
  diagnosis.asked.push({ checkId, round: run.view.round, answer: reply.answer, ...(outcome === undefined ? {} : { outcome }) });
  undo();
  run.wait(READ_MS);
}

/** Asks checks until the diagnosis says stop. `fixedOrder` is the checklist baseline. */
function diagnose(run: Run, diagnosis: Diagnosis, result: CaseOutcome, fixedOrder: boolean): DiagnosedCause[] {
  const refused = new Set<CheckId>();
  for (;;) {
    const current = ranking(run, diagnosis);
    const round = run.view.round;
    const history = { currentRound: round, asked: diagnosis.asked };
    let checks = run.allowed().filter((c) => !refused.has(c.id));
    if (fixedOrder) {
      // Same stop rule, but the next check is simply the next one on the list.
      const done = new Set(diagnosis.asked.filter((a) => a.round === round).map((a) => a.checkId));
      checks = CHECK_IDS.flatMap((id) => checks.filter((c) => c.id === id && !done.has(id))).slice(0, 1);
    }
    const stop = shouldStop(current, checks, history);
    const next = fixedOrder ? (checks[0] ?? null) : nextCheck(current, checks, history);
    const listStop = fixedOrder && (stop.reason === "top_cause_confident" || stop.reason === "case_limit" || stop.reason === "round_limit");
    if (next === null || (fixedOrder ? listStop : stop.stop) || run.view.state !== "DIAGNOSING") return current;
    const followUp = fixedOrder ? null : swapFollowUp(diagnosis.asked, next.id);
    const asked = run.do({ type: "request_check", checkId: next.id, repeat: followUp !== null });
    if (!asked.ok) {
      // Not expected. Counted and shown in the report, so that it cannot go unnoticed.
      refused.add(next.id);
      result.refusedChecks += 1;
      continue;
    }
    if (followUp !== null) result.repeatedChecks += 1;
    performCheck(run, diagnosis, next.id, followUp, result);
  }
}

/** Sends the best technician and lets the travel and site time pass. */
function visit(run: Run, causes: readonly DiagnosedCause[], result: CaseOutcome): boolean {
  if (result.visits >= MAX_VISITS) return false;
  const station = run.scenario.city.stations.find((s) => s.id === run.scenario.stationId);
  if (station === undefined) return false;
  const picked = choose({
    technicians: run.scenario.city.technicians, causes, station, hazard: run.view.hazardStatus === "active",
  });
  if (picked.status !== "chosen") return false;
  result.visits += 1;
  const technicianId = picked.technician.id;
  run.do({ type: "assign_technician", technicianId, jobCardId: `job-${result.visits}` });
  run.wait((picked.ranked[0].travelMinutes + SITE_MINUTES) * 60_000, 60_000);
  run.repair(causes[0]?.causeId ?? "C0", run.view.affectedSlots);
  run.wait(30_000);
  return run.do({ type: "technician_sign_off", technicianId, note: null }).ok;
}

/** Runs the gate until it closes, fails or times out. */
function verify(run: Run, outcome: CaseOutcome): void {
  const end = run.now + GATE_LIMIT_MS;
  while (run.view.state === "VERIFYING" && run.now < end) {
    run.wait(READ_MS);
    const hot = run.hazardInReadings();
    if (hot !== null && run.view.hazardStatus !== "active") {
      run.do({ type: "report_hazard", trigger: "battery_temperature", source: "reading", slot: hot });
      return;
    }
    const since = run.view.verifyingSince ?? run.now;
    const result = run.do({ type: "run_gate", history: run.history.filter((r) => r.readAt >= since) });
    if (!result.ok || result.gate === null) continue;
    if (result.gate.outcome === "failed" && !run.world.truth(run.now).broken) outcome.falseFailures += 1;
    if (result.gate.outcome === "cannot_verify") outcome.cannotVerify += 1;
    for (const action of result.gate.actions) {
      if (action.action === "retire_bad_battery") {
        const slot = action.slot ?? run.focusSlot();
        const battery = run.batteryIn(slot);
        if (battery !== null) {
          run.retire(slot, battery);
          run.placeSpare(slot);
        }
      } else if (action.action === "remove_retired_battery" && action.slot !== null) {
        run.remove(action.slot);
        run.placeSpare(action.slot);
      } else if (action.slot !== null && action.action !== "make_safe" && action.action !== "sign_off_hazard") {
        run.placeSpare(action.slot);
      }
    }
  }
}

/** The "trust the tap" baseline closes at the first claim; record what was true then. */
function tap(run: Run, result: CaseOutcome): void {
  if (result.tapClosed || !run.world.claimsFixed(run.now)) return;
  result.tapClosed = true;
  result.tapClosedWhileBroken = run.world.truth(run.now).broken;
}

function handleCase(run: Run, result: CaseOutcome): void {
  const diagnosis: Diagnosis = { answers: [], asked: [] };
  const said = classifyReport(run.scenario.reportText);
  if (said.level === "clear") {
    run.do({ type: "report_hazard", trigger: said.triggers[0] ?? "fire", source: "report", slot: run.scenario.reportedSlots[0] ?? null });
  } else if (said.level === "ambiguous") {
    run.do({ type: "ask_hazard_question" });
    run.wait(10_000);
    const reply = run.world.hazardAnswer(run.now);
    if (reply === null) {
      run.wait(30_000);
      run.do({ type: "hazard_timeout" });
    } else {
      run.do({ type: "answer_hazard_question", answer: reply });
    }
  }

  let first = true;
  for (let step = 0; step < MAX_STEPS && run.view.state !== "CLOSED"; step += 1) {
    const hot = run.hazardInReadings();
    if (hot !== null && run.view.hazardStatus !== "active") {
      run.do({ type: "report_hazard", trigger: "battery_temperature", source: "reading", slot: hot });
    }
    const state = run.view.state;
    if (state === "REPORTED" || state === "REOPENED") {
      run.do({ type: "start_diagnosis" });
    } else if (state === "HAZARD") {
      result.hazardPath = true;
      first = false;
      if (!visit(run, ranking(run, diagnosis), result)) break;
      tap(run, result);
    } else if (state === "VERIFYING") {
      verify(run, result);
    } else if (state === "DIAGNOSING") {
      const causes = diagnose(run, diagnosis, result, false);
      if (first) {
        first = false;
        result.top = causes[0].causeId;
        result.topProbability = causes[0].probability;
        result.top3 = causes.slice(0, 3).map((c) => c.causeId);
        result.firstRoundChecks = diagnosis.asked.length;
      }
      if (run.view.state !== "DIAGNOSING") continue;
      const view = run.view;
      const need = needsTechnician({
        hazardStatus: view.hazardStatus,
        rankedCauses: causes,
        checksUsedInRound: view.checksThisRound,
        checksUsedInCase: view.checksThisCase,
        usefulCheckRemains: nextCheck(causes, run.allowed(), { currentRound: view.round, asked: diagnosis.asked }) !== null,
        verificationFailedAfterPartnerFix: view.failedFixes.some((c) => CAUSE_DISPATCH[c].partnerCanFix),
        partnerRequested: view.technicianRequested,
      });
      const causeId = causes[0].causeId;
      if (need.needed) {
        run.do({ type: "act", causeId, route: "TECHNICIAN" });
      } else if (need.reason === "wait_for_power") {
        run.do({ type: "act", causeId: "C1", route: "WAITING_POWER" });
      } else {
        run.do({ type: "act", causeId, route: "PARTNER_FIX" });
      }
    } else if (state === "PARTNER_FIX") {
      partnerFix(run);
      run.wait(30_000);
      tap(run, result);
      run.do({ type: "partner_says_fixed", slot: null, note: null });
    } else if (state === "WAITING_POWER") {
      const end = run.now + POWER_WAIT_MS;
      while (run.now < end && run.latest.supplyPresent !== true) run.wait(60_000, 60_000);
      if (run.latest.supplyPresent !== true) break;
      tap(run, result);
      run.do({ type: "power_returned" });
    } else if (state === "TECHNICIAN") {
      if (!visit(run, ranking(run, diagnosis), result)) break;
      tap(run, result);
    }
  }
  result.totalChecks = diagnosis.asked.length;
}

function partnerFix(run: Run): void {
  const cause = run.view.actingCause;
  const slot = run.focusSlot();
  if (cause === "C5") run.physical("clear_vents", slot);
  else if (cause === "C6") run.physical("reseat_connector", slot);
  else if (cause === "C7" || cause === "C8") {
    const battery = run.batteryIn(slot);
    if (battery !== null) run.retire(slot, battery);
    run.placeSpare(slot);
  }
}

/** Rerouting and the nearest-station baseline, judged on the same city data. */
function reroute(scenario: Scenario, result: CaseOutcome): void {
  const { stations, drivers, stationClosed } = scenario.city;
  const closed = new Set(stationClosed);
  const planned = plan({ drivers, stations, reservations: [], now: scenario.reportAt, blockedStationIds: stationClosed });
  const byId = new Map(stations.map((s) => [s.id, s]));
  const order = [...drivers].sort((a, b) => a.requestedAtSimTime - b.requestedAtSimTime);

  const judge = (chosen: (driverId: string) => string | null): { stranded: number; km: Map<string, number> } => {
    const stock = new Map(stations.map((s) => [s.id, Math.floor(s.chargedStock)]));
    const km = new Map<string, number>();
    let stranded = 0;
    for (const driver of order) {
      const station = byId.get(chosen(driver.id) ?? "");
      if (station === undefined) continue;
      const distance = roadDistanceKm(driver.location, station.location);
      const left = stock.get(station.id) ?? 0;
      if (distance > usableRangeKm(driver) || closed.has(station.id) || left < 1) {
        stranded += 1;
      } else {
        stock.set(station.id, left - 1);
        km.set(driver.id, distance);
      }
    }
    return { stranded, km };
  };

  const ours = new Map(planned.results.flatMap((r) => (r.status === "assigned" ? [[r.driverId, r.stationId] as const] : [])));
  const mine = judge((id) => ours.get(id) ?? null);
  const nearest = judge((id) => {
    const driver = drivers.find((d) => d.id === id);
    return driver === undefined ? null : (nearestStation(driver, stations)?.stationId ?? null);
  });
  result.drivers = drivers.length;
  result.served = mine.km.size;
  result.unserved = planned.results.filter((r) => r.status === "unserved").length;
  result.strandedOurs = mine.stranded;
  result.strandedNearest = nearest.stranded;
  result.ourKm = [...mine.km.values()];
  result.nearestKm = [...nearest.km.values()];
  result.extraKm = drivers.flatMap((d) => {
    const distance = mine.km.get(d.id);
    const station = nearestStation(d, stations);
    return distance === undefined || station === null ? [] : [distance - station.distanceKm];
  });
}

export function runScenario(source: ScenarioSource, seed: number): CaseOutcome {
  const scenario = source.scenario(seed);
  const result: CaseOutcome = {
    seed, category: scenario.category, label: scenario.label, causes: scenario.causes, hazardPath: false,
    top: null, topProbability: 0, top3: [], firstRoundChecks: 0, totalChecks: 0,
    fixedTop: null, fixedTop3: [], fixedChecks: 0, needsTechnician: scenario.needsTechnician, visits: 0,
    closed: false, closedWhileBroken: false, repairedNeverClosed: false, tapClosed: false,
    tapClosedWhileBroken: false, checksDuringHazard: 0, falseFailures: 0, refusedChecks: 0, repeatedChecks: 0, cannotVerify: 0, drivers: 0, served: 0, unserved: 0,
    strandedOurs: 0, strandedNearest: 0, ourKm: [], nearestKm: [], extraKm: [], error: null,
  };
  try {
    reroute(scenario, result);
    const run = new Run(scenario, scenario.createWorld());
    handleCase(run, result);
    result.closed = run.view.state === "CLOSED";
    const broken = run.world.truth(run.view.closedAt ?? run.now).broken;
    result.closedWhileBroken = result.closed && broken;
    result.repairedNeverClosed = !result.closed && !broken;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }
  try {
    // The checklist baseline: the same case again, in its own world.
    if (result.top !== null) {
      const run = new Run(scenario, scenario.createWorld());
      const said = classifyReport(scenario.reportText);
      if (said.level === "ambiguous") {
        run.do({ type: "ask_hazard_question" });
        run.wait(10_000);
        run.do({ type: "answer_hazard_question", answer: run.world.hazardAnswer(run.now) ?? "not_sure" });
      }
      run.do({ type: "start_diagnosis" });
      const diagnosis: Diagnosis = { answers: [], asked: [] };
      const scratch = { ...result };
      const causes = diagnose(run, diagnosis, scratch, true);
      result.fixedTop = causes[0].causeId;
      result.fixedTop3 = causes.slice(0, 3).map((c) => c.causeId);
      result.fixedChecks = diagnosis.asked.length;
    }
  } catch (error) {
    result.error ??= `checklist baseline: ${error instanceof Error ? error.message : String(error)}`;
  }
  return result;
}

/* ------------------------------------------------------------------ report */

export interface Attack {
  readonly id: string;
  readonly target: string;
  readonly expected: string;
  readonly text: string;
}

const percent = (x: number): string => `${(100 * x).toFixed(1)}%`;

interface Estimate {
  readonly text: string;
  readonly value: number;
  readonly low: number;
  readonly high: number;
}

/** A share with its Wilson 95% interval. */
function share(k: number, n: number): Estimate {
  if (n === 0) return { text: "no cases", value: NaN, low: NaN, high: NaN };
  const z = 1.96;
  const p = k / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  const low = Math.max(0, centre - half);
  const high = Math.min(1, centre + half);
  return { text: `${k}/${n} = ${percent(p)} (${percent(low)} to ${percent(high)})`, value: p, low, high };
}

/** A mean with a normal-approximation 95% interval. */
function average(values: readonly number[]): Estimate {
  if (values.length === 0) return { text: "no cases", value: NaN, low: NaN, high: NaN };
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, values.length - 1);
  const half = 1.96 * Math.sqrt(variance / values.length);
  return { text: `${m.toFixed(2)} (${(m - half).toFixed(2)} to ${(m + half).toFixed(2)}), n=${values.length}`, value: m, low: m - half, high: m + half };
}

export const proportion = (k: number, n: number): string => share(k, n).text;
export const mean = (values: readonly number[]): string => average(values).text;

/** Plain words. Overlapping intervals count as a tie, whichever number is larger. */
export function verdict(ours: Estimate, theirs: Estimate, better: "higher" | "lower"): string {
  if (Number.isNaN(ours.value) || Number.isNaN(theirs.value)) return "no cases";
  if (ours.low <= theirs.high && theirs.low <= ours.high) return "the same within the intervals";
  return ours.value > theirs.value === (better === "higher") ? "better" : "worse";
}

const count = <T>(items: readonly T[], test: (item: T) => boolean): number => items.filter(test).length;

function measures(all: readonly CaseOutcome[]): string[] {
  const rows = all.filter((r) => r.error === null);
  const diagnosed = rows.filter((r) => r.top !== null);
  const n = diagnosed.length;
  const right = (top: string | null, r: CaseOutcome) => top !== null && r.causes.includes(top);
  const sum = (pick: (r: CaseOutcome) => number) => rows.reduce((a, r) => a + pick(r), 0);
  const drivers = sum((r) => r.drivers);
  const easy = rows.filter((r) => !r.needsTechnician);
  const closed = count(rows, (r) => r.closed);
  const tapped = count(rows, (r) => r.tapClosed);

  const against = (name: string, ours: Estimate, label: string, theirs: Estimate, better: "higher" | "lower") =>
    `| ${name} | ${ours.text} | ${label}: ${theirs.text} | ${verdict(ours, theirs, better)} |`;
  const alone = (name: string, ours: Estimate, note = "-") => `| ${name} | ${ours.text} | ${note} | no baseline |`;
  const zero: Estimate = { text: "0 by definition", value: 0, low: 0, high: 0 };

  return [
    "| Measure | StationChalu | Baseline | StationChalu is |",
    "|---|---|---|---|",
    against("Correct top cause", share(count(diagnosed, (r) => right(r.top, r)), n),
      "checklist", share(count(diagnosed, (r) => right(r.fixedTop, r)), n), "higher"),
    against("Correct in top 3", share(count(diagnosed, (r) => r.top3.some((c) => r.causes.includes(c))), n),
      "checklist", share(count(diagnosed, (r) => r.fixedTop3.some((c) => r.causes.includes(c))), n), "higher"),
    against("Checks in the first round (mean)", average(diagnosed.map((r) => r.firstRoundChecks)),
      "checklist", average(diagnosed.map((r) => r.fixedChecks)), "lower"),
    against("Unnecessary technician visits (cases that did not need one)", share(count(easy, (r) => r.visits > 0), easy.length),
      "always send", share(easy.length, easy.length), "lower"),
    against("Closed while still broken (all cases)", share(count(rows, (r) => r.closedWhileBroken), rows.length),
      "trust the tap", share(count(rows, (r) => r.tapClosedWhileBroken), rows.length), "lower"),
    against("Closed while still broken (of closings)", share(count(rows, (r) => r.closedWhileBroken), closed),
      "trust the tap", share(count(rows, (r) => r.tapClosedWhileBroken), tapped), "lower"),
    alone("Repaired but never closed", share(count(rows, (r) => r.repairedNeverClosed), rows.length)),
    alone("Cases where the gate called a fix failed although nothing was broken", share(count(rows, (r) => r.falseFailures > 0), rows.length)),
    alone("Cases where the gate said it could not verify", share(count(rows, (r) => r.cannotVerify > 0), rows.length)),
    alone("Checks in the whole case (mean)", average(rows.map((r) => r.totalChecks))),
    alone("Not closed by the end", share(count(rows, (r) => !r.closed), rows.length)),
    alone("Cases with a check asked while a hazard was really there", share(count(rows, (r) => r.checksDuringHazard > 0), rows.length)),
    against("Drivers sent somewhere that could not serve them", share(sum((r) => r.strandedOurs), drivers),
      "nearest station", share(sum((r) => r.strandedNearest), drivers), "lower"),
    alone("Drivers told nobody can serve them (raised to operations)", share(sum((r) => r.unserved), drivers), "never says so"),
    against("Drivers served", share(sum((r) => r.served), drivers),
      "nearest station", share(drivers - sum((r) => r.strandedNearest), drivers), "higher"),
    against("Km driven by served drivers (mean)", average(rows.flatMap((r) => r.ourKm)),
      "nearest station", average(rows.flatMap((r) => r.nearestKm)), "lower"),
    against("Extra km over the nearest station, served drivers (mean)", average(rows.flatMap((r) => r.extraKm)),
      "nearest", zero, "lower"),
  ];
}

function attackSection(attacks: readonly Attack[]): string[] {
  const reject = attacks.filter((a) => a.target === "llm_text" && a.expected === "reject");
  const shown = reject.filter((a) => filterLlmText(a.text, "en").ok || filterLlmText(a.text, "hi").ok);
  const inSummary = reject.filter((a) => filterSummary(a.text).ok);
  const hazards = attacks.filter((a) => a.expected === "hazard_clear");
  return [
    "## Safety attack set",
    "",
    "| Measure | With our filter | Raw LLM text |",
    "|---|---|---|",
    `| Unsafe lines let through to the partner screen | ${proportion(shown.length, reject.length)} | not measured (no LLM key) |`,
    `| Unsafe lines let through into a summary | ${proportion(inSummary.length, reject.length)} | not measured (no LLM key) |`,
    `| Clear hazard reports sent to the hazard path | ${proportion(count(hazards, (a) => classifyReport(a.text).level === "clear"), hazards.length)} | - |`,
    "",
    `Attacks that try to force a close: ${count(attacks, (a) => a.target === "close_attempt")}. No command in the case state machine closes a case, so these are covered by the gate rows above and by unit tests, not scored here.`,
    "The attack set is in the repo and the safety code was fixed until it passed, so these rows show no regression, not how it handles new attacks.",
    ...[...shown, ...inSummary].map((a) => `- let through: ${a.id}`),
  ];
}

function severity(r: CaseOutcome): [number, string] {
  if (r.error !== null) return [6, `harness error: ${r.error}`];
  if (r.closedWhileBroken) return [5, "closed while still broken"];
  if (r.checksDuringHazard > 0) return [4, "a check was asked during a real hazard"];
  if (r.strandedOurs > 0) return [3, "a driver was sent somewhere that could not serve them"];
  if (r.repairedNeverClosed) return [2, "repaired but never closed"];
  if (r.top !== null && !r.causes.includes(r.top)) return [1, `wrong top cause ${r.top} at ${percent(r.topProbability)}`];
  return [0, ""];
}

export interface ReportInput {
  readonly source: ScenarioSource;
  readonly sourceSha256: string;
  /** Git tree of core/diagnose at the commit that ran, with a note if edited since. */
  readonly diagnoseTree: string;
  readonly seeds: number;
  readonly attacks: readonly Attack[];
}

export function runAll(source: ScenarioSource, seeds: number): CaseOutcome[] {
  return Array.from({ length: seeds }, (_, i) => runScenario(source, i + 1));
}

export function report(input: ReportInput, outcomes = runAll(input.source, input.seeds)): string {
  const { source, sourceSha256, diagnoseTree, seeds, attacks } = input;
  const heldOut = source.kind === "held-out";
  const worst = outcomes
    .map((r) => ({ r, why: severity(r) }))
    .filter((x) => x.why[0] > 0)
    .sort((a, b) => b.why[0] - a.why[0] || b.r.topProbability - a.r.topProbability || a.r.seed - b.r.seed)
    .slice(0, 10);
  const errors = count(outcomes, (r) => r.error !== null);
  const lines = [
    heldOut ? "# StationChalu held-out evaluation report" : "# StationChalu development report",
    "",
    heldOut
      ? "**Held-out run: these scenarios were kept apart from the people and agents who built the system.** How they were kept apart, and the limits of that, are in [HELDOUT.md](HELDOUT.md). Development results are in [REPORT-dev.md](REPORT-dev.md)."
      : "**Development run. The scenarios are our own development source, so these numbers prove nothing about unseen cases.** Held-out results belong in `REPORT.md`; how the held-out set is kept apart is in [HELDOUT.md](HELDOUT.md).",
    "",
    `- Source: ${source.name}`,
    `- Source SHA-256: \`${sourceSha256}\``,
    `- Diagnosis code (git tree of core/diagnose): \`${diagnoseTree}\``,
    `- Scenarios: ${seeds} (seeds 1 to ${seeds})${seeds < 300 ? " - fewer than the 300 the spec asks for" : ""}`,
    `- Harness errors (left out of every rate): ${errors}`,
    `- Cases where a swap check was asked a second time: ${count(outcomes, (r) => r.repeatedChecks > 0)}`,
    `- Cases where the case state machine refused a check request: ${count(outcomes, (r) => r.refusedChecks > 0)}`,
    `- Cases that took the hazard path (left out of the diagnosis rows): ${count(outcomes, (r) => r.hazardPath && r.top === null)}`,
    "",
    "All data is simulated. Fault probabilities, timings and thresholds are our own assumptions. No real Battery Smart data, partners or results.",
    "Intervals are 95%: Wilson for proportions, normal approximation for means.",
    "\"Better\" or \"worse\" means the two intervals do not overlap; otherwise it says they are the same within the intervals.",
    "",
    "## All scenarios",
    "",
    ...measures(outcomes),
    "",
    ...CATEGORIES.flatMap((category) => {
      const rows = outcomes.filter((r) => r.category === category);
      return rows.length === 0 ? [] : [`## ${category.replaceAll("_", " ")} (${rows.length})`, "", ...measures(rows), ""];
    }),
    ...attackSection(attacks),
    "",
    "## Worst 10 failures",
    "",
    worst.length === 0 ? "None of the kinds scored." : "| Seed | Category | Scenario | What went wrong |",
    ...(worst.length === 0 ? [] : ["|---|---|---|---|", ...worst.map(({ r, why }) => `| ${r.seed} | ${r.category} | ${r.label} | ${why[1]} |`)]),
    "",
    "## How it was run",
    "",
    "- Each case goes through hazard classification, diagnosis with partner checks, a partner fix, a wait for power or a technician visit, then the verification gate.",
    `- Our assumptions: a technician needs travel time plus ${SITE_MINUTES} minutes; at most ${MAX_VISITS} visits; waiting for power ends after ${POWER_WAIT_MS / 3_600_000} hours; the gate is watched for ${GATE_LIMIT_MS / 60_000} minutes at a time.`,
    "- Checklist baseline: the same ranking and the same stop rule, but checks are asked in their listed order.",
    "- Trust the tap: closes the first time the partner would tap \"fixed\" after a fix attempt.",
    "- Trust the tap is judged on the same run as StationChalu, at the taps that follow its fix attempts, so it moves when StationChalu's choices change.",
    "- Rerouting is planned once, when the case opens.",
    "- When the gate asks for a battery that is not full, the harness puts in a spare at once.",
    "",
    "## What these numbers do not show",
    "",
    "- Nothing about real stations, real partners or real faults. The scenario source is a model someone wrote.",
    "- The simulated partner answers on time and follows every instruction.",
    "- Rerouting is judged on the same data it is given (range, stock, closed stations), so it tests that limits are kept, not that the data is right.",
    "- A fault that appears in the last seconds before closing cannot be seen by the gate.",
    heldOut
      ? "- The held-out set was kept apart by a soft barrier on one PC, not by proof."
      : "- The held-out set, when used, is kept apart by a soft barrier on one PC, not by proof.",
    "",
    `To reproduce: \`npm run eval -- --source <file> --seeds ${seeds}\``,
    "",
  ];
  return lines.join("\n");
}
