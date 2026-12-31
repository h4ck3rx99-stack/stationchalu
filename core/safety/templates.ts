import type { HazardTrigger } from "../types";
import type { GateAction } from "../verify/gate";
import type { HazardAnswer, HazardInput } from "./hazard";

/** Stored partner-screen wording. Hazard text never comes from the LLM. */

export interface BilingualText {
  readonly hi: string;
  readonly en: string;
}

export const EMERGENCY_NUMBER = "112";

const HAZARD_WARNING: BilingualText = {
  hi: "खतरा हो सकता है। सभी लोगों को स्टेशन से दूर ले जाएं। किसी भी चीज़ को हाथ न लगाएं। तुरंत 112 पर कॉल करें।",
  en: "There may be danger. Move everyone away from the station. Do not touch anything. Call 112 now.",
};

/** The approved last line, shown and spoken. It promises no arrival, so it is true before anyone is found too. */
export const HAZARD_TECHNICIAN: BilingualText = {
  hi: "हम तकनीशियन का इंतज़ाम कर रहे हैं। जब तक आपको सुरक्षित न बताया जाए, दूर रहें।",
  en: "We are arranging a technician. Stay away until you are told it is safe.",
};

/** The same line once the technician is at the station. */
export const HAZARD_TECHNICIAN_HERE: BilingualText = {
  hi: "टेक्नीशियन पहुंच गया है। जब तक आपको सुरक्षित न बताया जाए, दूर रहें।",
  en: "The technician is here. Stay away until you are told it is safe.",
};

/**
 * While the report of a danger has not reached the server. Approved word for
 * word. The first sentence stands largest on the screen, right above the number.
 */
export const HAZARD_NOT_SENT = {
  first: { hi: "सबको दूर ले जाएँ और अभी 112 पर कॉल करें।", en: "Move everyone away and call 112 now." },
  rest: {
    hi: "आपकी सूचना अभी हम तक नहीं पहुँची है। यह पेज खुला रखें। हम इसे भेजने की कोशिश कर रहे हैं।",
    en: "Your report has not reached us yet. Keep this page open. We are still trying to send it.",
  },
} as const satisfies Record<string, BilingualText>;

/** In the timeline of the case, for an answer that came after the danger was dealt with. The English line is approved wording. */
export const LATE_DANGER_ANSWER: BilingualText = {
  hi: "देर से आया जवाब, खतरा पहले ही साइन ऑफ़ हो चुका है",
  en: "late answer, danger already signed off",
};

/** For any other message, above the question and the list of dangers. Approved word for word. */
export const MESSAGE_NOT_SENT: BilingualText = {
  hi: "आपका संदेश अभी नहीं पहुँचा है। यह पेज खुला रखें। यह अपने आप दोबारा भेजा जाएगा।",
  en: "Your message has not been sent yet. Keep this page open. It will be sent again automatically.",
};

/** The whole message, with the line about the technician that the screen shows. The voice reads exactly this. */
export function hazardMessage(technician: BilingualText = HAZARD_TECHNICIAN): BilingualText {
  return { hi: `${HAZARD_WARNING.hi} ${technician.hi}`, en: `${HAZARD_WARNING.en} ${technician.en}` };
}

export const HAZARD_MESSAGE: BilingualText = hazardMessage();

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
 * The approved list, in screen and speech order. Every trigger is covered by
 * an item, so "No" never clears a hazard the question did not name.
 */
