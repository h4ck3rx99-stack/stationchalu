import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CAUSE_IDS, GATE_CONDITION_IDS, type CaseClosedEvent, type CauseId, type SlotNumber } from "../../../core/types";
import { closeCase } from "../../../core/verify";
import { readHistory, rebuildClock, simTimeAt } from "../../../core/sim";
import { CASE, MINUTE, SECOND, SESSION, STATION, Session } from "./helpers";

const STATION_WIDE: CauseId[] = ["C1", "C2", "C3", "C10"];

describe("repair, then close, for every cause", () => {
  it.each(CAUSE_IDS)("%s stays open while broken and closes once repaired", (causeId) => {
    const wide = STATION_WIDE.includes(causeId);
    const s = new Session();
    s.wait(MINUTE).inject(causeId, wide ? null : 3);
    // Slot 8 starts with a full battery, which can never prove anything.
    if (wide) s.place(8, "sim-battery-spare");
    s.wait(4 * MINUTE).toTechnician(causeId, wide ? [] : [3]);
    s.do({ type: "partner_says_fixed", slot: null, note: null });
    for (let i = 0; i < 40 && s.view().state === "VERIFYING"; i += 1) s.wait(15 * SECOND).gate();
    expect(s.view()).toMatchObject({ state: "DIAGNOSING", failedFixes: [causeId] });

    s.do({ type: "act", causeId, route: "TECHNICIAN" });
    if (causeId === "C7" || causeId === "C8") {
      s.retire(3, "sim-battery-03");
      s.place(3, "sim-battery-spare");
    } else {
      s.repair(causeId, wide ? null : 3);
    }
    s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
    for (let i = 0; i < 40 && s.view().state === "VERIFYING"; i += 1) s.wait(15 * SECOND).gate();
    expect(s.view()).toMatchObject({ state: "CLOSED", rejected: [] });
    expect(s.view().verifiedSlots).toEqual(wide ? [1, 2, 3, 4, 5, 6, 7, 8] : [3]);
  });
});

/** A verifying C6 case on slot 3 with nothing wrong, 3 minutes in. */
function readyToClose(causeId: CauseId = "C6", slots: SlotNumber[] = [3]): Session {
  const s = new Session();
  s.wait(MINUTE).toTechnician(causeId, slots);
  s.do({ type: "partner_says_fixed", slot: null, note: null });
  s.wait(3 * MINUTE);
  return s;
}
const history = (s: Session) => readHistory(s.events, STATION, 0, s.now);
const close = (s: Session) => closeCase({ events: s.events, caseId: CASE, history: history(s), now: s.now });

