import { describe, expect, it } from "vitest";
import { CHECK_IDS, type CheckId } from "../../../core/types";
import { nextCheck, rank, shouldStop, type AskedCheck, type CheckHistory } from "../../../core/diagnose";
import { expectedGainBits } from "../../../core/diagnose/next-check";
import { ALL_CHECKS, NO_VALUES, STALE_STATION, answer, check, station } from "./helpers";

const NEW: CheckHistory = { currentRound: 1, asked: [] };
const asked = (checkId: CheckId, round = 1, value: string | null = "not_sure"): AskedCheck => ({ checkId, round, answer: value });

const PRIOR = rank({ reading: null, affectedSlots: [], answers: [] });
const NO_SUPPLY = rank({
  reading: station({}, { supplyPresent: false, supplyVoltage: 0 }, NO_VALUES), affectedSlots: [], answers: [],
});
const DEAD_SLOT = rank({ reading: station({ 3: { current: 0, errorCode: "E1" } }), affectedSlots: [3], answers: [] });
const SURE = rank({
  reading: station({}, { supplyPresent: false, supplyVoltage: 0 }, NO_VALUES), affectedSlots: [],
  answers: [answer("check_neighbour_power", "no")],
});

describe("nextCheck", () => {
  it("works out the expected gain by hand for two equally likely causes", () => {
    // C1 and C2 at .5 each, so 1 bit of uncertainty. Neighbours:
    // P(yes) = .5x.04+.5x.95 = .495 -> C1 .0404, C2 .9596 -> .2444 bits left
    // P(no)  = .5x.96+.5x.05 = .505 -> C1 .9505, C2 .0495 -> .2842 bits left
    // gain = 1 - (.495x.2444 + .505x.2842) = 1 - .2645 = .7355
    const even = PRIOR.map((c) => ({ ...c, probability: c.causeId === "C1" || c.causeId === "C2" ? 0.5 : 0 }));
    expect(expectedGainBits(even, "check_neighbour_power")).toBeCloseTo(0.7355, 3);
  });

  it("asks about the neighbours when the supply is gone", () => {
    expect(nextCheck(NO_SUPPLY, ALL_CHECKS, NEW)?.id).toBe("check_neighbour_power");
  });

  it("asks for a battery swap or a reseat when one slot is dead", () => {
    expect(["move_battery_to_good_slot", "put_good_battery_in_bad_slot", "reseat_connector"])
      .toContain(nextCheck(DEAD_SLOT, ALL_CHECKS, NEW)?.id);
  });

  it("counts gain per second, so a slow check loses to a quick one", () => {
    const first = nextCheck(DEAD_SLOT, ALL_CHECKS, NEW);
    const slowed = ALL_CHECKS.map((c) => (c.id === first?.id ? check(c.id, 3000) : c));
    expect(nextCheck(DEAD_SLOT, slowed, NEW)?.id).not.toBe(first?.id);
  });

  it("returns only checks it was given, and null when given none", () => {
    for (const only of ALL_CHECKS) {
      expect([only, null]).toContain(nextCheck(PRIOR, [only], NEW));
    }
    expect(nextCheck(PRIOR, [], NEW)).toBeNull();
  });

  it("does not repeat a check in the same round, even after not_sure or while waiting", () => {
    for (const value of ["not_sure", "yes", null]) {
      const history = { currentRound: 1, asked: [asked("check_neighbour_power", 1, value)] };
      expect(nextCheck(NO_SUPPLY, [check("check_neighbour_power")], history)).toBeNull();
    }
  });

  it("may ask again in a later round, but prefers a new check that is as good", () => {
    const history = { currentRound: 2, asked: [asked("put_good_battery_in_bad_slot", 1, "does_not_charge")] };
    expect(nextCheck(DEAD_SLOT, [check("put_good_battery_in_bad_slot")], history)?.id).toBe("put_good_battery_in_bad_slot");
    expect(nextCheck(DEAD_SLOT, [check("put_good_battery_in_bad_slot"), check("move_battery_to_good_slot")], history)?.id)
      .toBe("move_battery_to_good_slot");
  });

  it("does not ask for what the sensors already show, but does when they are stale", () => {
    const panel = [check("look_slot_light"), check("read_display_code"), check("check_router_light")];
    expect(nextCheck(DEAD_SLOT, panel, NEW)).toBeNull();
    const stale = rank({ reading: STALE_STATION, affectedSlots: [3], answers: [] });
    expect(nextCheck(stale, panel, NEW)).not.toBeNull();
  });

  it("does not depend on the order of the allowed checks", () => {
    expect(nextCheck(PRIOR, [...ALL_CHECKS].reverse(), NEW)?.id).toBe(nextCheck(PRIOR, ALL_CHECKS, NEW)?.id);
  });
});

describe("shouldStop", () => {
  const four = CHECK_IDS.slice(0, 4).map((id) => asked(id));

  it("goes on while there is something useful to ask", () => {
    expect(shouldStop(DEAD_SLOT, ALL_CHECKS, NEW)).toEqual({
      stop: false, reason: null, topCause: "C4", caseLimitReached: false,
    });
  });

  it("stops at 80%, not just below", () => {
    const [first, ...others] = PRIOR;
    const at = (probability: number) => [
      { ...first, probability },
      ...others.map((c) => ({ ...c, probability: (c.probability * (1 - probability)) / (1 - first.probability) })),
    ];
    expect(shouldStop(SURE, ALL_CHECKS, NEW)).toMatchObject({ stop: true, reason: "top_cause_confident", topCause: "C1" });
    expect(shouldStop(at(0.8), ALL_CHECKS, NEW).reason).toBe("top_cause_confident");
    expect(shouldStop(at(0.799), ALL_CHECKS, NEW).reason).toBeNull();
  });

  it("stops when no useful check is left", () => {
    expect(shouldStop(DEAD_SLOT, [], NEW)).toMatchObject({ stop: true, reason: "no_useful_check" });
  });

  it("stops after 4 checks in this round, and starts again in the next", () => {
    expect(shouldStop(PRIOR, ALL_CHECKS, { currentRound: 1, asked: four.slice(0, 3) }).stop).toBe(false);
    expect(shouldStop(PRIOR, ALL_CHECKS, { currentRound: 1, asked: four }).reason).toBe("round_limit");
    expect(shouldStop(PRIOR, ALL_CHECKS, { currentRound: 2, asked: four }).stop).toBe(false);
  });

  it("stops after 6 checks in the case, and says so even when confident", () => {
    const six = [...four, asked("clear_vents", 2), asked("reseat_connector", 2)];
    expect(shouldStop(PRIOR, ALL_CHECKS, { currentRound: 2, asked: six.slice(0, 5) }).stop).toBe(false);
    expect(shouldStop(PRIOR, ALL_CHECKS, { currentRound: 2, asked: six }))
      .toMatchObject({ stop: true, reason: "case_limit", caseLimitReached: true });
    expect(shouldStop(SURE, ALL_CHECKS, { currentRound: 2, asked: six }))
      .toMatchObject({ reason: "top_cause_confident", caseLimitReached: true });
  });
});
