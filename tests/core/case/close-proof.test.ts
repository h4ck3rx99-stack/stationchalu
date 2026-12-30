import { expect, it, vi } from "vitest";
import type * as Gate from "../../../core/verify/gate";
import { readHistory } from "../../../core/sim";
import { closeCase } from "../../../core/verify";
import { CASE, MINUTE, STATION, Session } from "./helpers";

/** What a broken gate would claim. Null leaves the real gate alone. */
const claim = vi.hoisted(() => ({ current: null as number | null }));

vi.mock("../../../core/verify/gate", async (load) => {
  const real = await load<typeof Gate>();
  return {
    ...real,
    evaluateGate: (input: Gate.GateInput): Gate.GateReport => {
      const report = real.evaluateGate(input);
      if (claim.current === null) return report;
      const id = "charging_current_above_threshold";
      return {
        ...report,
        conditions: { ...report.conditions, [id]: { ...report.conditions[id], measured: claim.current } },
      };
    },
  };
});

it("closeCase never returns an event that the fold would reject, even if the gate itself were wrong", () => {
  const s = new Session();
  s.wait(MINUTE).report([3]);
  s.tapFixed();
  s.wait(4 * MINUTE);
  const close = () =>
    closeCase({ events: s.events, caseId: CASE, history: readHistory(s.events, STATION, 0, s.now), now: s.now });

  expect(close().event).not.toBeNull();
  // The gate says "passed" but carries a current of 0 A.
  claim.current = 0;
  const result = close();
  expect(result).toMatchObject({ event: null, report: { passed: false } });
  expect(result.problem).toContain("the measured current is too low");
  claim.current = null;
});
