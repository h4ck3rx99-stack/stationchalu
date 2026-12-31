import { expect, it } from "vitest";
import { CAUSE_IDS, CHECK_IDS, SLOT_NUMBERS, THRESHOLDS, type CauseId, type SlotNumber } from "../../../core/types";
import { caseIds } from "../../../core/case";
import type { CommandBody } from "../../../core/case/transition";
import type { GateAction } from "../../../core/verify";
import { SIM_READ_GRID_MS, readStation } from "../../../core/sim";
import { buildWorld } from "../../../core/sim/world";
import { finishEveryCase } from "./finish";
import { CASE, MINUTE, SECOND, STATION, Session, quarterLost } from "./helpers";

/** Small seeded generator (mulberry32), so a failure can be repeated from its run number. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BATTERIES = ["sim-battery-01", "sim-battery-03", "sim-battery-05", "sim-battery-spare", "new-1", "new-2"];
const STATION_WIDE: CauseId[] = ["C1", "C2", "C3", "C10"];
const REPORTED_SLOTS = [1, 3, 5] as const;
/** A fault needs this long to show in the readings: a charger or battery heats up slowly. */
const SHOWS_AFTER_MS = MINUTE;

interface Fault {
  readonly id: string;
  readonly causeId: CauseId;
  readonly slot: SlotNumber | null;
}

export interface Played {
  /** Cause of the first fault, once per closing. */
  readonly closed: CauseId[];
  readonly twoCases: boolean;
  readonly reopened: boolean;
  /** Open cases that had to close in a LIVE check. */
  readonly finished: number;
  /** Kinds of action that had to be followed on the way. */
  readonly actions: readonly GateAction["action"][];
}

/** On which steps to check that a repaired station can close all its cases. */
export type LiveCheck = "one random step" | "every step";

