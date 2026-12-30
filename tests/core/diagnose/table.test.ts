import { describe, expect, it } from "vitest";
import { CAUSE_IDS, CHECK_IDS } from "../../../core/types";
import { LIKELIHOODS, PRIORS } from "../../../core/diagnose";

describe("likelihood table", () => {
  it("has priors that add up to 1, all above zero, each with a reason", () => {
    expect(CAUSE_IDS.reduce((sum, id) => sum + PRIORS[id].p, 0)).toBeCloseTo(1, 12);
    for (const id of CAUSE_IDS) {
      expect(PRIORS[id].p).toBeGreaterThan(0);
      expect(PRIORS[id].reason).not.toBe("");
    }
  });

  it("covers every approved check", () => {
    for (const id of CHECK_IDS) expect(LIKELIHOODS).toHaveProperty(id);
  });

  for (const [id, block] of Object.entries(LIKELIHOODS)) {
    it(`${id}: values add up to 1 for every cause, none is 0, each row has a reason`, () => {
      const rows = Object.values(block);
      for (const cause of CAUSE_IDS) {
        expect(rows.reduce((sum, row) => sum + row.p[cause], 0), cause).toBeCloseTo(1, 12);
        for (const row of rows) expect(row.p[cause]).toBeGreaterThan(0);
      }
      for (const row of rows) expect(row.reason).not.toBe("");
    });
  }
});
