import { describe, expect, it } from "vitest";
import { CAUSE_IDS, CHECK_IDS, type CauseId } from "../../../core/types";
import { PRIORS, penalise, rank, type DiagnosisInput } from "../../../core/diagnose";
import { NOW, NO_VALUES, STALE_STATION, answer, p, station } from "./helpers";

const NOTHING: DiagnosisInput = { reading: null, affectedSlots: [], answers: [] };
/** Supply gone, nothing else known. */
const NO_SUPPLY = station({}, { supplyPresent: false, supplyVoltage: 0 }, NO_VALUES);

describe("hand-worked examples", () => {
  it("1. no evidence: the ranking is the priors", () => {
    const ranking = rank(NOTHING);
    for (const id of CAUSE_IDS) expect(p(ranking, id)).toBeCloseTo(PRIORS[id].p, 12);
    expect(ranking.slice(0, 3).map((c) => c.causeId)).toEqual(["C4", "C6", "C1"]);
  });

  it("2. neighbours are dark", () => {
    // prior x P(no | cause):
    // C0 .05x.10=.0050  C1 .12x.96=.1152  C2 .08x.05=.0040  C3 .08x.15=.0120
    // C4..C10: priors add to .67, x.07 = .0469
    // total .1831, so C1 = .1152/.1831 = .6292 and C2 = .0040/.1831 = .0218
    const ranking = rank({ ...NOTHING, answers: [answer("check_neighbour_power", "no")] });
    expect(p(ranking, "C1")).toBeCloseTo(0.6292, 4);
    expect(p(ranking, "C2")).toBeCloseTo(0.0218, 4);
  });

  it("3. neighbours have power", () => {
    // C0 .05x.90=.0450  C1 .12x.04=.0048  C2 .08x.95=.0760  C3 .08x.85=.0680
    // C4..C10: .67x.93 = .6231
    // total .8169, so C1 = .0048/.8169 = .0059 and C2 = .0760/.8169 = .0930
    const ranking = rank({ ...NOTHING, answers: [answer("check_neighbour_power", "yes")] });
    expect(p(ranking, "C1")).toBeCloseTo(0.0059, 4);
    expect(p(ranking, "C2")).toBeCloseTo(0.093, 4);
  });

  it("4. supply gone and neighbours dark, where the C0 floor applies", () => {
    // Fresh link is .85 for all but C10 (.03), so divide by .85: C10 gets x.0353.
    // prior x P(absent) x P(no):
    // C0 .05x.05x.10=.000250   C1 .12x.97x.96=.111744   C2 .08x.97x.05=.003880
    // C3 .08x.04x.15=.000480   C4..C9 .61x.01x.07=.000427   C10 .06x.0353x.01x.07=.000001
    // total .116782. C0 = .0021, lifted to .02. The rest share .98:
    // C1 = .98 x .111744/(.116782-.000250) = .98 x .95891 = .9397
    const ranking = rank({
      reading: NO_SUPPLY, affectedSlots: [], answers: [answer("check_neighbour_power", "no")],
    });
    expect(p(ranking, "C0")).toBeCloseTo(0.02, 12);
    expect(p(ranking, "C1")).toBeCloseTo(0.9397, 4);
  });

  it("5. supply gone and neighbours have power", () => {
    // C0 .0025x.90=.002250   C1 .1164x.04=.004656   C2 .0776x.95=.073720
    // C3 .0032x.85=.002720   C4..C9 .0061x.93=.005673   C10 .000021x.93=.000020
    // total .089039, so C2 = .073720/.089039 = .8280 and C0 = .0253 (above the floor)
    const ranking = rank({
      reading: NO_SUPPLY, affectedSlots: [], answers: [answer("check_neighbour_power", "yes")],
    });
    expect(p(ranking, "C2")).toBeCloseTo(0.828, 4);
    expect(p(ranking, "C0")).toBeCloseTo(0.0253, 4);
  });

  it("6. a good battery also fails in the bad slot", () => {
    // No readings to compare with, so the answer is unconfirmed and 1 in 5 of
    // them is taken to be the wrong way round: P = .8p + .2(1-p) = .2 + .6p.
    // C4 .2+.6x.96=.776 and C7 .2+.6x.05=.23, and so on.
    // C0 .05x.500=.02500  C1 .12x.782=.09384  C2 .08x.782=.06256  C3 .08x.590=.04720
    // C4 .17x.776=.13192  C5 .10x.680=.06800  C6 .16x.620=.09920  C7 .08x.230=.01840
    // C8 .08x.236=.01888  C9 .02x.290=.00580  C10 .06x.230=.01380
    // total .5846, so C4 = .13192/.5846 = .2257 and C7 = .01840/.5846 = .0315
    const ranking = rank({
      ...NOTHING, answers: [answer("put_good_battery_in_bad_slot", "does_not_charge")],
    });
    expect(p(ranking, "C4")).toBeCloseTo(0.2257, 4);
    expect(p(ranking, "C7")).toBeCloseTo(0.0315, 4);
  });

  it("7. everything stale", () => {
    // C10 .06x.97=.0582; all others .94x.15=.1410; total .1992
    // C10 = .0582/.1992 = .2922 and C4 = .17x.15/.1992 = .1280
    const ranking = rank({ reading: STALE_STATION, affectedSlots: [3], answers: [] });
    expect(p(ranking, "C10")).toBeCloseTo(0.2922, 4);
    expect(p(ranking, "C4")).toBeCloseTo(0.128, 4);
  });

  it("8. a failed charger fix, from the priors", () => {
    // C4 .17x.05=.0085; total 1-.17+.0085=.8385
    // C4 = .0085/.8385 = .0101 and C6 = .16/.8385 = .1908
    const ranking = penalise(rank(NOTHING), "C4");
    expect(p(ranking, "C4")).toBeCloseTo(0.0101, 4);
    expect(p(ranking, "C6")).toBeCloseTo(0.1908, 4);
    expect(ranking[0].causeId).toBe("C6");
  });
});