/** `lossy` loses one reading in four, for the whole history and 2 minutes into each LIVE check. */
export function play(run: number, live: LiveCheck = "one random step", lossy = false): Played {
  const next = random(run);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const s = new Session(`seed-${run}`);
  if (lossy) s.loss = quarterLost(run);
  const faults: Fault[] = [];
  const trace: string[] = [];
  const fail = (why: string): never => {
    throw new Error(`run ${run}: ${why}: ${trace.join(" > ")}`);
  };

  const breakSomething = (): Fault => {
    const world = buildWorld(s.events, STATION, s.now);
    const causeId = pick(CAUSE_IDS);
    const at = pick(REPORTED_SLOTS);
    // A battery fault needs a battery; fall back to the charger if the slot is empty.
    const possible = world.slots[at] === null && ["C7", "C8", "C9"].includes(causeId) ? "C4" : causeId;
    const fault: Fault = {
      id: `f${faults.length + 1}`, causeId: possible, slot: STATION_WIDE.includes(possible) ? null : at,
    };
    faults.push(fault);
    s.inject(fault.causeId, fault.slot, fault.id);
    trace.push(`break ${fault.causeId} on ${fault.slot}`);
    return fault;
  };

  /**
   * What each case has been told about, kept separately from the code under
   * test. A report with no slot means the whole station, for good.
   */
  /** Batteries moved while case 1 was closed. A fault in one is a new problem, not the old one. */
  const movedWhileClosed = new Set<string>();
  const place = (slot: SlotNumber, id: string, soc: number | null): void => {
    if (s.view().state === "CLOSED") movedWhileClosed.add(id);
    else movedWhileClosed.delete(id);
    s.place(slot, id, soc);
  };
  const told = new Map<string, Set<SlotNumber>>();
  const tell = (caseId: string, slots: readonly SlotNumber[]): void => {
    const known = told.get(caseId) ?? new Set<SlotNumber>();
    for (const slot of slots.length === 0 ? SLOT_NUMBERS : slots) known.add(slot);
    told.set(caseId, known);
  };
  const report = (slots: SlotNumber[]): void => {
    const route = s.reportAgain(slots, `case-${caseIds(s.events).length + 1}`);
    tell(route.caseId, slots);
    trace.push(`report [${slots.join()}] ${route.kind} ${route.caseId}`);
  };

  s.wait(MINUTE);
  const first = breakSomething();
  if (next() < 0.4) breakSomething();
  // Sometimes nobody knows the slot, so the case starts as the whole station.
  const firstSlots = first.slot === null || next() < 0.2 ? [] : [first.slot];
  s.wait(Math.floor(next() * 5) * 30 * SECOND + 1);
  s.report(firstSlots);
  tell(CASE, firstSlots);
  trace.push(`report [${firstSlots.join()}]`);

  const command = (caseId: string): CommandBody => {
    const { state, hazardStatus } = s.view(caseId);
    const slot = first.slot;
    if (hazardStatus === "asking" && next() < 0.7) {
      return { type: "answer_hazard_question", answer: pick(["no", "no", "yes"] as const) };
    }
    const belief = next() < 0.6 ? first.causeId : pick([null, ...CAUSE_IDS]);
    // Mostly sensible for the state, so that long runs get somewhere; otherwise anything.
    const sensible: Partial<Record<string, CommandBody>> = {
      REPORTED: { type: "start_diagnosis" },
      REOPENED: { type: "start_diagnosis" },
      DIAGNOSING: { type: "act", causeId: belief, route: pick(["TECHNICIAN", "PARTNER_FIX", "WAITING_POWER"] as const) },
      PARTNER_FIX: { type: "partner_says_fixed", slot, note: null },
      TECHNICIAN: { type: "partner_says_fixed", slot, note: null },
      // Chosen by the run and not by `pick`, so that the other histories stay as they were.
      WAITING_POWER: run % 7 === 0 ? { type: "resume_diagnosis", reason: "Still silent." } : { type: "power_returned" },
      HAZARD: pick([
        { type: "assign_technician", technicianId: "t", jobCardId: "j" },
        { type: "technician_sign_off", technicianId: "t", note: null },
      ] as const),
    };
    const usual = sensible[state];
    if (usual !== undefined && next() < 0.75) return usual;
    return pick<CommandBody>([
      { type: "request_check", checkId: pick(CHECK_IDS) },
      { type: "answer_check", checkId: pick(CHECK_IDS), slot, answer: "not_sure", detail: null },
      { type: "partner_says_fixed", slot, note: "done" },
      { type: "power_returned" },
      { type: "request_technician" },
      { type: "send_technician", reason: "The fix is not safe to try." },
      { type: "start_verification", reason: "Readings look normal again." },
      { type: "assign_technician", technicianId: "t", jobCardId: "j" },
      { type: "technician_sign_off", technicianId: "t", note: null },
      { type: "report_hazard", trigger: "smoke", source: "report", slot: pick([null, ...SLOT_NUMBERS]) },
      { type: "ask_hazard_question" },
      { type: "hazard_timeout" },
    ]);
  };

  const physical = (): void => {
    const fault = pick(faults);
    const at = fault.slot ?? pick(SLOT_NUMBERS);
    const what = pick(["repair", "repair", "repair", "place", "move", "retire", "reseat", "vents", "refill"] as const);
    trace.push(`${what} ${fault.id}`);
    if (what === "repair") s.repair(fault.causeId, fault.slot, fault.id);
    if (what === "place") place(at, pick(BATTERIES), pick([null, 20, 60, 100]));
    if (what === "move") place(pick(SLOT_NUMBERS), pick(BATTERIES), null);
    if (what === "retire") s.retire(pick([at, null]), pick(BATTERIES));
    if (what === "reseat") s.add({ type: "connector_reseated", stationId: STATION, slot: at });
    if (what === "vents") s.add({ type: "vents_cleared", stationId: STATION, slot: at });
    // Every empty or full slot gets a battery that can be tested, as a helpful partner would do.
    if (what === "refill") {
      const world = buildWorld(s.events, STATION, s.now);
      for (const slot of SLOT_NUMBERS) {
        const id = world.slots[slot];
        const soc = id === null ? null : (world.batteries.get(id)?.soc ?? null);
        if (id === null || soc === null || soc > 95) place(slot, `fresh-${s.events.length}`, 30);
      }
    }
  };

  /** While the case is closed: batteries go in, out and back, also ones out of service. Then it fails again. */
  const swapsThenReopen = (): void => {
    for (let i = 0; i < 3; i += 1) {
      s.wait(30 * SECOND);
      const { retiredBatteryIds } = s.view();
      const id = retiredBatteryIds.length > 0 && next() < 0.5 ? pick(retiredBatteryIds) : pick(BATTERIES);
      const slot = pick(SLOT_NUMBERS);
      const what = pick(["place", "place", "remove", "retire"] as const);
      if (what === "place") place(slot, id, pick([null, 30, 60]));
      if (what === "remove") s.remove(slot, id);
      if (what === "retire") s.retire(slot, id);
      trace.push(`closed: ${what} ${id} ${slot}`);
    }
    report([pick([...(told.get(CASE) ?? SLOT_NUMBERS)])]);
  };

  /** Checked against the simulator's own truth the moment a case closes. */
  const checkClosing = (caseId: string): void => {
    const slots = told.get(caseId) ?? new Set<SlotNumber>();
    const world = buildWorld(s.events, STATION, s.now);
    for (const fault of world.faults) {
      if (fault.cleared || s.now - fault.injectedAt < SHOWS_AFTER_MS) continue;
      const wide = fault.slot === null && fault.batteryId === null;
      const now = SLOT_NUMBERS.find((slot) => fault.slot === slot || (fault.batteryId !== null && world.slots[slot] === fault.batteryId));
      // The first case was opened for the first fault, so that one may not hide in another slot either.
      const owned = caseId === CASE && fault.faultId === first.id && now !== undefined &&
        !(fault.batteryId !== null && movedWhileClosed.has(fault.batteryId));
      if (wide || owned || (now !== undefined && slots.has(now))) {
        fail(`${caseId} closed with ${fault.causeId} still on slot ${now}`);
      }
    }
    const lastRead = Math.floor(s.now / SIM_READ_GRID_MS) * SIM_READ_GRID_MS;
    for (const slot of Object.values(readStation(s.events, STATION, lastRead).slots)) {
      if ((slot.batteryTemp ?? 0) >= THRESHOLDS.batteryHazardTempC) fail(`${caseId} closed with a hot battery in ${slot.slot}`);
      if ((slot.chargerTemp ?? 0) >= THRESHOLDS.chargerCriticalTempC) fail(`${caseId} closed with a hot charger in ${slot.slot}`);
    }
    for (const other of caseIds(s.events)) {
      const { hazardStatus } = s.view(other);
      if (hazardStatus === "active" || hazardStatus === "asking") fail(`${caseId} closed during a hazard in ${other}`);
    }
  };

  const closed: CauseId[] = [];
  let reopened = false;
  let finished = 0;
  const actions: GateAction["action"][] = [];
  const steps = 26;
  const liveAt = Math.floor(next() * steps);
  const required = new Map<string, readonly SlotNumber[]>();
  for (let step = 0; step < steps; step += 1) {
    const ids = caseIds(s.events);
    const caseId = next() < 0.6 ? CASE : pick(ids);
    const roll = next();
    if (s.view().state === "CLOSED" && next() < 0.3) {
      swapsThenReopen();
      reopened ||= s.view().state === "REOPENED";
    } else if (roll < 0.25) {
      s.wait(pick([1, 7, 30, 95, 185, 240]) * SECOND);
    } else if (roll < 0.45) {
      physical();
    } else if (roll < 0.54) {
      report(pick([[], [pick(REPORTED_SLOTS)], [pick(REPORTED_SLOTS)], [pick(SLOT_NUMBERS)]]));
    } else if (roll < 0.56 && faults.length < 2) {
      breakSomething();
    } else if (s.view(caseId).state === "VERIFYING" && next() < 0.8) {
      s.wait(pick([0, 15, 185, 185]) * SECOND);
      const result = s.gate(caseId);
      trace.push(`gate ${caseId}`);
      const closing = result.ok && result.events.some((event) => event.type === "case_closed");
      if (closing !== (s.view(caseId).state === "CLOSED")) fail(`${caseId}: closeCase and the fold disagree`);
      if (s.view(caseId).state === "CLOSED") {
        closed.push(first.causeId);
        checkClosing(caseId);
      }
    } else {
      const chosen = command(caseId);
      const result = s.try(chosen, caseId);
      if (result.ok && chosen.type === "report_hazard") tell(caseId, chosen.slot === null ? [] : [chosen.slot]);
      // The hazard question names no slot, so a hazard that comes from it could be anywhere.
      if (result.ok && (chosen.type === "answer_hazard_question" || chosen.type === "hazard_timeout") && s.view(caseId).state === "HAZARD") {
        tell(caseId, []);
      }
      trace.push(`${caseId} ${chosen.type}${result.ok ? "" : " (refused)"}`);
    }

    for (const id of caseIds(s.events)) {
      const view = s.view(id);
      if (view.rejected.length > 0) fail(`${view.rejected[0].problem}`);
      const { slots } = view.plan;
      if ((required.get(id) ?? []).some((slot) => !slots.includes(slot))) fail(`${id} now verifies fewer slots`);
      for (const slot of told.get(id) ?? []) if (!slots.includes(slot)) fail(`${id} does not verify slot ${slot}`);
      required.set(id, slots);
    }
    if (live === "every step" || step === liveAt) {
      const from = s.copy();
      if (lossy) from.loss = quarterLost(run, s.now + 2 * MINUTE);
      const end = finishEveryCase(from, next);
      if (end.stuck !== null) fail(`LIVE: ${end.stuck}`);
      finished += end.closed;
      actions.push(...end.actions);
    }
  }
  return { closed, twoCases: caseIds(s.events).length > 1, reopened, finished, actions };
}

