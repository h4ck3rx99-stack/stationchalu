import type { HazardAnswer } from "./hazard";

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

/** The approved question from SPEC.md section 4. It names four hazards only; do not reword it without approval. */
export const HAZARD_QUESTION: BilingualText = {
  hi: "क्या अभी धुआं, जलने की गंध, चिंगारी या सूजन है?",
  en: "Is there smoke, a burning smell, sparks or swelling right now?",
};

export const HAZARD_ANSWERS: readonly (BilingualText & { readonly id: HazardAnswer })[] = [
  { id: "yes", hi: "हां", en: "Yes" },
  { id: "no", hi: "नहीं", en: "No" },
  { id: "not_sure", hi: "पक्का नहीं पता", en: "Not sure" },
];

export const FALLBACK_GREETINGS: readonly BilingualText[] = [
  { hi: "नमस्ते! मैं आपकी मदद के लिए यहां हूं।", en: "Hello! I am here to help you." },
];

export const FALLBACK_ACKNOWLEDGEMENTS: readonly BilingualText[] = [
  { hi: "धन्यवाद, आपकी जानकारी मिल गई है।", en: "Thank you, your information has been received." },
  { hi: "ठीक है, आपका जवाब नोट कर लिया है।", en: "Okay, I have noted your answer." },
];