export const HAZARD_ITEMS: readonly HazardItem[] = [
  { id: "fire_or_smoke", icon: "hazards/fire_or_smoke", hi: "आग या धुआँ", en: "fire or smoke", triggers: ["fire", "smoke"] },
  { id: "burning_smell", icon: "hazards/burning_smell", hi: "जलने की गंध", en: "burning smell", triggers: ["burning_smell"] },
  { id: "sparks", icon: "hazards/sparks", hi: "चिंगारी", en: "sparks", triggers: ["sparks"] },
  {
    id: "swollen_or_hot",
    icon: "hazards/swollen_or_hot",
    hi: "फूली हुई बैटरी, या बहुत गर्म बैटरी या चार्जर",
    en: "Swollen battery, or very hot battery or charger",
    triggers: ["swelling", "battery_temperature", "charger_temperature"],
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

/** Asked while nobody can see from the readings whether the power is back. Approved wording. */
export const POWER_QUESTION = {
  textHi: "क्या बिजली वापस आ गई है?",
  textEn: "Is the power back?",
  picture: "checks/power_back",
  /** "Not sure" counts as "No". */
  answers: [
    { id: "yes", labelHi: "हां", labelEn: "Yes" },
    { id: "no", labelHi: "नहीं", labelEn: "No" },
    { id: "not_sure", labelHi: "पक्का नहीं पता", labelEn: "Not sure" },
  ],
} as const;

export type PowerAnswer = (typeof POWER_QUESTION)["answers"][number]["id"];

/** What the voice reads out: the question, then every item, then the three choices. */
export function hazardQuestionSpeech(lang: keyof BilingualText): string {
  const list = (texts: readonly BilingualText[]): string => texts.map((text) => text[lang]).join(", ");
  const stop = lang === "hi" ? "।" : ".";
  return `${HAZARD_QUESTION[lang]} ${list(HAZARD_ITEMS)}${stop} ${list(HAZARD_ANSWERS)}${stop}`;
}

/**
 * Which battery to use. Shown with the battery-swap checks and whenever the
 * gate needs a test battery. It is a hint, not a check of its own.
 */
export const TEST_BATTERY_HINT: BilingualText = {
  hi: "कृपया ऐसी चालू बैटरी लगाइए जो पूरी चार्ज न हो।",
  en: "Please use a working battery that is not full.",
};

/** `{slot}` and `{battery}` are filled by gateActionText, never by the LLM. */
interface GateActionTemplate {
  readonly known: BilingualText;
  /** Used when the slot, or a battery id the text needs, is not known. */
  readonly unknown: BilingualText;
}

/** Also covers a hazard question that is still waiting for its answer. */
const HAZARD_STILL_OPEN: BilingualText = {
  hi: "खतरे की जांच अभी बाकी है। किसी भी चीज़ को हाथ न लगाएं। स्क्रीन पर सवाल हो तो जवाब दें, वरना टेक्नीशियन का इंतज़ार करें।",
  en: "The hazard check is still open. Do not touch anything. If you see a question, answer it. If not, wait for the technician.",
};

export const GATE_ACTION_TEXTS: Readonly<Record<GateAction["action"], GateActionTemplate>> = {
  insert_battery: {
    known: {
      hi: `स्लॉट {slot} खाली है। ${TEST_BATTERY_HINT.hi}`,
      en: `Slot {slot} is empty. ${TEST_BATTERY_HINT.en}`,
    },
    unknown: TEST_BATTERY_HINT,
  },
  replace_full_battery: {
    known: {
      hi: `स्लॉट {slot} की बैटरी पूरी चार्ज है, इसे बदलना है। ${TEST_BATTERY_HINT.hi}`,
      en: `The battery in slot {slot} is full, so it must be swapped. ${TEST_BATTERY_HINT.en}`,
    },
    unknown: TEST_BATTERY_HINT,
  },
  replace_unreadable_battery: {
    known: {
      hi: "स्लॉट {slot} की बैटरी का चार्ज पता नहीं चल रहा। कृपया इसकी जगह दूसरी चालू बैटरी लगाइए जो पूरी चार्ज न हो।",
      en: "We cannot read the charge of the battery in slot {slot}. Please use another working battery that is not full.",
    },
    unknown: TEST_BATTERY_HINT,
  },
  retire_bad_battery: {
    known: {
      hi: "कृपया स्लॉट {slot} की खराब बैटरी निकालकर अलग रख दीजिए। इसे दोबारा इस्तेमाल न करें।",
      en: "Please take the bad battery out of slot {slot} and keep it aside. Do not use it again.",
    },
    unknown: {
      hi: "कृपया खराब बैटरी अलग रख दीजिए। इसे दोबारा इस्तेमाल न करें।",
      en: "Please keep the bad battery aside. Do not use it again.",
    },
  },
  remove_retired_battery: {
    known: {
      hi: "कृपया बैटरी {battery} को स्लॉट {slot} से निकाल दीजिए। यह बैटरी अब इस्तेमाल में नहीं है।",
      en: "Please take battery {battery} out of slot {slot}. It is out of service.",
    },
    unknown: {
      hi: "एक बैटरी इस्तेमाल में नहीं है, पर अभी भी स्लॉट में लगी है। कृपया उसे निकाल दीजिए।",
      en: "A battery that is out of service is still in a slot. Please take it out.",
    },
  },
  make_safe: {
    known: {
      hi: "स्लॉट {slot} बहुत गर्म है। दूर रहें और किसी भी चीज़ को हाथ न लगाएं। टेक्नीशियन का इंतज़ार करें।",
      en: "Slot {slot} is very hot. Stay away and do not touch anything. Wait for the technician.",
    },
    unknown: {
      hi: "एक स्लॉट बहुत गर्म है। दूर रहें और किसी भी चीज़ को हाथ न लगाएं। टेक्नीशियन का इंतज़ार करें।",
      en: "A slot is very hot. Stay away and do not touch anything. Wait for the technician.",
    },
  },
  sign_off_hazard: { known: HAZARD_STILL_OPEN, unknown: HAZARD_STILL_OPEN },
};

/** The partner's line for something the gate needs, with the slot and battery filled in. */
export function gateActionText({ action, slot, batteryId }: Pick<GateAction, "action" | "slot" | "batteryId">): BilingualText {
  const { known, unknown } = GATE_ACTION_TEXTS[action];
  const missing = (text: string): boolean =>
    (text.includes("{slot}") && slot === null) || (text.includes("{battery}") && batteryId === null);
  const template = missing(known.en) ? unknown : known;
  const fill = (text: string): string =>
    // Functions, so that a "$" in an id is not read as a replacement pattern.
    text.replace("{slot}", () => String(slot)).replace("{battery}", () => String(batteryId));
  return { hi: fill(template.hi), en: fill(template.en) };
}

export const FALLBACK_GREETINGS: readonly BilingualText[] = [
  { hi: "नमस्ते! मैं आपकी मदद के लिए यहां हूं।", en: "Hello! I am here to help you." },
];

export const FALLBACK_ACKNOWLEDGEMENTS: readonly BilingualText[] = [
  { hi: "धन्यवाद, आपकी जानकारी मिल गई है।", en: "Thank you, your information has been received." },
  { hi: "ठीक है, आपका जवाब नोट कर लिया है।", en: "Okay, I have noted your answer." },
];
