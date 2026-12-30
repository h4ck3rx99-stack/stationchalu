import { describe, expect, it } from "vitest";
import { CAUSE_IDS, MAX_CHECKS_PER_ROUND, TOP_CAUSE_THRESHOLD, type CheckId } from "../../../core/types";
import { rank } from "../../../core/diagnose";
import { MINUTE, SECOND } from "../sim/helpers";
import { ALL_CHECKS, answer } from "./helpers";
import { runFlow, simReading, TIMED_CHECKS, truthfulAnswer } from "./sim-flow";

// C0 is left out: it means "not on our list", so it has no signs of its own.
const LISTED = CAUSE_IDS.filter((id) => id !== "C0");
const VARIANTS = ["seed-a", "seed-b", "seed-c"].flatMap((seed) =>
  [2, 3, 6].flatMap((minutes) =>
    [TIMED_CHECKS, ALL_CHECKS].map((checks) => ({ seed, afterMs: minutes * MINUTE, checks })),
  ),
);

describe("simulator readings with truthful answers", () => {
  it.each(LISTED)("%s ends first", (causeId) => {
    for (const options of VARIANTS) {
      const { ranking } = runFlow(causeId, options);
      expect(ranking[0].causeId, `${options.seed} ${options.afterMs}`).toBe(causeId);
    }
  });

  it.each(["C4", "C7"] as const)("%s reaches 80% within one round of checks", (causeId) => {
    for (const options of VARIANTS) {
      const { ranking, asked } = runFlow(causeId, options);
      expect(ranking[0].probability).toBeGreaterThanOrEqual(TOP_CAUSE_THRESHOLD);
      expect(asked.length).toBeLessThanOrEqual(MAX_CHECKS_PER_ROUND);
    }
  });

  it("gives the answers an honest partner would", () => {
    const swaps = (causeId: "C4" | "C6" | "C7") =>
      (["move_battery_to_good_slot", "put_good_battery_in_bad_slot", "reseat_connector"] as const).map(
        (id) => truthfulAnswer(causeId, id, 3 * MINUTE),
      );
    expect(swaps("C4")).toEqual(["charges", "does_not_charge", "does_not_charge"]);
    expect(swaps("C6").at(-1)).toBe("charges");
    expect(swaps("C7")).toEqual(["does_not_charge", "charges", "does_not_charge"]);
  });
});

describe("the first seconds of an outage", () => {
  it.each([5, 20, 29, 31])("ranks C10 first %s s in, before any check", (seconds) => {
    const { first, ranking } = runFlow("C10", { afterMs: seconds * SECOND });
    expect(first[0].causeId).toBe("C10");
    expect(ranking[0].causeId).toBe("C10");
  });
});

describe("one wrong answer", () => {
  const afterOne = (causeId: "C4" | "C7", checkId: CheckId, value: string) =>
    rank({ ...simReading(causeId, 3 * MINUTE), answers: [answer(checkId, value)] })[0];

  it.each([
    ["C4", "move_battery_to_good_slot", "does_not_charge"],
    ["C4", "put_good_battery_in_bad_slot", "charges"],
    ["C7", "move_battery_to_good_slot", "charges"],
  ] as const)("does not make a wrong cause confident: %s, %s", (causeId, checkId, value) => {
    expect(afterOne(causeId, checkId, value).probability).toBeLessThan(TOP_CAUSE_THRESHOLD);
  });

  it("KNOWN LIMIT: a good battery wrongly said to fail still makes C4 confident in a C7 case", () => {
    // The readings alone already put C4 near 65%, so this one answer is enough.
    // It was 87% before we allowed for mistakes. The gate is the backstop.
    const top = afterOne("C7", "put_good_battery_in_bad_slot", "does_not_charge");
    expect(top.causeId).toBe("C4");
    expect(top.probability).toBeGreaterThan(TOP_CAUSE_THRESHOLD);
    expect(top.probability).toBeLessThan(0.82);
  });

  it.each(["move_battery_to_good_slot", "put_good_battery_in_bad_slot", "reseat_connector"] as const)(
    "keeps a C4 case from ending confident in another cause when %s is wrong",
    (wrong) => {
      for (const options of VARIANTS) {
        const [top] = runFlow("C4", { ...options, wrong }).ranking;
        expect(top.causeId === "C4" || top.probability < TOP_CAUSE_THRESHOLD).toBe(true);
      }
    },
  );
});
