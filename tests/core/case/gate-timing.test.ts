import { describe, expect, it } from "vitest";
import type { CaseClosedEvent } from "../../../core/types";
import { readHistory } from "../../../core/sim";
import { closeCase } from "../../../core/verify";
import { CASE, MINUTE, SECOND, STATION, Session } from "./helpers";

describe("the real reason at once", () => {
  it("says there is no current the moment Fixed is tapped, between two readings", () => {
    const s = new Session();
    s.inject("C4", 3);
    s.wait(MINUTE + 1_234).toTechnician("C4", [3]);
    s.do({ type: "partner_says_fixed", slot: 3, note: null });
    const result = s.gate();
    if (!result.ok || result.gate === null) throw new Error("expected a report");
    expect(result.events).toEqual([]);
    expect(result.gate).toMatchObject({ passed: false, outcome: "waiting", heldSimMs: 0, readingTimes: [] });
    expect(result.gate.failures[0]).toMatchObject({ conditionId: "charging_current_above_threshold", slot: 3, status: "fail", measured: 0 });
    expect(result.gate.failures[0].message).toContain("Slot 3: no current, 0 A");
  });

  it("lists current first once readings arrive, and in the reason for going back", () => {
    const s = new Session();
    s.inject("C4", 3);
    s.wait(MINUTE).toTechnician("C4", [3]);
    s.do({ type: "partner_says_fixed", slot: 3, note: null });
    const result = s.wait(5 * SECOND).gate();
    expect(result.ok && result.gate?.failures[0].message).toContain("Slot 3: no current, 0 A");
    s.wait(3 * MINUTE).gate();
    expect(JSON.stringify(s.events.at(-1))).toContain("C4: verification failed. Slot 3: no current, 0 A");
  });

  it("an old good reading never helps to pass", () => {
    const s = new Session();
    s.wait(10 * MINUTE + 1).report([3]);
    s.tapFixed();
    const tapped = s.now;
    s.wait(3 * MINUTE - 1);
    const history = readHistory(s.events, STATION, 0, s.now);
    expect(closeCase({ events: s.events, caseId: CASE, history, now: s.now }).event).toBeNull();
    s.wait(5 * SECOND);
    const { event } = closeCase({ events: s.events, caseId: CASE, history: readHistory(s.events, STATION, 0, s.now), now: s.now });
    expect(event?.evidence.windowStartSimTime).toBeGreaterThanOrEqual(tapped);
  });
});

describe("the newest reading is at most one read interval old", () => {
  const ready = () => {
    const s = new Session();
    s.report([3]);
    s.tapFixed();
    s.wait(4 * MINUTE);
    return s;
  };
  const closeAfter = (s: Session, silence: number) => {
    const history = readHistory(s.events, STATION, 0, s.now);
    return closeCase({ events: s.events, caseId: CASE, history, now: s.now + silence });
  };

  it("passes at 5 s and refuses just after", () => {
    expect(closeAfter(ready(), 5 * SECOND).event).not.toBeNull();
    expect(closeAfter(ready(), 5 * SECOND + 1).event).toBeNull();
    expect(closeAfter(ready(), 14 * SECOND).event).toBeNull();
  });

  it("the fold rejects a closing event with an older last reading", () => {
    const s = ready();
    const { event } = closeAfter(s, 0);
    if (event === null) throw new Error("expected a pass");
    const late = structuredClone(event) as unknown as { simTime: number; evidence: { gate: { evaluatedAtSimTime: number } } };
    late.simTime += 6 * SECOND;
    late.evidence.gate.evaluatedAtSimTime = late.simTime;
    s.append([late as unknown as Omit<CaseClosedEvent, "seq">]);
    expect(s.view()).toMatchObject({ state: "VERIFYING", rejected: [{ accepted: false }] });
  });
});