const flapping = [12, 0, 12, 0].map((current, i) => {
  const at = NOW - (3 - i) * 10_000;
  return station({ 3: { current } }, { readAt: at, lastSeen: at }, { lastSeen: at });
});

const TEXTBOOK: Record<CauseId, DiagnosisInput> = {
  // Two slots, odd current, good supply, and no check behaves as any listed cause would.
  C0: {
    reading: station({ 3: { current: 0.6 }, 5: { current: 0 } }), affectedSlots: [3],
    answers: [answer("move_battery_to_good_slot", "does_not_charge"),
      answer("put_good_battery_in_bad_slot", "does_not_charge"),
      answer("reseat_connector", "does_not_charge")],
  },
  C1: { reading: NO_SUPPLY, affectedSlots: [], answers: [answer("check_neighbour_power", "no")] },
  C2: { reading: NO_SUPPLY, affectedSlots: [], answers: [answer("check_neighbour_power", "yes")] },
  C3: { reading: station({}, { supplyVoltage: 170 }, { current: 0 }), affectedSlots: [3], answers: [] },
  C4: {
    reading: station({ 3: { current: 0, errorCode: "E1" } }), affectedSlots: [3],
    answers: [answer("put_good_battery_in_bad_slot", "does_not_charge")],
  },
  C5: {
    reading: station({ 3: { current: 0, errorCode: "E2", chargerTemp: 72 } }), affectedSlots: [3],
    answers: [answer("clear_vents", "were_blocked")],
  },
  C6: {
    reading: flapping[3], history: flapping, affectedSlots: [3],
    answers: [answer("reseat_connector", "charges")],
  },
  C7: {
    reading: station({ 3: { current: 0, voltage: 0, errorCode: "E3" } }), affectedSlots: [3],
    answers: [answer("move_battery_to_good_slot", "does_not_charge")],
  },
  C8: { reading: station({ 3: { current: 0.3, voltage: 32 } }), affectedSlots: [3], answers: [] },
  C9: { reading: station({ 3: { batteryTemp: 66, errorCode: "E4" } }), affectedSlots: [3], answers: [] },
  C10: { reading: STALE_STATION, affectedSlots: [], answers: [answer("look_slot_light", "green")] },
};

