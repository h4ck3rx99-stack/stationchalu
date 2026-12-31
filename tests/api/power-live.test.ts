import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState, CaseStateView } from "../../lib/engine";
import { Browser, MINUTE, SECOND, later, startServer, stopServer } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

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

const POLL_SIM_MS = 30 * SECOND;
/** One poll late to notice that the supply went, one to notice the end. */
const SLACK_MS = 2 * POLL_SIM_MS + 5 * SECOND;

const supplyGone = (state: AppState): boolean => state.simulator.faults.some(({ causeId }) => causeId === "C1" || causeId === "C2");
const danger = (state: AppState): boolean => state.cases.some(({ hazard }) => hazard.status === "active");
/** Somebody is asked something, or a technician has been requested. */
const cared = (view: CaseStateView): boolean =>
  view.power?.question != null || view.currentCheck !== null || view.partnerFix !== null || view.hazard.status === "asking" ||
  view.state === "TECHNICIAN" || view.state === "HAZARD";

function command(state: AppState, next: () => number): Record<string, unknown> | null {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const view = state.cases.find((each) => each.state !== "CLOSED");
  const step = view?.currentCheck ?? view?.partnerFix ?? null;
  const roll = next();
  if (view?.power?.question && roll < 0.35) return { type: "answer_power_question", caseId: view.id, answer: pick(["yes", "no", "no", "not_sure", "not_sure"]) };
  if (step !== null && roll < 0.3) return { type: "answer_check", checkId: step.id, answer: pick(step.answers).id };
  if (roll > 0.12) return null;
  return pick<Record<string, unknown>>([
    { type: "inject_fault", causeId: pick(["C1", "C2", "C1", "C2", "C10", "C4", "C5", "C6", "C7", "C8"]), slot: pick([1, 3, 8]) },
    { type: "repair", faultId: state.simulator.faults.length > 0 ? pick(state.simulator.faults).faultId : "none" },
    { type: "say_fixed" },
    { type: "place_battery", slot: pick([1, 3, 8]) },
    { type: "report", text: pick(["slot 3 charge nahi ho raha", "ek minute", "nahi", "batti jal rahi hai"]) },
    { type: "answer_hazard_question", answer: "no" },
    { type: "technician_arrive" },
    { type: "sign_off" },
  ]);
}

describe("LIVE: without supply, somebody is always asked within 10 minutes, or a technician comes", () => {
  it.each(Array.from({ length: 48 }, (_, run) => run))("random history %i", async (run) => {
    const next = random(run + 1);
    const speed = [1, 10, 60][run % 3];
    later(2 * MINUTE);
    const b = new Browser();
    await b.state();
    later(777);
    await b.do({ type: "set_speed", speed });
    const trace: string[] = [];
    if (next() < 0.6) await b.send({ type: "inject_fault", causeId: next() < 0.5 ? "C4" : "C5", slot: 3 });
    let state = await b.do({ type: "inject_fault", causeId: next() < 0.6 ? "C2" : "C1" });
    /** Since when nobody was asked and nobody was sent, by case. */
    const alone = new Map<string, number>();
    /** Each wait has its own 10 minutes: it begins when the case gets into its present state. */
    const entered = new Map<string, { state: string; at: number }>();
    const look = (): void => {
      const now = state.clock.simTime;
      for (const view of state.cases) {
        if (view.state === "CLOSED" || !supplyGone(state) || danger(state) || cared(view)) alone.delete(view.id);
        else if (!alone.has(view.id)) alone.set(view.id, now);
        // The 10 silent minutes begin with the last reading. While readings come, only the last question counts.
        const { lastSeen, supplyPresent } = state.readings;
        if (entered.get(view.id)?.state !== view.state) entered.set(view.id, { state: view.state, at: now });
        const start = alone.get(view.id) ?? now;
        // A question that was answered between two polls was asked all the same.
        const asked = view.timeline.findLast((each) => each.type === "power_question_asked")?.simTime ?? 0;
        const since = Math.max(start, asked, entered.get(view.id)?.at ?? 0, supplyPresent === null ? (lastSeen ?? 0) : 0);
        const waited = now - since;
        // Waits may follow each other, such as a check that the cut ends, but not without end.
        expect(now - start, `run ${run}: ${view.id} ${view.state} in all`).toBeLessThanOrEqual(20 * MINUTE + 2 * SLACK_MS);
        expect(waited, `run ${run}: ${view.id} ${view.state} is left alone: ${trace.slice(-12).join(" > ")}`).toBeLessThanOrEqual(10 * MINUTE + SLACK_MS);
      }
    };
    for (let step = 0; step < 160; step += 1) {
      later(POLL_SIM_MS / speed);
      const body = command(state, next);
      if (body === null) state = await b.state();
      else {
        const reply = await b.send(body);
        trace.push(`${JSON.stringify(body)} ${reply.error?.code ?? "ok"}`);
        state = reply.state;
        // After work at the station, or the claim that it is done, the gate has its 10 minutes from there.
        if (reply.ok && ["say_fixed", "sign_off", "repair", "place_battery"].includes(String(body.type))) alone.clear();
      }
      look();
    }
    // From here nobody answers, so a question is not enough: somebody has to come. Two messages take 2 real minutes.
    if (!supplyGone(state)) return;
    for (let i = 0; i < 60; i += 1) {
      later(MINUTE / speed + 5 * SECOND);
      state = await b.state();
    }
    if (danger(state)) return;
    for (const view of state.cases.filter((each) => each.state !== "CLOSED")) {
      expect(["TECHNICIAN", "HAZARD"], `run ${run}: ${view.id} ${view.state}: ${trace.slice(-12).join(" > ")}`).toContain(view.state);
    }
  }, 30_000);
});
