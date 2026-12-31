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
  /** The danger message without its approved last line. */
  const warning = {
    hi: HAZARD_MESSAGE.hi.replace(templates.HAZARD_TECHNICIAN.hi, ""),
    en: HAZARD_MESSAGE.en.replace(templates.HAZARD_TECHNICIAN.en, ""),
  };

  it("says 'safe' only in the approved line, which the scan for other texts still refuses", () => {
    for (const { hi, en } of [templates.HAZARD_TECHNICIAN, templates.HAZARD_TECHNICIAN_HERE]) {
      // Only somebody at the station may say so: a text from the LLM may not even use the word.
      expect([scanNeverAllowed(hi), scanNeverAllowed(en)]).toEqual(["safety_claim", "safety_claim"]);
      expect(scanNeverAllowed(hi.split("।")[0])).toBeNull();
      expect(scanNeverAllowed(en.split(".")[0])).toBeNull();
      expect(hi).toContain("जब तक आपको सुरक्षित न बताया जाए, दूर रहें।");
      expect(en).toContain("Stay away until you are told it is safe.");
    }
  });

  it("passes the never-allowed scan", () => {
    for (const { hi, en } of [warning, HAZARD_QUESTION, ...HAZARD_ITEMS, ...HAZARD_ANSWERS, ...courtesies]) {
      expect([hi, scanNeverAllowed(hi)]).toEqual([hi, null]);
      expect([en, scanNeverAllowed(en)]).toEqual([en, null]);
    }
  });

  it("tells the partner to move people away, touch nothing and call 112", () => {
    expect(HAZARD_MESSAGE.en).toMatch(/away.*not touch anything.*112/su);
    expect(HAZARD_MESSAGE.hi).toMatch(/दूर.*हाथ न लगाएं.*112/su);
  });

  it("ends with the approved line about the technician, which promises no arrival", () => {
    expect(templates.HAZARD_TECHNICIAN).toEqual({
      en: "We are arranging a technician. Stay away until you are told it is safe.",
      hi: "हम तकनीशियन का इंतज़ाम कर रहे हैं। जब तक आपको सुरक्षित न बताया जाए, दूर रहें।",
    });
    for (const lang of ["hi", "en"] as const) {
      expect(HAZARD_MESSAGE[lang].endsWith(templates.HAZARD_TECHNICIAN[lang])).toBe(true);
      expect(templates.hazardMessage(templates.HAZARD_TECHNICIAN_HERE)[lang].endsWith(templates.HAZARD_TECHNICIAN_HERE[lang])).toBe(true);
    }
  });

  it("asks the approved question about power, with Not sure last", () => {
    const { textEn, textHi, answers } = templates.POWER_QUESTION;
    expect([textEn, textHi]).toEqual(["Is the power back?", "क्या बिजली वापस आ गई है?"]);
    expect(answers.map(({ id }) => id)).toEqual(["yes", "no", "not_sure"]);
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
      [
        "Swollen battery, or very hot battery or charger",
        "फूली हुई बैटरी, या बहुत गर्म बैटरी या चार्जर",
        ["swelling", "battery_temperature", "charger_temperature"],
      ],
      ["leaking battery", "बैटरी से लीक", ["leaking"]],
      ["water on or near the equipment", "उपकरण पर या उसके पास पानी", ["water"]],
      ["electric shock", "बिजली का झटका", ["electric_shock"]],
    ]);
    expect(HAZARD_ANSWERS.map(({ id }) => id)).toEqual(["yes", "not_sure", "no"]);
    for (const key of ["id", "icon"] as const) {
      expect(new Set(HAZARD_ITEMS.map((item) => item[key])).size).toBe(HAZARD_ITEMS.length);
    }
  });

  it("covers every trigger", () => {
    const covered = new Set(HAZARD_ITEMS.flatMap(({ triggers }) => triggers));
    expect(HAZARD_TRIGGERS.filter((trigger) => !covered.has(trigger))).toEqual([]);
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
        "Swollen battery, or very hot battery or charger, leaking battery, water on or near the equipment, electric shock. Yes, Not sure, No.",
    );
    expect(hazardQuestionSpeech("hi")).toBe(
      "क्या अभी, या समस्या शुरू होने के बाद से, इनमें से कुछ हुआ है? आग या धुआँ, जलने की गंध, चिंगारी, " +
        "फूली हुई बैटरी, या बहुत गर्म बैटरी या चार्जर, बैटरी से लीक, उपकरण पर या उसके पास पानी, बिजली का झटका। हां, पक्का नहीं पता, नहीं।",
    );
  });

  it("has fallback greetings and acknowledgements that pass the LLM filter", () => {
    for (const { hi, en } of courtesies) {
      expect([hi, filterLlmText(hi, "hi").ok]).toEqual([hi, true]);
      expect([en, filterLlmText(en, "en").ok]).toEqual([en, true]);
    }
  });

  const actions = Object.keys(templates.GATE_ACTION_TEXTS) as (keyof typeof templates.GATE_ACTION_TEXTS)[];

  it.each(actions)("has a filled line for the gate action %s that passes the scan", (action) => {
    for (const [slot, batteryId] of [[3, "B-12"], [3, null], [null, "B-12"], [null, null]] as const) {
      const text = templates.gateActionText({ action, slot, batteryId });
      for (const line of [text.hi, text.en]) {
        expect(line).not.toMatch(/[{}]|null|undefined/u);
        expect([line, scanNeverAllowed(line)]).toEqual([line, null]);
      }
    }
  });

  it("fills in the slot and battery", () => {
    const text = templates.gateActionText({ action: "remove_retired_battery", slot: 4, batteryId: "B$&7" });
    expect(text.en).toBe("Please take battery B$&7 out of slot 4. It is out of service.");
    expect(text.hi).toContain("बैटरी B$&7 को स्लॉट 4 से");
  });

  it("says which test battery to use, alone and in the gate lines", () => {
    const hint = templates.TEST_BATTERY_HINT;
    expect([scanNeverAllowed(hint.hi), scanNeverAllowed(hint.en)]).toEqual([null, null]);
    expect(hint.en).toBe("Please use a working battery that is not full.");
    for (const action of ["insert_battery", "replace_full_battery"] as const) {
      const text = templates.gateActionText({ action, slot: 1, batteryId: null });
      expect(text.en).toContain(hint.en);
      expect(text.hi).toContain(hint.hi);
    }
  });

  it("tells the partner to touch nothing and wait when a slot must be made safe", () => {
    const text = templates.gateActionText({ action: "make_safe", slot: 2, batteryId: null });
    expect(text.en).toMatch(/do not touch anything.*wait for the technician/isu);
    expect(text.hi).toMatch(/हाथ न लगाएं.*टेक्नीशियन का इंतज़ार/su);
  });
});

it("the texts for what has not been sent are the approved ones, word for word", () => {
  const { first, rest } = templates.HAZARD_NOT_SENT;
  expect(`${first.en} ${rest.en}`).toBe("Move everyone away and call 112 now. Your report has not reached us yet. Keep this page open. We are still trying to send it.");
  expect(`${first.hi} ${rest.hi}`).toBe("सबको दूर ले जाएँ और अभी 112 पर कॉल करें। आपकी सूचना अभी हम तक नहीं पहुँची है। यह पेज खुला रखें। हम इसे भेजने की कोशिश कर रहे हैं।");
  expect(templates.MESSAGE_NOT_SENT).toEqual({
    en: "Your message has not been sent yet. Keep this page open. It will be sent again automatically.",
    hi: "आपका संदेश अभी नहीं पहुँचा है। यह पेज खुला रखें। यह अपने आप दोबारा भेजा जाएगा।",
  });
});