describe("textbook signs", () => {
  it.each(CAUSE_IDS)("%s wins on its own signs", (id) => {
    expect(rank(TEXTBOOK[id])[0].causeId).toBe(id);
  });

  it("splits C1 from C2 on the neighbours answer alone", () => {
    const before = rank({ reading: NO_SUPPLY, affectedSlots: [], answers: [] });
    // Supply alone keeps them in the ratio of their priors: .12/.08 = 1.5
    expect(p(before, "C1") / p(before, "C2")).toBeCloseTo(1.5, 9);
    expect(before[0].probability).toBeLessThan(0.8);
    expect(rank(TEXTBOOK.C1)[0].probability).toBeGreaterThan(0.8);
    expect(rank(TEXTBOOK.C2)[0].probability).toBeGreaterThan(0.8);
  });

  it("splits C4 from C7 on each battery swap", () => {
    const reading = station({ 3: { current: 0, errorCode: "E1" } });
    const ratio = (check: "move_battery_to_good_slot" | "put_good_battery_in_bad_slot", value: string) => {
      const ranking = rank({ reading, affectedSlots: [3], answers: [answer(check, value)] });
      return p(ranking, "C4") / p(ranking, "C7");
    };
    const before = rank({ reading, affectedSlots: [3], answers: [] });
    const start = p(before, "C4") / p(before, "C7");
    // Bayes: the ratio is multiplied by P(answer | C4) / P(answer | C7).
    // Unconfirmed, so 1 in 5 is the wrong way round: .95 -> .77, .05 -> .23, .04 -> .224, .96 -> .776.
    expect(ratio("move_battery_to_good_slot", "charges")).toBeCloseTo((start * 0.77) / 0.23, 6);
    expect(ratio("move_battery_to_good_slot", "does_not_charge")).toBeCloseTo((start * 0.23) / 0.77, 6);
    expect(ratio("put_good_battery_in_bad_slot", "charges")).toBeCloseTo((start * 0.224) / 0.77, 6);
    expect(ratio("put_good_battery_in_bad_slot", "does_not_charge")).toBeCloseTo((start * 0.776) / 0.23, 6);
  });
});

describe("unknown is not evidence", () => {
  it("stale readings raise C10 and leave the others in the ratio of their priors", () => {
    const ranking = rank({ reading: STALE_STATION, affectedSlots: [3], answers: [] });
    expect(p(ranking, "C10")).toBeGreaterThan(PRIORS.C10.p);
    for (const id of CAUSE_IDS.filter((c) => c !== "C10")) {
      expect(p(ranking, id)).toBeLessThan(PRIORS[id].p);
      expect(p(ranking, id) / p(ranking, "C4")).toBeCloseTo(PRIORS[id].p / PRIORS.C4.p, 9);
    }
  });

  it("not_sure moves no cause by more than 2 points, but is shown", () => {
    for (const input of [NOTHING, ...Object.values(TEXTBOOK)]) {
      const before = rank(input);
      for (const id of CHECK_IDS.filter((c) => !input.answers.some((a) => a.checkId === c))) {
        const after = rank({ ...input, answers: [...input.answers, answer(id, "not_sure")] });
        for (const cause of CAUSE_IDS) {
          expect(Math.abs(p(after, cause) - p(before, cause))).toBeLessThanOrEqual(0.02);
        }
        const shown = after[0].evidence.find((e) => e.observation.kind === "answer" && e.observation.checkId === id);
        expect(shown?.effect).toBe("neutral");
      }
    }
  });

  it("an answer id the table does not know changes nothing", () => {
    for (const value of ["purple", "toString", "__proto__"]) {
      const ranking = rank({ ...NOTHING, answers: [answer("look_slot_light", value)] });
      for (const id of CAUSE_IDS) expect(p(ranking, id)).toBeCloseTo(PRIORS[id].p, 12);
    }
  });
});

describe("one fact is counted once", () => {
  const probabilities = (input: DiagnosisInput) => rank(input).map((c) => [c.causeId, c.probability]);

  it("ignores the light, display and router when the sensors already say it", () => {
    const input = { reading: station({ 3: { current: 0, errorCode: "E1" } }), affectedSlots: [3], answers: [] } satisfies DiagnosisInput;
    expect(probabilities({
      ...input,
      answers: [answer("look_slot_light", "red"), answer("read_display_code", "code_shown"), answer("check_router_light", "on")],
    })).toEqual(probabilities(input));
  });

  it("uses the display but not the light when both were answered without sensors", () => {
    const display = answer("read_display_code", "code_shown");
    expect(probabilities({ ...NOTHING, answers: [display, answer("look_slot_light", "red")] }))
      .toEqual(probabilities({ ...NOTHING, answers: [display] }));
  });

  it("uses only the latest definite answer to a repeated check", () => {
    const early = answer("reseat_connector", "charges", { observedAtSimTime: 1 });
    const late = answer("reseat_connector", "does_not_charge", { observedAtSimTime: 2 });
    const unsure = answer("reseat_connector", "not_sure", { observedAtSimTime: 3 });
    expect(probabilities({ ...NOTHING, answers: [unsure, early, late, late] }))
      .toEqual(probabilities({ ...NOTHING, answers: [late] }));
  });
});

