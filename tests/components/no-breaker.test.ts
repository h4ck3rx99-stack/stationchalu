import { describe, expect, it } from "vitest";
import * as safety from "../../core/safety";
import { LINK } from "../../lib/i18n/link";
import { NEEDS_DECISION } from "../../lib/i18n/names";
import { PHONE, QUICK_REPORTS } from "../../lib/i18n/phone";
import { REASONS, wordsFor } from "../../lib/i18n/reasons";

/** Every string in a value, whatever its shape. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(strings);
}

/** All the stored texts that a partner can see or hear, and what operations are told to say to them. */
const TEXTS: Readonly<Record<string, readonly string[]>> = {
  "checks, templates and gate actions": strings({ ...safety }),
  "the phone": strings([PHONE, QUICK_REPORTS]),
  "reasons and refusals": Object.keys(REASONS).flatMap((code) => strings(wordsFor(code, { slot: 3, measured: 1, unit: "A" }))),
  "every screen": strings(LINK),
  "operations": strings(NEEDS_DECISION),
};

const BREAKER = /breaker|\bmcb\b|\bfuse|\btrip(?:s|ped)?\b|\bmains?\b|distribution (?:box|board)|ब्रेकर|एमसीबी|फ्यूज|फ़्यूज़|ट्रिप|मेन स्विच|मेन लाइन/iu;
const SWITCH = /switch|स्विच/iu;

describe("a partner is never asked to touch the breaker, although a trip is what we suspect", () => {
  it.each(Object.entries(TEXTS))("%s", (_name, texts) => {
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.filter((text) => BREAKER.test(text))).toEqual([]);
  });
  it("the only switch in any text is the one of a slot, in the approved reseat check", () => {
    const { textHi, textEn } = safety.CHECKS.reseat_connector;
    expect(new Set(Object.values(TEXTS).flat().filter((text) => SWITCH.test(text)))).toEqual(new Set([textHi, textEn]));
    expect([textEn, textHi]).toEqual([expect.stringContaining("switch the slot off"), expect.stringContaining("स्लॉट का स्विच")]);
  });
  it("would notice one", () => {
    for (const text of ["Please reset the breaker.", "कृपया एमसीबी चालू कीजिए।", "The supply has tripped."]) expect(text).toMatch(BREAKER);
  });
});
