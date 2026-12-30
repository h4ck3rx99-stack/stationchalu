import { expect, it } from "vitest";
import { CAUSE_IDS, CHECK_IDS, SLOT_NUMBERS, type CauseId, type SlotNumber } from "../../../core/types";
import type { CommandBody } from "../../../core/case/transition";
import { buildWorld } from "../../../core/sim/world";
import { CASE, MINUTE, SECOND, STATION, Session } from "./helpers";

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

/** The simulator's own truth: faults that still act on a slot or on the station. */
function faultsPresent(s: Session): string[] {
  const world = buildWorld(s.events, STATION, s.now);
  const inSlots = new Set(SLOT_NUMBERS.map((slot) => world.slots[slot]));
  return world.faults
    .filter((fault) => !fault.cleared && (fault.batteryId === null || inSlots.has(fault.batteryId)))
    .map((fault) => fault.causeId);
}

export function play(run: number): { closed: number; trace: string[] } {
  const next = random(run);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const cause = pick(CAUSE_IDS);
  const slot: SlotNumber | null = STATION_WIDE.includes(cause) ? null : pick([1, 3, 5] as const);
  const slots = slot === null ? [] : [slot];
  const trace: string[] = [`${cause} on ${slot}`];
  const s = new Session(`seed-${run}`);
  s.wait(MINUTE).inject(cause, slot);
  s.wait(Math.floor(next() * 5) * 30 * SECOND + 1).report(slots);

  const belief = (): CauseId | null => (next() < 0.6 ? cause : pick([null, ...CAUSE_IDS]));
  const command = (): CommandBody => {
    // Mostly sensible for the state, so that long runs get somewhere; otherwise anything.
    const sensible: Partial<Record<string, CommandBody>> = {
      REPORTED: { type: "start_diagnosis" },
      REOPENED: { type: "start_diagnosis" },
      DIAGNOSING: { type: "act", causeId: belief(), route: pick(["TECHNICIAN", "PARTNER_FIX", "WAITING_POWER"] as const) },
      PARTNER_FIX: { type: "partner_says_fixed", slot, note: null },
      TECHNICIAN: { type: "partner_says_fixed", slot, note: null },
      WAITING_POWER: { type: "power_returned" },
      HAZARD: pick([
        { type: "assign_technician", technicianId: "t", jobCardId: "j" },
        { type: "technician_sign_off", technicianId: "t", note: null },
      ] as const),
      CLOSED: { type: "reopen", slots, reportText: null, source: "sensor" },
    };
    const usual = sensible[s.view().state];
    if (usual !== undefined && next() < 0.7) return usual;
    return pick<CommandBody>([
      { type: "request_check", checkId: pick(CHECK_IDS) },
      { type: "answer_check", checkId: pick(CHECK_IDS), slot, answer: "not_sure", detail: null },
      { type: "partner_says_fixed", slot, note: "done" },
      { type: "power_returned" },
      { type: "request_technician" },
      { type: "assign_technician", technicianId: "t", jobCardId: "j" },
      { type: "technician_sign_off", technicianId: "t", note: null },
      { type: "report_hazard", trigger: "smoke", source: "report", slot },
      { type: "ask_hazard_question" },
      { type: "answer_hazard_question", answer: pick(["no", "yes"] as const) },
      { type: "hazard_timeout" },
    ]);
  };
  const physical = (): void => {
    const at = slot ?? pick(SLOT_NUMBERS);
    const what = pick(["repair", "place", "move", "retire", "reseat", "vents", "fill8"] as const);
    trace.push(what);
    if (what === "repair") s.repair(cause, slot);
    if (what === "place") s.place(at, pick(BATTERIES), pick([null, 20, 60, 100]));
    if (what === "move") s.place(pick(SLOT_NUMBERS), pick(BATTERIES), null);
    if (what === "retire") s.retire(pick([at, null]), pick(BATTERIES));
    if (what === "reseat") s.add({ type: "connector_reseated", stationId: STATION, slot: at });
    if (what === "vents") s.add({ type: "vents_cleared", stationId: STATION, slot: at });
    if (what === "fill8") s.place(8, "new-8", 30);
  };

  let closed = 0;
  for (let step = 0; step < 24; step += 1) {
    const roll = next();
    if (roll < 0.35) {
      s.wait(pick([1, 7, 30, 95, 185, 240]) * SECOND);
    } else if (roll < 0.5) {
      physical();
    } else if (s.view().state === "VERIFYING" && next() < 0.8) {
      s.wait(pick([0, 15, 185]) * SECOND);
      s.gate();
      trace.push("gate");
      if (s.view().state === "CLOSED") {
        closed += 1;
        const present = faultsPresent(s);
        if (present.length > 0) throw new Error(`run ${run}: closed with ${present.join()} present: ${trace.join(" > ")}`);
      }
    } else {
      const chosen = command();
      const result = s.try(chosen);
      trace.push(`${chosen.type}${result.ok ? "" : "(refused)"}`);
    }
    const view = s.view(CASE);
    if (view.rejected.length > 0) throw new Error(`run ${run}: ${view.rejected[0].problem}: ${trace.join(" > ")}`);
  }
  return { closed, trace };
}

/** One quarter of the 4,000 histories. Four files, so Vitest runs them side by side. */
export function randomHistories(first: number, count: number): void {
  it(`never closes a case while the fault is still there: histories ${first} to ${first + count - 1}`, () => {
    let closed = 0;
    for (let run = first; run < first + count; run += 1) closed += play(run).closed;
    // Without real closures this test would prove nothing.
    expect(closed).toBeGreaterThan(count / 20);
  }, 30_000);
}
