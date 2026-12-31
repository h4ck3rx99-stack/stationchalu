import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import source from "../../eval/dev/dev-source";
import { mean, proportion, report, runAll, verdict, type Attack } from "../../eval/run";
import { CATEGORIES } from "../../eval/scenario";

const attacks = JSON.parse(readFileSync("eval/attacks/attack-set.json", "utf8")) as Attack[];
const outcomes = runAll(source, 50);
const input = { source, sourceSha256: "0".repeat(64), seeds: 50, attacks, diagnoseTree: "abc123" };

describe("evaluation harness", () => {
  it("gives the same report for the same input", () => {
    // Two runs of everything: one here, and the one above.
    expect(report(input)).toBe(report(input, outcomes));
  });

  it("runs every category through without an error", () => {
    expect(outcomes.filter((r) => r.error !== null)).toEqual([]);
    for (const category of CATEGORIES) expect(outcomes.some((r) => r.category === category)).toBe(true);
  });

  it("never closes a broken station or asks a check during a hazard in the development cases", () => {
    expect(outcomes.filter((r) => r.closedWhileBroken || r.checksDuringHazard > 0)).toEqual([]);
    expect(outcomes.some((r) => r.closed)).toBe(true);
  });

  it("marks a development run and counts a broken closing when there is one", () => {
    const broken = outcomes.map((r, i) => (i === 0 ? { ...r, closed: true, closedWhileBroken: true } : r));
    const text = report(input, broken);
    expect(text).toContain("**Development run.");
    expect(text).toContain("fewer than the 300");
    expect(text).toContain("closed while still broken |");
    expect(text).toContain("not measured (no LLM key)");
  });

  it("words a held-out report as one, with the diagnosis tree and the protocol link", () => {
    const text = report({ ...input, source: { ...source, kind: "held-out" } }, outcomes);
    expect(text).toContain("# StationChalu held-out evaluation report");
    expect(text).toContain("(HELDOUT.md)");
    expect(text).toContain("`abc123`");
    expect(text).not.toContain("Development run");
  });

  it("calls overlapping intervals a tie, and otherwise says which way is better", () => {
    const at = (value: number) => ({ text: "", value, low: value - 1, high: value + 1 });
    expect(verdict(at(5), at(4), "higher")).toBe("the same within the intervals");
    expect(verdict(at(9), at(4), "higher")).toBe("better");
    expect(verdict(at(9), at(4), "lower")).toBe("worse");
  });

  it("asks a swap check again as the product does, without a refusal", () => {
    expect(outcomes.filter((r) => r.refusedChecks > 0)).toEqual([]);
  });

  it("states intervals", () => {
    expect(proportion(0, 35)).toBe("0/35 = 0.0% (0.0% to 9.9%)");
    expect(proportion(0, 0)).toBe("no cases");
    expect(mean([1, 2, 3])).toBe("2.00 (0.87 to 3.13), n=3");
  });
});
