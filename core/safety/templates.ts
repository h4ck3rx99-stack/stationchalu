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

/** Names every hazard a report can raise, so that "No" really rules them out. */
export const HAZARD_QUESTION: BilingualText = {
  hi: "क्या अभी आग, धुआं, जलने की गंध, चिंगारी, फूली या बहुत गरम बैटरी, रिसाव, पानी या करंट का झटका है?",
  en: "Is there fire, smoke, a burning smell, sparks, a swollen or very hot battery, a leak, water or an electric shock right now?",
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