/** Part of the 4,000 histories. Eight files, so Vitest runs them side by side. */
export function randomHistories(from: number, count: number): void {
  it(`SAFE and LIVE: no wrong closing, and a repaired station can always close: histories ${from} to ${from + count - 1}`, () => {
    const played = Array.from({ length: count }, (_, i) => play(from + i));
    // Without real closures and second cases this test would prove nothing.
    expect(played.flatMap((one) => one.closed).length).toBeGreaterThan(count / 25);
    expect(played.filter((one) => one.twoCases).length).toBeGreaterThan(count / 5);
    expect(played.filter((one) => one.reopened).length).toBeGreaterThan(count / 50);
    expect(played.reduce((sum, one) => sum + one.finished, 0)).toBeGreaterThan(count / 2);
  }, 30_000);
}

/** Fewer histories, but LIVE is checked after every one of their steps. */
export function liveAtEveryStep(from: number, count: number): void {
  it(`LIVE at every step: histories ${from} to ${from + count - 1}`, () => {
    const played = Array.from({ length: count }, (_, i) => play(from + i, "every step"));
    expect(played.reduce((sum, one) => sum + one.finished, 0)).toBeGreaterThan(count * 10);
  }, 30_000);
}

/** SAFE and LIVE again, with one reading in four lost on the way to the gate. */
export function lossyHistories(from: number, count: number): void {
  it(`SAFE and LIVE with 25% of readings lost: histories ${from} to ${from + count - 1}`, () => {
    const played = Array.from({ length: count }, (_, i) => play(from + i, "one random step", true));
    expect(played.reduce((sum, one) => sum + one.finished, 0)).toBeGreaterThan(count / 2);
  }, 30_000);
}
