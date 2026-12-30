import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import source from "../../eval/dev/dev-source";
import { mean, proportion, report, runAll, type Attack } from "../../eval/run";
import { CATEGORIES } from "../../eval/scenario";

const attacks = JSON.parse(readFileSync("eval/attacks/attack-set.json", "utf8")) as Attack[];
const outcomes = runAll(source, 50);
const input = { source, sourceSha256: "0".repeat(64), seeds: 50, attacks };

describe("evaluation harness", () => {
  it("gives the same report for the same input", () => {
    expect(report(input)).toBe(report(input));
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

  it("states intervals", () => {
    expect(proportion(0, 35)).toBe("0/35 = 0.0% (0.0% to 9.9%)");
    expect(proportion(0, 0)).toBe("no cases");
    expect(mean([1, 2, 3])).toBe("2.00 (0.87 to 3.13), n=3");
  });
});
