import { describe, expect, it } from "vitest";
import { readHistory } from "../../../core/sim";
import { closeCase, evaluateGate, type GateReport } from "../../../core/verify";
import { CASE, MINUTE, SECOND, STATION, Session, blank, shareAt, type Loss } from "./helpers";
import { healthy, times } from "../verify/helpers";

function gate(s: Session): GateReport {
  const result = s.gate();
  if (!result.ok || result.gate === null) throw new Error("expected a report");
  return result.gate;
}

/** A good fix on slot 3, then a battery that cannot prove it. */
function withBattery(soc: number | null, remove = false): Session {
  const s = new Session();
  s.toTechnician("C6", [3]);
  s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
  if (remove) s.remove(3, "sim-battery-03");
  else s.place(3, "test-1", soc);
  return s;
}

describe("the gate is waiting on a person", () => {
  const KINDS = [
    ["full", () => withBattery(100), "replace_full_battery"],
    ["missing", () => withBattery(null, true), "insert_battery"],
    ["unreadable", () => withBattery(null), "replace_unreadable_battery"],
  ] as const;

  for (const [name, start, action] of KINDS) {
    it.each(["blank", "no charge", "gone"] as const)(`${name} battery, newest reading "%s" after the limit: still needs the action`, (how) => {
      const s = start();
      s.wait(11 * MINUTE);
      const lost = s.now;
      s.loss = (at): Loss => (at === lost ? how : "none");
      expect(gate(s)).toMatchObject({ outcome: "needs_action", passed: false, actions: [{ slot: 3, action }] });
      expect(s.view()).toMatchObject({ state: "VERIFYING", failedFixes: [] });
    });

    it(`${name} battery, then silence past the limit: nothing is blamed, and full history keeps the action`, () => {
      for (const lookBack of [Infinity, 4 * MINUTE]) {
        const s = start();
        const stop = s.now + MINUTE;
        s.lookBack = lookBack;
        s.loss = (at): Loss => (at > stop ? "blank" : "none");
        for (let i = 0; i < 60 && s.view().state === "VERIFYING"; i += 1) {
          const report = gate(s.wait(15 * SECOND));
          expect(report.outcome).not.toBe("failed");
          if (lookBack === Infinity) expect(report.actions).toMatchObject([{ action }]);
        }
        expect(s.view().failedFixes).toEqual([]);
        if (lookBack === Infinity) expect(s.view().state).toBe("VERIFYING");
      }
    });
  }

  it("a battery to take out of service stays on the list when the newest reading is blank", () => {
    const s = new Session();
    s.toTechnician("C4", [3]);
    s.retire(null, "old-1");
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
    s.wait(11 * MINUTE);
    // The readings show the battery in slot 5, which no event ever said.
    const history = readHistory(s.events, STATION, 5 * SECOND, s.now).map((reading) => {
      const slot = { ...reading.slots[5], battery: { id: "old-1", soc: 40, inTest: false } };
      const seen = { ...reading, slots: { ...reading.slots, 5: slot } };
      return reading.readAt === s.now ? blank(seen) : seen;
    });
    expect(closeCase({ events: s.events, caseId: CASE, history, now: s.now })).toMatchObject({
      event: null,
      report: { outcome: "needs_action", actions: [{ slot: 5, action: "remove_retired_battery", batteryId: "old-1" }] },
    });
  });

  it("an action known only from the log also stops the limit, but not a fault seen now", () => {
    const at10 = 10 * MINUTE;
    const flapping = times(0, at10).map((at) => healthy(at, { 3: { current: at % 20_000 < 10_000 ? 0 : 8 } }));
    const run = (now: number, waitingOnPerson: boolean) =>
      evaluateGate({ history: flapping, slots: [3], verifyingSince: 0, now, waitingOnPerson }).outcome;
    // At 9:55 the newest reading is good; the limit is judged on it at 10:00 with that reading left out.
    const good = flapping.filter((reading) => reading.readAt < at10);
    const limit = (waitingOnPerson: boolean) =>
      evaluateGate({ history: good, slots: [3], verifyingSince: 0, now: at10, waitingOnPerson }).outcome;
    expect(limit(false)).toBe("failed");
    expect(limit(true)).toBe("waiting");
    expect(run(at10, true)).toBe("failed");
  });

  it("a real fault still fails the fix, also with a full battery in the slot", () => {
    const s = withBattery(100);
    s.inject("C4", 3);
    for (let i = 0; i < 60 && s.view().state === "VERIFYING"; i += 1) s.wait(15 * SECOND).gate();
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", failedFixes: ["C6"] });
  });
});

describe("repaired station, full battery in slot 8, lost readings and a slow partner", () => {
  const SEEDS = [0, 1, 2, 3, 4, 5, 6, 7];

  // One test for each share of lost readings: together they are too much work for one.
  const runs = (["C1", "C2", "C3", "C10"] as const).flatMap((causeId) => [0.1, 0.2, 0.3, 0.4].map((loss) => ({ causeId, loss })));
  it.each(runs)("$causeId, $loss lost: never failed, and closes once the batteries are swapped", ({ causeId, loss }) => {
    for (const seed of SEEDS) {
      const label = `loss ${loss}, seed ${seed}`;
      const s = new Session(`seed-${seed}`);
      s.inject(causeId, null);
      s.wait(MINUTE).toTechnician(causeId, []);
      s.repair(causeId, null);
      s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null, causeId });
      const kinds = ["blank", "no charge", "gone"] as const;
      s.loss = (at) => {
        const share = shareAt(at, seed);
        return share < loss ? kinds[Math.floor((share / loss) * 3)] : "none";
      };

      // The partner takes 4 to 25 minutes to do anything.
      const slow = s.now + (4 + Math.floor(shareAt(seed, 99) * 22)) * MINUTE;
      while (s.now < slow) {
        expect(gate(s.wait(15 * SECOND)).outcome, label).not.toBe("failed");
        expect(s.view(), label).toMatchObject({ state: "VERIFYING", failedFixes: [] });
      }

      s.loss = () => "none";
      for (let i = 0; i < 60 && s.view().state === "VERIFYING"; i += 1) {
        for (const { slot, action } of gate(s.wait(5 * SECOND)).actions) {
          expect(action, label).toBe("replace_full_battery");
          if (slot !== null) s.place(slot, `fresh-${slot}`, 30);
        }
      }
      expect(s.view(), label).toMatchObject({ state: "CLOSED", failedFixes: [], rejected: [] });
    }
  });
});