describe("closeCase", () => {
  it("returns the event only when the gate passes", () => {
    const s = readyToClose();
    expect(close(s).event).toMatchObject({ type: "case_closed", actor: "gate", caseId: CASE });
    s.now -= 5 * SECOND;
    expect(close(s)).toMatchObject({ event: null, report: { passed: false } });
  });

  it("returns nothing in the wrong state, for another station or for a time in the past", () => {
    const s = new Session();
    s.wait(MINUTE).toTechnician("C4", [3]).wait(5 * MINUTE);
    expect(close(s)).toMatchObject({ event: null, report: null });
    const ready = readyToClose();
    const other = history(ready).map((r) => ({ ...r, stationId: "other" }));
    expect(closeCase({ events: ready.events, caseId: CASE, history: other, now: ready.now }).event).toBeNull();
    ready.wait(MINUTE).add({ type: "vents_cleared", stationId: STATION, slot: 6 });
    expect(closeCase({ events: ready.events, caseId: CASE, history: history(ready), now: ready.now - 1 }).event).toBeNull();
  });

  it("refuses by itself while a hazard question is open, whoever calls it", () => {
    const s = readyToClose();
    s.do({ type: "ask_hazard_question" });
    expect(close(s)).toMatchObject({ event: null, report: null, problem: "A hazard is open." });
  });

  it("restarts the 3 minutes when the slot is touched", () => {
    const s = readyToClose();
    s.add({ type: "connector_reseated", stationId: STATION, slot: 3 });
    s.wait(3 * MINUTE - SECOND);
    expect(close(s).event).toBeNull();
    expect(close(s.wait(SECOND)).event).not.toBeNull();
  });

  it.each(["C7", "C8"] as const)("%s: a good reading is not enough until the bad battery leaves service", (causeId) => {
    const s = readyToClose(causeId);
    expect(close(s)).toMatchObject({ event: null, report: { outcome: "needs_action", actions: [{ slot: 3, action: "retire_bad_battery" }] } });
    s.retire(3, "sim-battery-03");
    s.wait(3 * MINUTE);
    expect(close(s)).toMatchObject({ event: null, report: { actions: [{ slot: 3, action: "insert_battery" }] } });
    s.place(3, "sim-battery-spare");
    expect(close(s.wait(3 * MINUTE)).event).not.toBeNull();
  });

  it("will not test with a battery that is out of service", () => {
    const s = readyToClose("C7");
    s.retire(3, "sim-battery-03");
    s.place(3, "sim-battery-03");
    expect(close(s.wait(3 * MINUTE))).toMatchObject({ event: null, report: { actions: [{ action: "remove_retired_battery" }] } });
  });

  it("a bad battery cannot be moved next door to get a pass", () => {
    const s = new Session();
    s.wait(MINUTE).inject("C7", 3);
    s.toTechnician("C6", [3]);
    s.place(5, "sim-battery-03", null);
    s.place(3, "sim-battery-spare");
    s.do({ type: "partner_says_fixed", slot: 3, note: null });
    s.wait(3 * MINUTE);
    const blocked = close(s);
    expect(blocked.event).toBeNull();
    expect(blocked.report?.slots).toEqual([3, 5]);
    expect(blocked.report?.failures.every((f) => f.slot === 5)).toBe(true);
    s.retire(5, "sim-battery-03");
    expect(close(s)).toMatchObject({ event: null, report: { actions: [{ slot: 5, action: "insert_battery" }] } });
    s.place(5, "sim-battery-05", 60);
    expect(close(s.wait(3 * MINUTE)).event).not.toBeNull();
  });

  it("clock speed 60 needs the same 3 simulated minutes and the same readings", () => {
    const s = readyToClose();
    const begun = s.view().verifyingSince ?? 0;
    const clock = rebuildClock([
      { type: "session_started", seq: 1, simTime: begun, actor: "system", sessionId: SESSION, seed: "x", serverTime: 0, speed: 60 },
    ]);
    const at = (serverMs: number) => {
      s.now = simTimeAt(clock, serverMs);
      return close(s);
    };
    expect(at(2_900).event).toBeNull();
    const done = at(3_000);
    expect(done.report?.readingTimes).toHaveLength(37);
    expect(done.event?.evidence.continuousHoldSimMs).toBe(3 * MINUTE);
    // Jumping ahead with only the readings a busy screen happened to poll is not enough.
    const polled = history(s).filter((r) => r.readAt % MINUTE === 0);
    expect(closeCase({ events: s.events, caseId: CASE, history: polled, now: s.now }).event).toBeNull();
  });
});

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };

describe("hazards seen or reported anywhere at the station", () => {
  it.each([null, 5] as const)("a hazard reported on slot %s decides what is verified", (slot) => {
    const s = new Session();
    s.wait(MINUTE).report([3]);
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot });
    expect(s.view().plan.slots).toEqual(slot === null ? [1, 2, 3, 4, 5, 6, 7, 8] : [3, 5]);
  });

  it("a hazard question answered Yes names no slot, so every slot is verified", () => {
    const s = new Session();
    s.wait(MINUTE).report([3]);
    s.do({ type: "ask_hazard_question" });
    s.do({ type: "answer_hazard_question", answer: "yes" });
    expect(s.view().plan.slots).toHaveLength(8);
  });

  it.each([
    ["battery at 60", { batteryTemp: 60 }, false],
    ["battery at 59.9", { batteryTemp: 59.9 }, true],
    ["charger at 85", { chargerTemp: 85 }, false],
    ["charger at 84.9", { chargerTemp: 84.9 }, true],
  ])("an untested slot with a %s: closing allowed is %s", (_name, hot, allowed) => {
    const s = readyToClose();
    const readings = history(s).map((r) => ({ ...r, slots: { ...r.slots, 6: { ...r.slots[6], ...hot } } }));
    const result = closeCase({ events: s.events, caseId: CASE, history: readings, now: s.now });
    expect(result.event !== null).toBe(allowed);
    if (!allowed) {
      expect(result.report).toMatchObject({ outcome: "needs_action", actions: [{ slot: 6, action: "make_safe" }] });
      expect(result.report?.conditions.temperatures_normal.status).toBe("fail");
    }
  });

  it("a hot reading that then goes silent still blocks while it is fresh, and never blames the fix", () => {
    const s = readyToClose();
    const readings = history(s).map((r) => ({
      ...r,
      slots: { ...r.slots, 6: { ...r.slots[6], batteryTemp: r.readAt <= s.now - 20 * SECOND ? 70 : null } },
    }));
    expect(closeCase({ events: s.events, caseId: CASE, history: readings, now: s.now }).event).toBeNull();
    s.wait(20 * MINUTE);
    const still = history(s).map((r) => ({ ...r, slots: { ...r.slots, 6: { ...r.slots[6], batteryTemp: 70 } } }));
    expect(closeCase({ events: s.events, caseId: CASE, history: still, now: s.now }).report?.outcome).toBe("needs_action");
  });
});

