import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { HAZARD_ITEMS } from "../../core/safety";
import { CAUSE_IDS, SLOT_NUMBERS } from "../../core/types";
import { physicalView } from "../../core/sim";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { coreEvents, fromRow } from "../../lib/engine/events";
import { Browser, MINUTE, SECOND, later, leaveAlone, startServer, stopServer, waitingFor } from "./helpers";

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

const TEXTS = ["not charging", "slot 3 kharab hai", "batti jal rahi hai", "smoke!", "no burning smell", "स्लॉट ५ बंद है", "?"];

function anyCommand(state: AppState, next: () => number): Record<string, unknown> {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const check = state.cases.find((each) => each.currentCheck !== null || each.partnerFix !== null);
  const step = check?.currentCheck ?? check?.partnerFix ?? null;
  const fault = state.simulator.faults.length > 0 ? pick(state.simulator.faults) : null;
  const slot = pick([1, 3, 5, 8]);
  return pick<Record<string, unknown>>([
    { type: "inject_fault", causeId: pick(CAUSE_IDS), slot },
    { type: "repair", faultId: fault?.faultId ?? "none" },
    { type: "repair", faultId: fault?.faultId ?? "none" },
    { type: "set_speed", speed: pick([1, 5, 20, 60]) },
    { type: "report", text: pick(TEXTS), ...(next() < 0.5 ? { slot } : {}) },
    step === null ? { type: "say_fixed" } : { type: "answer_check", checkId: step.id, answer: pick(step.answers).id },
    step === null ? { type: "say_fixed" } : { type: "answer_check", checkId: step.id, answer: pick(step.answers).id },
    { type: "answer_hazard_question", answer: pick(["no", "no", "no", "yes", "not_sure", pick(HAZARD_ITEMS).id]) },
    { type: "say_fixed" },
    { type: "say_fixed" },
    { type: "request_technician" },
    { type: "technician_arrive" },
    { type: "technician_arrive" },
    { type: "sign_off" },
    { type: "place_battery", slot, ...(next() < 0.2 ? { fromSlot: pick(SLOT_NUMBERS) } : next() < 0.2 ? { battery: "full" } : {}) },
  ]);
}

/** What a helpful person would do next, so that enough histories get as far as a closing. */
function usefulCommand(state: AppState): Record<string, unknown> | null {
  const view = state.cases.find((each) => each.state !== "CLOSED");
  if (view === undefined) return null;
  if (view.hazard.status === "asking") return { type: "answer_hazard_question", answer: "no" };
  const job = state.jobCards.find((each) => each.caseId === view.id && (each.status === "en_route" || each.status === "on_site"));
  if (job?.status === "en_route") return { type: "technician_arrive", caseId: view.id };
  if (view.state === "VERIFYING") {
    const slot = view.checklist?.actions.find((each) => each.slot !== null && each.action !== "make_safe")?.slot;
    if (slot !== undefined) return { type: "place_battery", slot };
  }
  if (view.power?.question) return { type: "answer_power_question", answer: state.physical.neighboursHavePower ? "yes" : "no", caseId: view.id };
  const [fault] = state.simulator.faults;
  if (job?.status === "on_site" || view.state === "WAITING_POWER") {
    return fault !== undefined ? { type: "repair", faultId: fault.faultId } : { type: job === undefined ? "say_fixed" : "sign_off", caseId: view.id };
  }
  if (view.state !== "PARTNER_FIX") return null;
  const step = view.partnerFix;
  if (step === null || fault === undefined) return { type: "say_fixed", caseId: view.id };
  return step.id === "put_good_battery_in_bad_slot"
    ? { type: "place_battery", slot: view.affectedSlots[0] ?? 1 }
    : { type: "answer_check", checkId: step.id, answer: step.answers[0].id, caseId: view.id };
}

