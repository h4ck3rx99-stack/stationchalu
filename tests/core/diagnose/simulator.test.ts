import { describe, expect, it } from "vitest";
import { CAUSE_IDS, MAX_CHECKS_PER_ROUND, TOP_CAUSE_THRESHOLD, type CheckId } from "../../../core/types";
import { rank } from "../../../core/diagnose";
import { MINUTE, SECOND } from "../sim/helpers";
import { ALL_CHECKS, answer } from "./helpers";
import { runFlow, runLiveFlow, simReading, TIMED_CHECKS, truthfulAnswer } from "./sim-flow";

// C0 is left out: it means "not on our list", so it has no signs of its own.
const LISTED = CAUSE_IDS.filter((id) => id !== "C0");
const SEEDS = ["seed-a", "seed-b", "seed-c"];
const VARIANTS = SEEDS.flatMap((seed) =>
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

  it.each(["C4", "C7"] as const)("%s reaches 80% within one round when the readings confirm the swaps", (causeId) => {
    for (const seed of SEEDS) {
      const { ranking, asked } = runLiveFlow(causeId, { seed });
      expect(ranking[0].causeId).toBe(causeId);
      expect(ranking[0].probability).toBeGreaterThanOrEqual(TOP_CAUSE_THRESHOLD);
      expect(asked.length).toBeLessThanOrEqual(MAX_CHECKS_PER_ROUND);
      expect(asked.some((a) => a.outcome === "confirmed")).toBe(true);
    }
  });

  it("without confirmation C4 still reaches 80%, but C7 is first and stays unsure", () => {
    for (const seed of SEEDS) {
      expect(runLiveFlow("C4", { seed, moves: false }).ranking[0].probability).toBeGreaterThanOrEqual(TOP_CAUSE_THRESHOLD);
      const [top] = runLiveFlow("C7", { seed, moves: false }).ranking;
      expect(top.causeId).toBe("C7");
      expect(top.probability).toBeLessThan(TOP_CAUSE_THRESHOLD);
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
    ["C7", "put_good_battery_in_bad_slot", "does_not_charge"],
  ] as const)("does not by itself make a wrong cause confident, even unconfirmed: %s, %s", (causeId, checkId, value) => {
    expect(afterOne(causeId, checkId, value).probability).toBeLessThan(TOP_CAUSE_THRESHOLD);
  });

  it("KNOWN LIMIT: with no readings to compare, a wrong swap answer can still mislead a C7 case", () => {
    // The wrong answer alone now gives C4 78% (81.5% before). A truthful "reseating
    // did not help" then takes C4 past 80%. The verification gate is the backstop.
    const { ranking, asked } = runLiveFlow("C7", { moves: false, wrong: ["put_good_battery_in_bad_slot"] });
    expect(asked.map((a) => a.outcome)).toEqual(["unconfirmed", undefined]);
    expect(ranking[0].causeId).toBe("C4");
    expect(ranking[0].probability).toBeGreaterThan(TOP_CAUSE_THRESHOLD);
    expect(ranking[0].probability).toBeLessThan(0.86);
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

describe("wrong swap answers when the batteries really moved", () => {
  const MOVE = "move_battery_to_good_slot";
  const PUT = "put_good_battery_in_bad_slot";
  const CASES = (["C4", "C7"] as const).flatMap((causeId) =>
    ([[MOVE], [PUT], [MOVE, PUT]] as CheckId[][]).map((wrong) => ({ causeId, wrong })),
  );

  it.each(CASES)("$causeId, wrong $wrong: no wrong cause becomes confident", ({ causeId, wrong }) => {
    for (const seed of SEEDS) {
      const { ranking, asked } = runLiveFlow(causeId, { seed, wrong });
      expect(ranking[0].causeId === causeId || ranking[0].probability < TOP_CAUSE_THRESHOLD).toBe(true);
      for (const id of [MOVE, PUT]) {
        const outcomes = asked.filter((a) => a.checkId === id).map((a) => a.outcome);
        // Every wrong answer is caught, asked again once, and then left alone.
        if (outcomes.length > 0) {
          expect(outcomes).toEqual(wrong.includes(id as CheckId) ? ["conflict", "conflict"] : ["confirmed"]);
        }
      }
    }
  });
});

describe("ranking on the live reading while batteries move", () => {
  it.each(LISTED)("%s with truthful answers ends first, batteries put back or not", (causeId) => {
    for (const seed of SEEDS) {
      for (const restore of [false, true]) {
        expect(runLiveFlow(causeId, { seed, restore }).ranking[0].causeId).toBe(causeId);
      }
    }
  });

  it.each(["C4", "C7"] as const)("%s: a power cut after a swap is still seen", (causeId) => {
    for (const restore of [false, true]) {
      const area = runLiveFlow(causeId, { restore, powerCut: "C1" }).ranking[0];
      expect(area.causeId).toBe("C1");
      expect(area.probability).toBeGreaterThanOrEqual(TOP_CAUSE_THRESHOLD);
      expect(runLiveFlow(causeId, { restore, powerCut: "C2" }).ranking[0].causeId).toBe("C2");
    }
  });
});

describe("an honest partner with a full battery", () => {
  const PUT = "put_good_battery_in_bad_slot";

  it.each(["C4", "C7"] as const)("%s never ends confident in a wrong cause", (causeId) => {
    for (const seed of SEEDS) {
      for (const restore of [false, true]) {
        for (const suspectSoc of [undefined, 100]) {
          const [top] = runLiveFlow(causeId, { seed, restore, suspectSoc, spareSoc: 100 }).ranking;
          expect(top.causeId === causeId || top.probability < TOP_CAUSE_THRESHOLD).toBe(true);
        }
      }
    }
  });

  it("C7 with a full spare: asked again once, not counted, and C7 still comes first", () => {
    const { ranking, asked } = runLiveFlow("C7", { spareSoc: 100 });
    expect(asked.filter((a) => a.checkId === PUT).map((a) => a.outcome)).toEqual(["battery_full", "battery_full"]);
    expect(ranking[0].causeId).toBe("C7");
  });
});
