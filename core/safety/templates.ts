import type { HazardTrigger } from "../types";
import type { HazardAnswer, HazardInput } from "./hazard";

/** Stored partner-screen wording. Hazard text never comes from the LLM. */

export interface BilingualText {
  readonly hi: string;
  readonly en: string;
}

export const EMERGENCY_NUMBER = "112";

export const HAZARD_MESSAGE: BilingualText = {
  hi: "खतरा हो सकता है। सभी लोगों को स्टेशन से दूर ले जाएं। किसी भी चीज़ को हाथ न लगाएं। तुरंत 112 पर कॉल करें। हम टेक्नीशियन भेज रहे हैं।",
  en: "There may be danger. Move everyone away from the station. Do not touch anything. Call 112 now. We are sending a technician.",
};

/**
 * The approved question (SPEC.md section 4), shown with HAZARD_ITEMS. Do not
 * reword either without approval. It covers the past too: a hazard at any time
 * since the problem started is a "yes".
 */
export const HAZARD_QUESTION: BilingualText = {
  hi: "क्या अभी, या समस्या शुरू होने के बाद से, इनमें से कुछ हुआ है?",
  en: "Has any of this happened, now or since the problem started?",
};

export interface HazardItem extends BilingualText {
  readonly id: string;
  /** Key of the icon shown beside the text. */
  readonly icon: string;
  readonly triggers: readonly HazardTrigger[];
}

/**
 * The approved list, in screen and speech order. Every trigger is covered
 * except `charger_temperature`: no item names the charger, so classifyReport
 * never lets a report about a hot charger reach this question.
 */
export const HAZARD_ITEMS: readonly HazardItem[] = [
  { id: "fire_or_smoke", icon: "hazards/fire_or_smoke", hi: "आग या धुआँ", en: "fire or smoke", triggers: ["fire", "smoke"] },
  { id: "burning_smell", icon: "hazards/burning_smell", hi: "जलने की गंध", en: "burning smell", triggers: ["burning_smell"] },
  { id: "sparks", icon: "hazards/sparks", hi: "चिंगारी", en: "sparks", triggers: ["sparks"] },
  {
    id: "swollen_or_hot_battery",
    icon: "hazards/swollen_or_hot_battery",
    hi: "फूली हुई या बहुत गर्म बैटरी",
    en: "swollen or very hot battery",
    triggers: ["swelling", "battery_temperature"],
  },
  { id: "leaking_battery", icon: "hazards/leaking_battery", hi: "बैटरी से लीक", en: "leaking battery", triggers: ["leaking"] },
  {
    id: "water",
    icon: "hazards/water",
    hi: "उपकरण पर या उसके पास पानी",
    en: "water on or near the equipment",
    triggers: ["water"],
  },
  { id: "electric_shock", icon: "hazards/electric_shock", hi: "बिजली का झटका", en: "electric shock", triggers: ["electric_shock"] },
];

/** Tapping an item is the answer "yes", with what that item covers. */
export function hazardItemAnswer(item: HazardItem): HazardInput {
  return { type: "answer", answer: "yes", triggers: item.triggers };
}

/** The buttons, in screen and speech order. */
export const HAZARD_ANSWERS: readonly (BilingualText & { readonly id: HazardAnswer })[] = [
  { id: "yes", hi: "हां", en: "Yes" },
  { id: "not_sure", hi: "पक्का नहीं पता", en: "Not sure" },
  { id: "no", hi: "नहीं", en: "No" },
];

/** What the voice reads out: the question, then every item, then the three choices. */
export function hazardQuestionSpeech(lang: keyof BilingualText): string {
  const list = (texts: readonly BilingualText[]): string => texts.map((text) => text[lang]).join(", ");
  const stop = lang === "hi" ? "।" : ".";
  return `${HAZARD_QUESTION[lang]} ${list(HAZARD_ITEMS)}${stop} ${list(HAZARD_ANSWERS)}${stop}`;
}

export const FALLBACK_GREETINGS: readonly BilingualText[] = [
  { hi: "नमस्ते! मैं आपकी मदद के लिए यहां हूं।", en: "Hello! I am here to help you." },
];

export const FALLBACK_ACKNOWLEDGEMENTS: readonly BilingualText[] = [
  { hi: "धन्यवाद, आपकी जानकारी मिल गई है।", en: "Thank you, your information has been received." },
  { hi: "ठीक है, आपका जवाब नोट कर लिया है।", en: "Okay, I have noted your answer." },
];
