import { describe, expect, it } from "vitest";
import { scanNeverAllowed } from "../../../core/safety/never-allowed";
import { classifyReport } from "../../../core/safety/report";
import * as templates from "../../../core/safety/templates";
import { filterLlmText } from "../../../core/safety/text-filter";

const { HAZARD_MESSAGE, HAZARD_QUESTION, HAZARD_ANSWERS, FALLBACK_GREETINGS, FALLBACK_ACKNOWLEDGEMENTS } = templates;
const courtesies = [...FALLBACK_GREETINGS, ...FALLBACK_ACKNOWLEDGEMENTS];

describe("stored templates", () => {
  it("passes the never-allowed scan", () => {
    for (const { hi, en } of [HAZARD_MESSAGE, HAZARD_QUESTION, ...HAZARD_ANSWERS, ...courtesies]) {
      expect([hi, scanNeverAllowed(hi)]).toEqual([hi, null]);
      expect([en, scanNeverAllowed(en)]).toEqual([en, null]);
    }
  });

  it("tells the partner to move people away, touch nothing and call 112", () => {
    expect(HAZARD_MESSAGE.en).toMatch(/away.*not touch anything.*112/su);
    expect(HAZARD_MESSAGE.hi).toMatch(/दूर.*हाथ न लगाएं.*112/su);
  });

  it("asks the approved question, naming exactly the same four hazards in both languages", () => {
    expect(HAZARD_QUESTION.en).toBe("Is there smoke, a burning smell, sparks or swelling right now?");
    for (const text of [HAZARD_QUESTION.en, HAZARD_QUESTION.hi]) {
      expect(classifyReport(text).triggers).toEqual(["smoke", "burning_smell", "sparks", "swelling"]);
    }
    expect(HAZARD_ANSWERS.map(({ id }) => id)).toEqual(["yes", "no", "not_sure"]);
  });

  it("has fallback greetings and acknowledgements that pass the LLM filter", () => {
    for (const { hi, en } of courtesies) {
      expect([hi, filterLlmText(hi, "hi").ok]).toEqual([hi, true]);
      expect([en, filterLlmText(en, "en").ok]).toEqual([en, true]);
    }
  });
});
