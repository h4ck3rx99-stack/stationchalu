import { describe, expect, it } from "vitest";
import { CAUSE_IDS, CHECK_IDS } from "../../../core/types";
import { LIKELIHOODS, PRIORS } from "../../../core/diagnose";
import { likelihood } from "../../../core/diagnose/likelihoods";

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

  it("adds up to 1 for swap answers at every level of confirmation", () => {
    for (const id of ["move_battery_to_good_slot", "put_good_battery_in_bad_slot"] as const) {
      for (const backing of ["confirmed", "unconfirmed"] as const) {
        for (const cause of CAUSE_IDS) {
          const [yes, no] = ["charges", "does_not_charge"].map((v) => likelihood(id, [v], cause, backing) ?? 0);
          expect(yes + no).toBeCloseTo(1, 12);
          expect(Math.min(yes, no)).toBeGreaterThan(0);
        }
      }
    }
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
