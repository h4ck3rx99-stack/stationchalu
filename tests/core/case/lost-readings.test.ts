import { describe, expect, it } from "vitest";
import type { CauseId } from "../../../core/types";
import { rank } from "../../../core/diagnose";
import { VERIFY_LIMIT_SIM_MS } from "../../../core/verify/gate";
import { MINUTE, SECOND, Session, quarterLost, type Loss } from "./helpers";

const SEEDS = Array.from({ length: 25 }, (_, i) => i);

/** A fault on slot 3, repaired or not, at the moment verification begins. */
function verifying(causeId: CauseId, repaired: boolean): Session {
  const s = new Session();
  s.inject(causeId, 3);
  s.wait(2 * MINUTE).toTechnician(causeId, [3]);
  if (repaired) s.repair(causeId, 3);
  s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null, causeId });
  return s;
}

/** Looks every 5 s, as the app will. Stops when the case leaves VERIFYING. */
function watch(s: Session, forMs: number): string[] {
  const outcomes: string[] = [];
  for (const end = s.now + forMs; s.now < end && s.view().state === "VERIFYING"; ) {
    const result = s.wait(5 * SECOND).gate();
    if (!result.ok || result.gate === null) throw new Error("expected a report");
    outcomes.push(result.gate.outcome);
  }
  return outcomes;
}

describe("one lost reading", () => {
  it.each(["blank", "gone"] as const)("the newest is %s after the settle time: wait, do not fail the fix", (how) => {
    const s = verifying("C4", true);
    const lost = s.now + 200 * SECOND;
    // An early gap keeps the gate from passing before then.
    const early = s.now + 60 * SECOND;
    // One blank is enough. One gap is not: a 5 s old reading is still the newest there should be.
    const first = how === "gone" ? lost - 5 * SECOND : lost;
    s.loss = (at): Loss => ((at >= first && at <= lost) || (at >= early && at < early + 20 * SECOND) ? how : "none");
    s.wait(200 * SECOND);
    const result = s.gate();
    expect(result).toMatchObject({ ok: true, events: [], gate: { outcome: "waiting", passed: false } });
    expect(result.ok && result.gate?.failures[0].message).toMatch(/^Waiting for readings/);
    expect(s.view()).toMatchObject({ state: "VERIFYING", failedFixes: [] });
    // The readings are back, so the case closes by itself.
    watch(s, 4 * MINUTE);
    expect(s.view().state).toBe("CLOSED");
  });

  it("a bad reading, then a lost one: still waiting; the next fresh bad one fails the fix", () => {
    const s = verifying("C4", false);
    const lost = s.now + 3 * MINUTE;
    s.loss = (at): Loss => (at === lost ? "blank" : "none");
    s.wait(3 * MINUTE).gate();
    expect(s.view().state).toBe("VERIFYING");
    s.wait(5 * SECOND).gate();
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", failedFixes: ["C4"] });
  });
});

describe("no readings at all", () => {
  it.each(["blank", "gone"] as const)("%s: waits, then says it cannot verify, and blames nothing", (how) => {
    const s = verifying("C4", true);
    const began = s.now;
    s.loss = () => how;
    const outcomes = watch(s, 20 * MINUTE);
    expect(outcomes.pop()).toBe("cannot_verify");
    expect(new Set(outcomes)).toEqual(new Set(["waiting"]));
    expect(s.now - began).toBe(VERIFY_LIMIT_SIM_MS);

    const view = s.view();
    expect(view).toMatchObject({ state: "DIAGNOSING", failedFixes: [], round: 2, rejected: [] });
    const [result, move] = s.events.slice(-2);
    expect(result).toMatchObject({ type: "gate_result", result: { passed: false } });
    expect(move).toMatchObject({ type: "case_state_changed", to: "DIAGNOSING" });
    expect(move.type === "case_state_changed" && move.reason).toMatch(/^Cannot verify: no readings/);

    // Belief in C4 is exactly what it would be had nothing been tried.
    const ranked = (failedFixes: readonly CauseId[]) => rank({ reading: null, affectedSlots: [3], answers: [], failedFixes });
    expect(ranked(view.failedFixes)).toEqual(ranked([]));
  });

  it("readings that were bad and then stopped do not blame the cause either", () => {
    const s = verifying("C4", false);
    const stop = s.now + 2 * MINUTE;
    s.loss = (at) => (at > stop ? "gone" : "none");
    expect(watch(s, 20 * MINUTE).at(-1)).toBe("cannot_verify");
    expect(s.view().failedFixes).toEqual([]);
  });
});

describe("LIVE with one reading in four lost", () => {
  it("a good fix is never called failed, and its case closes once readings are complete", () => {
    for (const seed of SEEDS) {
      const s = verifying("C4", true);
      s.loss = quarterLost(seed);
      const outcomes = watch(s, 20 * MINUTE);
      expect(outcomes, `seed ${seed}`).not.toContain("failed");
      expect(s.view().failedFixes, `seed ${seed}`).toEqual([]);
      if (s.view().state === "CLOSED") continue;
      s.loss = () => "none";
      s.do({ type: "act", causeId: "C4", route: "PARTNER_FIX" });
      s.do({ type: "partner_says_fixed", slot: 3, note: null });
      watch(s, 4 * MINUTE);
      expect(s.view().state, `seed ${seed}`).toBe("CLOSED");
    }
  });

  it("a bad fix is still found out soon after the settle time", () => {
    for (const causeId of ["C4", "C0"] as const) {
      for (const seed of SEEDS) {
        const s = verifying(causeId, false);
        const began = s.now;
        s.loss = quarterLost(seed);
        expect(watch(s, 20 * MINUTE).at(-1), `${causeId} seed ${seed}`).toBe("failed");
        expect(s.view().failedFixes).toEqual([causeId]);
        expect(s.now - began, `${causeId} seed ${seed}`).toBeLessThanOrEqual(4 * MINUTE);
      }
    }
  });
});

describe("C10, where silence is the fault itself", () => {
  it("still offline: the fix failed, after the settle time", () => {
    const s = new Session();
    s.inject("C10", null);
    s.wait(MINUTE).toTechnician("C10", [3]);
    s.do({ type: "partner_says_fixed", slot: null, note: null });
    s.wait(3 * MINUTE - 5 * SECOND).gate();
    expect(s.view().state).toBe("VERIFYING");
    s.wait(5 * SECOND).gate();
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", failedFixes: ["C10"] });
    expect(JSON.stringify(s.events.at(-1))).toContain("C10: verification failed. The station is still offline");
  });

  it("back online but losing one reading in four: not a failed fix", () => {
    for (const seed of SEEDS) {
      const s = new Session();
      s.inject("C10", null);
      s.wait(MINUTE).toTechnician("C10", [3]);
      s.repair("C10", null);
      // Slot 8 starts full and slot 7 nearly full; neither could prove anything.
      for (const slot of [7, 8] as const) s.place(slot, `fresh-${slot}`, 30);
      s.do({ type: "partner_says_fixed", slot: null, note: null });
      s.loss = quarterLost(seed);
      expect(watch(s, 20 * MINUTE), `seed ${seed}`).not.toContain("failed");
      expect(s.view().failedFixes).toEqual([]);
    }
  });
});