describe("explanations", () => {
  it("shows what raised and lowered a cause, strongest first, with the ratio", () => {
    const ranking = rank({ ...NOTHING, answers: [answer("check_neighbour_power", "no")] });
    const c1 = ranking.find((c) => c.causeId === "C1");
    // Others weighted by prior: (.1831-.1152)/.88 = .07716; .96/.07716 = 12.44
    expect(c1?.evidence[0].likelihoodRatio).toBeCloseTo(12.44, 2);
    expect(c1?.evidence[0].effect).toBe("raises");
    expect(ranking.find((c) => c.causeId === "C2")?.evidence[0].effect).toBe("lowers");
    for (const cause of rank(TEXTBOOK.C4)) {
      const sizes = cause.evidence.map((e) => Math.abs(Math.log(e.likelihoodRatio ?? 1)));
      expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    }
  });

  it("lists what is still unknown until it is answered", () => {
    const text = "Whether the neighbours have power";
    const unknowns = (input: DiagnosisInput) => rank(input).find((c) => c.causeId === "C1")?.unknowns;
    expect(unknowns({ ...TEXTBOOK.C1, answers: [] })).toContain(text);
    expect(unknowns({ ...TEXTBOOK.C1, answers: [answer("check_neighbour_power", "not_sure")] })).toContain(text);
    expect(unknowns(TEXTBOOK.C1)).not.toContain(text);
  });
});

describe("failed fixes", () => {
  it("drops even a certain cause below the 80% line, so diagnosis goes on", () => {
    const before = rank(TEXTBOOK.C1);
    const after = penalise(before, "C1");
    expect(p(after, "C1")).toBeLessThan(0.8);
    expect(after.reduce((sum, c) => sum + c.probability, 0)).toBeCloseTo(1, 12);
  });

  it("gives the same result through failedFixes and through penalise", () => {
    const viaInput = rank({ ...TEXTBOOK.C4, failedFixes: ["C6", "C4"] });
    const viaCall = penalise(penalise(rank(TEXTBOOK.C4), "C4"), "C6");
    for (const id of CAUSE_IDS) expect(p(viaInput, id)).toBeCloseTo(p(viaCall, id), 12);
  });
});

describe("order and ties", () => {
  it("gives an identical ranking whatever order the evidence arrives in", () => {
    const answers = [
      answer("check_neighbour_power", "yes", { observedAtSimTime: 1 }),
      answer("reseat_connector", "does_not_charge", { observedAtSimTime: 2 }),
      answer("reseat_connector", "charges", { observedAtSimTime: 2 }),
      answer("clear_vents", "were_clear", { observedAtSimTime: 3 }),
      answer("move_battery_to_good_slot", "charges", { observedAtSimTime: 4 }),
    ];
    const input = { ...TEXTBOOK.C6, failedFixes: ["C5", "C6"] as CauseId[] };
    const expected = rank({ ...input, answers });
    for (let shift = 1; shift < answers.length; shift += 1) {
      const turned = [...answers.slice(shift), ...answers.slice(0, shift)];
      expect(rank({ ...input, answers: turned })).toEqual(expected);
      expect(rank({ ...input, failedFixes: ["C6", "C5"], history: [...flapping].reverse(), answers: turned.reverse() })).toEqual(expected);
    }
  });

  it("breaks ties by cause number", () => {
    // C2, C3, C7 and C8 all start at .08.
    const tied = rank(NOTHING).map((c) => c.causeId).filter((id) => ["C2", "C3", "C7", "C8"].includes(id));
    expect(tied).toEqual(["C2", "C3", "C7", "C8"]);
  });
});
