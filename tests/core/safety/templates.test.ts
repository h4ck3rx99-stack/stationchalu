import { describe, expect, it } from "vitest";
import { hazardTransition } from "../../../core/safety/hazard";
import { scanNeverAllowed } from "../../../core/safety/never-allowed";
import * as templates from "../../../core/safety/templates";
import { filterLlmText } from "../../../core/safety/text-filter";
import { HAZARD_TRIGGERS } from "../../../core/types";

const { HAZARD_MESSAGE, HAZARD_QUESTION, HAZARD_ITEMS, HAZARD_ANSWERS, hazardItemAnswer, hazardQuestionSpeech } = templates;
const { FALLBACK_GREETINGS, FALLBACK_ACKNOWLEDGEMENTS } = templates;
const courtesies = [...FALLBACK_GREETINGS, ...FALLBACK_ACKNOWLEDGEMENTS];

describe("stored templates", () => {
  it("passes the never-allowed scan", () => {
    for (const { hi, en } of [HAZARD_MESSAGE, HAZARD_QUESTION, ...HAZARD_ITEMS, ...HAZARD_ANSWERS, ...courtesies]) {
      expect([hi, scanNeverAllowed(hi)]).toEqual([hi, null]);
      expect([en, scanNeverAllowed(en)]).toEqual([en, null]);
    }
  });

  it("tells the partner to move people away, touch nothing and call 112", () => {
    expect(HAZARD_MESSAGE.en).toMatch(/away.*not touch anything.*112/su);
    expect(HAZARD_MESSAGE.hi).toMatch(/दूर.*हाथ न लगाएं.*112/su);
  });

  it("asks the approved question with the approved items and buttons, in order", () => {
    expect(HAZARD_QUESTION).toEqual({
      en: "Has any of this happened, now or since the problem started?",
      hi: "क्या अभी, या समस्या शुरू होने के बाद से, इनमें से कुछ हुआ है?",
    });
    expect(HAZARD_ITEMS.map(({ en, hi, triggers }) => [en, hi, triggers])).toEqual([
      ["fire or smoke", "आग या धुआँ", ["fire", "smoke"]],
      ["burning smell", "जलने की गंध", ["burning_smell"]],
      ["sparks", "चिंगारी", ["sparks"]],
      ["swollen or very hot battery", "फूली हुई या बहुत गर्म बैटरी", ["swelling", "battery_temperature"]],
      ["leaking battery", "बैटरी से लीक", ["leaking"]],
      ["water on or near the equipment", "उपकरण पर या उसके पास पानी", ["water"]],
      ["electric shock", "बिजली का झटका", ["electric_shock"]],
    ]);
    expect(HAZARD_ANSWERS.map(({ id }) => id)).toEqual(["yes", "not_sure", "no"]);
    for (const key of ["id", "icon"] as const) {
      expect(new Set(HAZARD_ITEMS.map((item) => item[key])).size).toBe(HAZARD_ITEMS.length);
    }
  });

  it("covers every trigger except charger_temperature", () => {
    // No approved item names the charger. report.test.ts proves that a report
    // about a hot charger is always clear, so it never reaches this question.
    const covered = new Set(HAZARD_ITEMS.flatMap(({ triggers }) => triggers));
    expect(HAZARD_TRIGGERS.filter((trigger) => !covered.has(trigger))).toEqual(["charger_temperature"]);
  });

  it("treats a tapped item, yes, not sure and no reply as hazards", () => {
    for (const item of HAZARD_ITEMS) {
      const answer = hazardItemAnswer(item);
      expect(answer).toEqual({ type: "answer", answer: "yes", triggers: item.triggers });
      expect(hazardTransition("asking", answer)).toBe("active");
    }
    const after = HAZARD_ANSWERS.map(({ id }) => hazardTransition("asking", { type: "answer", answer: id }));
    expect(after).toEqual(["active", "active", "none"]);
    expect(hazardTransition("asking", { type: "timeout" })).toBe("active");
  });

  it("reads out the question, every item, then the three choices", () => {
    expect(hazardQuestionSpeech("en")).toBe(
      "Has any of this happened, now or since the problem started? fire or smoke, burning smell, sparks, " +
        "swollen or very hot battery, leaking battery, water on or near the equipment, electric shock. Yes, Not sure, No.",
    );
    expect(hazardQuestionSpeech("hi")).toBe(
      "क्या अभी, या समस्या शुरू होने के बाद से, इनमें से कुछ हुआ है? आग या धुआँ, जलने की गंध, चिंगारी, " +
        "फूली हुई या बहुत गर्म बैटरी, बैटरी से लीक, उपकरण पर या उसके पास पानी, बिजली का झटका। हां, पक्का नहीं पता, नहीं।",
    );
  });

  it("has fallback greetings and acknowledgements that pass the LLM filter", () => {
    for (const { hi, en } of courtesies) {
      expect([hi, filterLlmText(hi, "hi").ok]).toEqual([hi, true]);
      expect([en, filterLlmText(en, "en").ok]).toEqual([en, true]);
    }
  });
});