/** Each file runs its own share of the histories, so Vitest can run them side by side. */
export function randomSessions(from: number, count: number): void {
  let db: Db;
  beforeAll(async () => {
    db = await startServer();
  });
  afterAll(() => stopServer(db));

  it("random commands never break a session, and no case closes on slots that do not charge", async () => {
    // The engine reports an impossible command here. None may ever happen.
    const errors = vi.spyOn(console, "error");
    let closings = 0;
    /** The different things that open cases were waiting for in the end. */
    const ends = new Set<string>();
    for (let run = from; run < from + count; run += 1) {
      later(2 * SECOND);
      const next = random(run);
      // Every tenth session also survives a restart after each step, with exactly the same state.
      const b = new Browser(run % 10 === 0);
      let state = await b.state();
      const closed = new Map<string, number>();
      const trace: unknown[] = [];
      for (let step = 0; step < 30; step += 1) {
        later(Math.floor(next() * next() * 4 * MINUTE));
        if (next() < 0.4) {
          state = await b.state();
        } else {
          const command = (next() < 0.6 ? usefulCommand(state) : null) ?? anyCommand(state, next);
          const reply = await b.send(command);
          trace.push(`${JSON.stringify(command)} ${reply.error?.code ?? "ok"}`);
          state = reply.state;
        }
        const story = `run ${run}: ${trace.slice(-12).join(" > ")}`;
        for (const view of state.cases) {
          if (view.closedAt === null || closed.get(view.id) === view.closedAt) continue;
          closed.set(view.id, view.closedAt);
          closings += 1;
          // The station exactly as it was when the case closed: a command in the
          // same request may have moved a battery right after.
          const id = b.cookie?.split("=")[1] ?? "";
          const log = ((await db.loadSession(id, 0))?.events ?? []).map((row) => fromRow(row, id));
          const { closedAt } = view;
          const closing = log.findLast((event) => event.type === "case_closed" && event.caseId === view.id);
          const then = coreEvents(log.filter((event) => event.seq <= (closing?.seq ?? 0)));
          expect(closing, story).toMatchObject({ simTime: closedAt, actor: "gate" });
          // A fault needs a while to show in the readings.
          const young = then.some((event) => event.type === "fault_injected" && closedAt - event.simTime < MINUTE);
          if (young) continue;
          const seen = physicalView(then, state.station.id, closedAt);
          for (const slot of view.slotsToVerify) expect(["charging", "full"], `${story} | slot ${slot}`).toContain(seen.slots[slot].light);
        }
        const paused = state.cases.some((view) => view.hazard.status === "active" || view.hazard.status === "asking");
        for (const view of state.cases) {
          for (const { slot, action } of view.checklist?.actions ?? []) {
            if (["make_safe", "wait", "sign_off_hazard"].includes(action)) continue;
            // Asking a partner to handle a battery: never in a hazard, never at a warm or unknown slot.
            const { chargerTemp, batteryTemp, battery } = state.readings.slots[slot ?? 1];
            const known = slot !== null && chargerTemp !== null && (batteryTemp !== null || battery === null);
            expect([paused, known, (chargerTemp ?? 99) <= 55, (batteryTemp ?? 0) <= 45], `${story} | ${action} ${slot}`).toEqual([false, true, true, true]);
          }
          const texts = JSON.stringify([view.checklist?.failures, view.checklist?.conditions, view.checklist?.refusal, view.lastFailure, view.timeline]);
          expect(texts, story).not.toMatch(/Put in|Take (the|battery)/);
        }
        const hazard = state.cases.some((view) => view.hazard.status === "active");
        expect(state.station.status === "blocked", story).toBe(hazard || state.cases.some((view) => view.state === "HAZARD"));
        if (hazard) expect(state.cases.every((view) => view.currentCheck === null && view.partnerFix === null), story).toBe(true);
      }
      // LIVE: whatever happened, nothing may be left waiting for nobody.
      for (const end of waitingFor(await leaveAlone(b))) {
        expect(end.for, `run ${run}: ${end.id} waits for nobody: ${trace.slice(-12).join(" > ")}`).not.toBeNull();
        ends.add(end.for ?? "");
      }
    }
    expect(ends.size).toBeGreaterThan(2);
    expect(errors.mock.calls.map((call) => String(call[2] ?? call[1]))).toEqual([]);
    expect(closings).toBeGreaterThan(count / 6);
  }, 60_000);
}
