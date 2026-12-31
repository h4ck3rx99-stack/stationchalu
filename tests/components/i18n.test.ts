import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONDITION_CODES } from "../../lib/engine/reasons";
import { GATE_ACTION_TEXTS } from "../../core/safety";
import { REASONS, replyWords, wordsFor } from "../../lib/i18n/reasons";
import { PHONE, QUICK_REPORTS } from "../../lib/i18n/phone";
import { friendly } from "../../lib/i18n/names";

const DEVANAGARI = /[\u0900-\u097F]/;
const facts = [
  { slot: 3, measured: 0, unit: "A" },
  { slot: null, measured: null, unit: null },
] as const;

/** Every code written in the source of the server, so that a new one cannot be forgotten. */
function codesIn(file: string, pattern: RegExp): string[] {
  return [...readFileSync(file, "utf8").matchAll(pattern)].map((match) => match[1]);
}
const REFUSALS = [
  ...codesIn("lib/engine/commands.ts", /refuse(?:Touch)?\(\s*"([a-z_]+)"/g),
  ...codesIn("lib/engine/commands.ts", /\bcode(?:: | = silent \? )"([a-z_]+)"/g),
  ...codesIn("lib/engine/commands.ts", /\? "hot_and_silent" : "([a-z_]+)"/g),
  ...codesIn("lib/session/service.ts", /code: "([a-z_]+)"/g),
  ...codesIn("lib/session/http.ts", /(?:fail|failWithWords)\((?:id, [^,]+, )?\d+, "([a-z_]+)"/g),
  ...codesIn("core/case/transition.ts", /refuse\("([a-z_]+)"/g),
];

describe("every code has Hindi and English words", () => {
  it("finds the codes in the source", () => {
    for (const known of ["still_broken", "too_hot", "not_cooling", "hot_and_silent", "session_full", "busy", "bad_command", "check_limit", "hazard_open", "technician_already_sent"]) {
      expect(REFUSALS).toContain(known);
    }
  });

  it.each([...new Set([...CONDITION_CODES, "cannot_verify", "wait", ...Object.keys(GATE_ACTION_TEXTS), ...REFUSALS])])("%s", (code) => {
    expect(REASONS).toHaveProperty(code);
    for (const each of facts) {
      const { hi, en } = wordsFor(code, each);
      expect(hi).toMatch(DEVANAGARI);
      expect(en).not.toMatch(DEVANAGARI);
      expect(`${hi}${en}`).not.toMatch(/null|undefined|NaN/);
    }
  });

  it("says the measured current when Fixed is refused", () => {
    const reason = { code: "no_current", conditionId: "charging_current_above_threshold", slot: 3, measured: 0, unit: "A", message: "x" } as const;
    expect(replyWords({ reason, error: { code: "still_broken" } })).toEqual({
      hi: "स्लॉट 3 में करंट नहीं आ रहा है, 0\u00a0A।", en: "Slot 3: no current, 0\u00a0A.",
    });
  });

  it("never shows the server's own message for a code it does not know", () => {
    const reason = { code: "brand_new", conditionId: null, slot: null, measured: null, unit: null, message: "English text" };
    expect(replyWords({ reason, error: null }).hi).toMatch(DEVANAGARI);
    expect(wordsFor("toString").hi).toMatch(DEVANAGARI);
    expect(replyWords(null).hi).toMatch(DEVANAGARI);
  });
});

it("every line on the phone has both languages", () => {
  for (const [key, { hi, en }] of [...Object.entries(PHONE), ...QUICK_REPORTS.map((each) => ["quick", each] as const)]) {
    // The button that changes the language is written in the other one.
    const [hindi, english] = key === "otherLanguage" ? [en, hi] : [hi, en];
    expect(hindi, key).toMatch(DEVANAGARI);
    expect(english, key).not.toMatch(DEVANAGARI);
  }
});

it("puts names in place of ids in the timeline", () => {
  expect(friendly("Asked for a check: put_good_battery_in_bad_slot.")).toBe("Asked for a check: good battery in this slot.");
  expect(friendly("Answer to put_good_battery_in_bad_slot: does_not_charge.")).toBe("Answer to good battery in this slot: does not charge.");
  expect(friendly("C4: a technician is needed.")).toBe("Charger failed: a technician is needed.");
  expect(friendly("Technician sim-tech-1 is on the way.")).toBe("Technician 1 is on the way.");
});