it("a slot whose battery charge cannot be read asks for another battery", () => {
  const s = new Session();
  s.wait(MINUTE).report([3]);
  s.place(3, "mystery", null);
  s.tapFixed();
  s.wait(4 * MINUTE);
  expect(close(s)).toMatchObject({ event: null, report: { outcome: "needs_action", actions: [{ slot: 3, action: "replace_unreadable_battery" }] } });
});

it("knows a battery is out of service even if another case retired it", () => {
  const s = new Session();
  s.wait(MINUTE).retire(5, "sim-battery-05");
  s.wait(MINUTE).toTechnician("C6", [3]);
  s.place(6, "sim-battery-05", 40);
  s.do({ type: "partner_says_fixed", slot: 3, note: null });
  s.wait(4 * MINUTE);
  expect(close(s)).toMatchObject({ event: null, report: { actions: [{ slot: 6, action: "remove_retired_battery" }] } });
});

describe("forged case_closed events", () => {
  const forge = (change: (event: Mutable<CaseClosedEvent>, s: Session) => void) => {
    const s = readyToClose();
    const real = structuredClone(close(s).event) as unknown as Mutable<CaseClosedEvent>;
    change(real, s);
    s.append([real as unknown as Omit<CaseClosedEvent, "seq">]);
    return s.view();
  };

  it("accepts the genuine event", () => {
    expect(forge(() => undefined)).toMatchObject({ state: "CLOSED", rejected: [] });
  });

  const forgeries: [string, (event: Mutable<CaseClosedEvent>, s: Session) => void][] = [
    ["actor is the partner", (e) => { (e as { actor: string }).actor = "partner"; }],
    ["gate did not pass", (e) => { (e.evidence.gate as { passed: boolean }).passed = false; }],
    ...GATE_CONDITION_IDS.map((id): [string, (e: Mutable<CaseClosedEvent>) => void] => [
      `${id} is unknown`, (e) => { (e.evidence.gate.conditions[id] as { status: string }).status = "unknown"; },
    ]),
    ["measured current is zero", (e) => { e.evidence.gate.conditions.charging_current_above_threshold.measured = 0; }],
    ["measured error code", (e) => { e.evidence.gate.conditions.no_active_error_code.measured = "E20"; }],
    ["hold is short but claims 3 minutes", (e) => {
      const start = e.evidence.windowStartSimTime + SECOND;
      e.evidence.windowStartSimTime = start;
      e.evidence.gate.windowStartSimTime = start;
      (e.evidence.readingTimes as number[])[0] = start;
    }],
    ["too few readings", (e) => { const t = e.evidence.readingTimes as number[]; t.splice(1, t.length - 2); }],
    ["long gap", (e) => { (e.evidence.readingTimes as number[]).splice(10, 3); }],
    ["out of order", (e) => { (e.evidence.readingTimes as number[]).reverse(); }],
    ["repeated reading", (e) => { const t = e.evidence.readingTimes as number[]; t[5] = t[4]; }],
    ["other slot", (e) => { (e.evidence.verifiedSlots as number[])[0] = 5; }],
    ["no slots", (e) => { (e.evidence.verifiedSlots as number[]).length = 0; (e.evidence.gate.slots as number[]).length = 0; }],
    ["window before verification", (e, s) => {
      const shift = 10 * SECOND;
      e.evidence.windowStartSimTime -= shift; e.evidence.windowEndSimTime -= shift;
      e.evidence.gate.windowStartSimTime = e.evidence.windowStartSimTime;
      e.evidence.gate.windowEndSimTime = e.evidence.windowEndSimTime;
      (e.evidence as { readingTimes: number[] }).readingTimes = e.evidence.readingTimes.map((t: number) => t - shift);
      expect(e.evidence.windowStartSimTime).toBeLessThan(s.view().verifyingSince ?? 0);
    }],
    ["slot touched just before", (_e, s) => { s.add({ type: "connector_reseated", stationId: STATION, slot: 3 }); }],
    ["old evidence replayed later", (e) => { e.simTime += MINUTE; e.evidence.gate.evaluatedAtSimTime = e.simTime; }],
    ["evidence missing", (e) => { delete (e as Partial<typeof e>).evidence; }],
    ["conditions missing", (e) => { delete (e.evidence.gate as Partial<typeof e.evidence.gate>).conditions; }],
  ];
  it.each(forgeries)("rejected: %s", (_name, change) => {
    const view = forge(change);
    expect(view.state).toBe("VERIFYING");
    expect(view.rejected).toHaveLength(1);
    expect(view.rejected[0].problem).toBeTruthy();
  });

  it("rejected in any state but VERIFYING, and while a hazard is open", () => {
    const genuine = close(readyToClose()).event;
    if (genuine === null) throw new Error("expected a pass");
    const early = new Session();
    early.wait(MINUTE).report([3]);
    early.wait(3 * MINUTE).append([genuine]);
    expect(early.view()).toMatchObject({ state: "REPORTED" });

    for (const command of [{ type: "ask_hazard_question" }, { type: "report_hazard", trigger: "smoke", source: "report", slot: 3 }] as const) {
      const s = readyToClose();
      const event = close(s).event;
      s.do(command);
      if (event) s.append([event]);
      expect(s.view().state).not.toBe("CLOSED");
      expect(s.view().rejected).toHaveLength(1);
    }
  });

  it("no other forged event moves a case to CLOSED or clears a hazard", () => {
    const s = readyToClose();
    const base = { sessionId: SESSION, caseId: CASE, simTime: s.now };
    s.append([{ ...base, type: "case_state_changed", actor: "system", from: "VERIFYING", to: "CLOSED", reason: null } as never]);
    expect(s.view()).toMatchObject({ state: "VERIFYING" });
    s.do({ type: "report_hazard", trigger: "smoke", source: "report", slot: 3 });
    for (const status of ["none", "signed_off", "asking"] as const) {
      s.append([{ ...base, type: "hazard_status_changed", actor: "partner", status, trigger: null, source: null, slot: null }]);
    }
    s.append([
      { ...base, type: "technician_sign_off", actor: "partner", technicianId: "tech-1", note: null },
      { ...base, type: "technician_sign_off", actor: "technician", technicianId: "intruder", note: null },
      { ...base, type: "case_state_changed", actor: "system", from: "HAZARD", to: "VERIFYING", reason: null },
    ]);
    expect(s.view()).toMatchObject({ state: "HAZARD", hazardStatus: "active" });
    expect(s.view().rejected).toHaveLength(7);
  });

  it("ignores events from another session", () => {
    const s = readyToClose();
    s.append([{ type: "case_state_changed", actor: "system", sessionId: "s2", caseId: CASE, simTime: s.now, from: "VERIFYING", to: "DIAGNOSING", reason: null }]);
    expect(s.view().state).toBe("VERIFYING");
  });
});

describe("source scan", () => {
  const files = ["core", "lib", "app"].flatMap(function collect(dir: string): string[] {
    return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? collect(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
  });

  it("case_closed is created in exactly one place: closeCase", () => {
    const created: string[] = [];
    const mentioned = new Set<string>();
    for (const file of files) {
      const name = relative(process.cwd(), join(process.cwd(), file)).replace(/\\/g, "/");
      const source = ts.createSourceFile(name, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node, inside: string): void => {
        const here = ts.isFunctionDeclaration(node) && node.name ? node.name.text : inside;
        if (ts.isStringLiteralLike(node) && node.text === "case_closed") {
          const inType = ts.isLiteralTypeNode(node.parent);
          const compared = ts.isCaseClause(node.parent) || ts.isBinaryExpression(node.parent);
          if (!inType && !compared && name !== "core/types.ts") created.push(`${name}:${here}`);
          mentioned.add(name);
        }
        ts.forEachChild(node, (child) => visit(child, here));
      };
      visit(source, "");
    }
    expect(created).toEqual(["core/verify/close.ts:closeCase"]);
    expect([...mentioned].sort()).toEqual(["core/case/fold.ts", "core/types.ts", "core/verify/close.ts"]);
  });
});

