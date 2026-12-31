/** What a screen says about its own connection. On every screen, always in both languages. */
import type { Words } from "./reasons";

export const LINK = {
  paused: { hi: "रुका हुआ है। चालू करने के लिए छुएं।", en: "Paused. Tap to resume." },
  waking: { hi: "चालू हो रहा है...", en: "Waking up..." },
  tryAgain: { hi: "फिर कोशिश करें", en: "Try again" },
  trying: { hi: "कोशिश हो रही है", en: "Trying" },
  away: { hi: "इस बीच यह हुआ", en: "While you were away" },
  more: { hi: "बाकी बदलाव “Operations” स्क्रीन पर हैं।", en: "The rest is on the Operations screen." },
  okay: { hi: "ठीक है", en: "Okay" },
  /** We cannot know whether it is over, only that it was. */
  danger: { hi: "खतरे की सूचना थी", en: "A danger was reported" },
} as const satisfies Record<string, Words>;
