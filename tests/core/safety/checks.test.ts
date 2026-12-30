import { describe, expect, it } from "vitest";
import { allowedChecks, CHECKS, type CheckContext } from "../../../core/safety/checks";
import { scanNeverAllowed } from "../../../core/safety/never-allowed";
import { CHECK_IDS, THRESHOLDS, type CheckId } from "../../../core/types";

const cool = { batteryTemp: 30, chargerTemp: 35 };
const context: CheckContext = {
  hazardStatus: "none",
  slot: cool,
  slotAvailable: true,
  supplyPresent: true,
  otherGoodSlot: cool,
  knownGoodBattery: cool,
};
const HANDLING: readonly CheckId[] = ["move_battery_to_good_slot", "put_good_battery_in_bad_slot", "reseat_connector"];

const reasons = (change: Partial<CheckContext>): Partial<Record<CheckId, string>> =>
  Object.fromEntries(
    allowedChecks({ ...context, ...change }).flatMap(({ check, reason }) => (reason ? [[check.id, reason.type]] : [])),
  );
const same = (ids: readonly CheckId[], reason: string) => Object.fromEntries(ids.map((id) => [id, reason]));

describe("approved checks", () => {
  it("has exactly the answer ids that diagnosis scores", () => {
    const ids = Object.fromEntries(CHECK_IDS.map((id) => [id, CHECKS[id].answers.map((answer) => answer.id)]));
    expect(ids).toEqual({
      look_slot_light: ["green", "red", "off", "not_sure"],
      check_neighbour_power: ["yes", "no", "not_sure"],
      read_display_code: ["code_shown", "no_code", "blank", "not_sure"],
      move_battery_to_good_slot: ["charges", "does_not_charge", "not_sure"],
      put_good_battery_in_bad_slot: ["charges", "does_not_charge", "not_sure"],
      reseat_connector: ["charges", "does_not_charge", "not_sure"],
      clear_vents: ["were_blocked", "were_clear", "not_sure"],
      check_router_light: ["on", "off", "not_sure"],
    });
  });

  it.each(CHECK_IDS)("%s is complete and passes the never-allowed scan", (id) => {
    const check = CHECKS[id];
    expect(check.id).toBe(id);
    expect(check.seconds).toBeGreaterThan(0);
    expect(check.picture).not.toBe("");
    expect(check.notAllowedWhen.map(({ type }) => type)).toContain("hazard_active");
    const texts = [
      check.textHi,
      check.textEn,
      ...check.answers.flatMap((answer) => [answer.labelHi, answer.labelEn]),
      ...check.notAllowedWhen.flatMap((condition) => [condition.reasonHi, condition.reasonEn]),
    ];
    for (const text of texts) {
      expect(text.trim()).not.toBe("");
      expect([text, scanNeverAllowed(text)]).toEqual([text, null]);
    }
  });
});

describe("allowedChecks", () => {
  it("allows all 8 checks when everything is known and normal", () => {
    expect(allowedChecks(context).map(({ check }) => check.id)).toEqual([...CHECK_IDS]);
    expect(reasons({})).toEqual({});
    expect(reasons({ hazardStatus: "signed_off" })).toEqual({});
  });

  it.each(["asking", "active"] as const)("blocks every check while the hazard is %s", (hazardStatus) => {
    expect(reasons({ hazardStatus })).toEqual(same(CHECK_IDS, "hazard_active"));
  });

  it("blocks every check on a hazard reading, even before the status changes", () => {
    const slot = { ...cool, batteryTemp: THRESHOLDS.batteryHazardTempC };
    expect(reasons({ slot })).toEqual(same(CHECK_IDS, "hazard_active"));
  });

  it.each([
    ["battery", { batteryTemp: THRESHOLDS.batteryNormalMaxTempC + 0.1, chargerTemp: 30 }],
    ["charger", { batteryTemp: 30, chargerTemp: THRESHOLDS.chargerNormalMaxTempC + 0.1 }],
    ["battery, charger unknown", { batteryTemp: 50, chargerTemp: null }],
  ])("blocks handling when the temperature is above normal: %s", (_name, slot) => {
    expect(reasons({ slot })).toEqual(same(HANDLING, "battery_unfit_to_handle"));
  });

  it.each([
    ["just below", THRESHOLDS.chargerCriticalTempC - 0.1, same(HANDLING, "battery_unfit_to_handle")],
    ["at", THRESHOLDS.chargerCriticalTempC, same(CHECK_IDS, "hazard_active")],
    ["above", THRESHOLDS.chargerCriticalTempC + 0.1, same(CHECK_IDS, "hazard_active")],
    ["at the C5 level", THRESHOLDS.chargerOverheatTempC, same(HANDLING, "battery_unfit_to_handle")],
  ])("keeps clear_vents for a warm charger until the critical limit: %s", (_name, chargerTemp, expected) => {
    expect(reasons({ slot: { ...cool, chargerTemp } })).toEqual(expected);
  });

  it("allows handling exactly at the normal maximum", () => {
    const { batteryNormalMaxTempC: batteryTemp, chargerNormalMaxTempC: chargerTemp } = THRESHOLDS;
    expect(reasons({ slot: { batteryTemp, chargerTemp } })).toEqual({});
  });

  it.each([
    { batteryTemp: null, chargerTemp: 30 },
    { batteryTemp: 30, chargerTemp: null },
    { batteryTemp: Number.NaN, chargerTemp: 30 },
  ])("blocks handling when a temperature is unknown: %o", (slot) => {
    expect(reasons({ slot })).toEqual(same(HANDLING, "reading_unknown"));
  });

  it("also looks at the other slot and the good battery", () => {
    expect(reasons({ otherGoodSlot: { ...cool, chargerTemp: 60 } })).toEqual({
      move_battery_to_good_slot: "battery_unfit_to_handle",
    });
    expect(reasons({ knownGoodBattery: { ...cool, batteryTemp: null } })).toEqual({
      put_good_battery_in_bad_slot: "reading_unknown",
    });
  });

  it("gives the reason when something needed is missing", () => {
    expect(reasons({ otherGoodSlot: null })).toEqual({ move_battery_to_good_slot: "no_other_slot" });
    expect(reasons({ knownGoodBattery: null })).toEqual({ put_good_battery_in_bad_slot: "no_known_good_battery" });
    expect(reasons({ supplyPresent: false })).toEqual(same(HANDLING, "power_absent"));
    expect(reasons({ supplyPresent: null })).toEqual({});
    expect(reasons({ slotAvailable: false })).toEqual(
      same(["put_good_battery_in_bad_slot", "reseat_connector"], "slot_unavailable"),
    );
  });
});
