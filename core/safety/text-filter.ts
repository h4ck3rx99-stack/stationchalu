import { hasInstruction } from "./instructions";
import { scanNeverAllowed, type NeverAllowedReason } from "./never-allowed";
import { normaliseText } from "./normalise";
import { isStatementOfFact, saysHazardIsOver } from "./statement";

export const MAX_LLM_TEXT_LENGTH = 200;
export const MAX_SUMMARY_LENGTH = 1500;

export type FilterLang = "hi" | "en" | "hinglish";

export type FilterReason =
  | NeverAllowedReason
  | "empty"
  | "too_long"
  | "wrong_language"
  | "unsupported_characters"
  | "instruction"
  /** Nothing named above, but not a plain greeting or acknowledgement either. */
  | "not_plain_text"
  /** A summary sentence that is not a plain past or present statement. */
  | "not_a_fact";

export type FilterResult =
  | { readonly ok: true; readonly reason: null }
  | { readonly ok: false; readonly reason: FilterReason };

const reject = (reason: FilterReason): FilterResult => ({ ok: false, reason });
const ACCEPT: FilterResult = { ok: true, reason: null };

/* -------------------------------------------------------------------------- */
/* What a greeting or acknowledgement may say                                  */
/* -------------------------------------------------------------------------- */

const any = (...options: readonly string[]): string => `(?:${options.join("|")})`;
const maybe = (pattern: string): string => `(?: ${pattern})?`;

const EN_THING = any(
  "message", "messages", "report", "information", "info", "details", "detail", "answer", "answers", "reply", "response",
  "photo", "picture", "complaint", "issue", "problem", "update", "request",
);
const EN_OBJECT = any(`${any("this", "that", "your", "the")}(?: quick)?(?: station)? ${EN_THING}`, "this", "that", "it");
const EN_THANKS = any(
  "sharing", "telling us", "telling me", "letting us know", "letting me know", "reaching out", "contacting us", "writing",
  "writing in", "writing to us", "reporting", "informing us", "waiting", "responding", "replying", "answering", "sending",
  "getting in touch", "being here", "your patience", "your time", "your help",
);
const EN_NOTED = any("noted", "received", "got", "recorded", "understood", "read", "saved", "heard", "seen");

const ENGLISH: readonly string[] = [
  `${any("hello", "hi", "hey", "welcome", "greetings")}(?: ${any("there", "again", "ji", "sir", "madam", "partner", "friend", "everyone")})*`,
  "welcome to (?:stationchalu|the station)",
  `good ${any("morning", "afternoon", "evening", "day")}${maybe(any("ji", "sir", "madam", "to you"))}`,
  `(?:many )?${any("thanks", "thank you")}(?: ${any("so much", "very much", "a lot", "again", "ji", "sir", "madam")})*(?: for ${any(`${EN_THANKS}${maybe(`(?:about )?${EN_OBJECT}`)}`, EN_OBJECT)})?`,
  `${any("got it", "noted", "understood", "ok", "okay", "alright", "great", "i see", "i understand", "we understand")}`,
  `${any("noted", "received")} with thanks`,
  `${any("i", "we")}(?: have| ve)? ${EN_NOTED} ${EN_OBJECT}(?: down)?`,
  `${any("ive", "weve")} ${EN_NOTED} ${EN_OBJECT}(?: down)?`,
  `(?:${any("your", "the")} )?${EN_THING}(?: ${any("has been", "have been", "is", "was")})? ${any("received", "noted", "recorded", "saved")}`,
  `${any("i", "we")} ${any("can", "will", "am here to", "are here to")} help(?: you)?${maybe(`with ${EN_OBJECT}`)}(?: today)?`,
  `(?:${any("i am", "im", "we are")} )?${any("here", "happy", "glad")} to help(?: you)?${maybe(`with ${EN_OBJECT}`)}(?: today)?`,
  `how can ${any("i", "we")} help(?: you)?(?: today)?`,
  `(?:${any("i am", "im", "we are")} )?sorry ${any("to hear (?:about )?(?:this|that|the issue|the problem|the trouble)", "for the (?:trouble|inconvenience|wait)", "about (?:this|that|the trouble|the inconvenience)")}`,
];

/** Spellings that mean the same word, so one Hinglish grammar covers both scripts. */
const HINDI_WORDS: ReadonlyMap<string, string> = new Map(
  (
    [
      ["namaste", "namaste namasthe namaskar namaskaar pranam नमस्ते नमस्कार प्रणाम"],
      ["suprabhat", "suprabhat suprabhaat सुप्रभात"],
      ["shubh", "shubh शुभ"],
      ["din", "din prabhat sandhya दिन प्रभात संध्या"],
      ["swagat", "swagat स्वागत"],
      ["thanks", "dhanyavad dhanyavaad dhanyawad dhanyawaad shukriya shukria thanks धन्यवाद शुक्रिया थैंक्स"],
      ["ji", "ji जी"],
      ["very", "bahut bohot bahot बहुत"],
      ["your", "aapka aapki aapke apka apki apke आपका आपकी आपके"],
      ["i", "main mai mein मैं"],
      ["we", "hum ham हम"],
      ["ibought", "maine humne hamne मैंने हमने"],
      ["tome", "mujhe hume humein hamein hamen मुझे हमें"],
      ["help", "madad help sahayata मदद सहायता हेल्प"],
      ["of", "ki ka ke की का के"],
      ["for", "liye lie लिए लिये"],
      ["here", "yahan yahaan yaha यहां यहाँ"],
      ["am", "hoon hun hu hain hai hei हूं हूँ हैं है"],
      ["thing", "jankari jaankari janakari sandesh message jawab jawaab baat report shikayat samasya photo update suchna जानकारी संदेश मैसेज जवाब बात रिपोर्ट शिकायत समस्या फोटो सूचना"],
      ["sending", "batane bataane bhejne dene बताने भेजने देने"],
      ["contacting", "sampark संपर्क"],
      ["doing", "karne करने"],
      ["got", "mil prapt मिल प्राप्त"],
      ["happened", "gaya gayi gaye gai ho hua hui गया गई गयी गए हो हुआ हुई"],
      ["noted", "note darj नोट दर्ज"],
      ["understood", "samajh samaj समझ"],
      ["listened", "sun padh सुन पढ़"],
      ["do", "kar कर"],
      ["took", "li liya ली लिया"],
      ["fine", "theek thik ठीक"],
      ["good", "accha acha achha अच्छा"],
      ["sorry", "khed maafi sorry खेद माफी"],
      ["trouble", "pareshani asuvidha takleef परेशानी असुविधा तकलीफ"],
    ] as const
  ).flatMap(([meaning, spellings]) =>
    spellings.split(" ").map((spelling) => [normaliseText(spelling), `~${meaning}`] as const),
  ),
);

const HI_THANKS = "(?:~your )?(?:~very )*~thanks(?: ~your)?(?: ~ji)?";
const HINDI: readonly string[] = [
  "~namaste(?: ~ji)?",
  "~suprabhat(?: ~ji)?",
  "~shubh ~din(?: ~ji)?",
  "~your ~swagat ~am",
  `(?:~thing |~thing ~sending |~thing ~of |~sending |~contacting ~doing )(?:~of )?~for ${HI_THANKS}`,
  `(?:~your )?~thing ~of ~for ${HI_THANKS}`,
  HI_THANKS,
  "~ji",
  "~good(?: ~ji)?",
  "~fine ~am(?: ~ji)?",
  "(?:~your )?~thing (?:~tome )?(?:~got|~noted)(?: ~happened)+(?: ~am)?",
  "(?:~i |~we )?~understood ~happened(?: ~am)?",
  "(?:~ibought )?(?:~your )?(?:~thing )?(?:~noted ~do|~understood|~listened) ~took(?: ~am)?",
  "~noted ~happened(?: ~happened)*(?: ~am)?",
  "(?:~i |~we )?~your ~help ~of ~for (?:~here )?~am",
  "~trouble ~of ~for ~sorry ~am",
];

const HINDI_PHRASE = `(?:~ji )?${any(...HINDI)}(?: ~ji)?`;
const PHRASE = new RegExp(`^${any(...ENGLISH, HINDI_PHRASE)}(?: ${any("and", "aur", "और")} ${any(...ENGLISH, HINDI_PHRASE)})?$`, "u");

/** On their own these can be read as "it is fine" or "yes". */
const COULD_MEAN_FINE = /^(?:~ji|~good|~fine ~am|ok|okay|alright|great)(?: ~ji)?$/u;

function isPlainCourtesy(text: string): boolean {
  const clauses = normaliseText(text)
    .replace(/(\p{L}\p{M}*)-(?=\p{L})/gu, "$1 ")
    .replace(/[\p{Extended_Pictographic}\ufe0f]/gu, " ")
    .split(/[.!?,;\u0964\n]+|\s[-\u2013\u2014]\s/u)
    .map((clause) => clause.trim().split(/\s+/u).filter(Boolean))
    .filter((words) => words.length > 0);
  const meaning = (words: readonly string[]): string => words.map((word) => HINDI_WORDS.get(word) ?? word).join(" ");
  return (
    clauses.every((words) => PHRASE.test(words.join(" ")) || PHRASE.test(meaning(words))) &&
    clauses.some((words) => !COULD_MEAN_FINE.test(meaning(words)))
  );
}

/* -------------------------------------------------------------------------- */
/* Filters                                                                     */
/* -------------------------------------------------------------------------- */

const UNSUPPORTED = /[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]|[{}<>[\]\\`|]/u;

function commonProblem(text: string, maxLength: number): FilterReason | null {
  if (text.trim() === "") {
    return "empty";
  }
  if (text.length > maxLength) {
    return "too_long";
  }
  const found = scanNeverAllowed(text);
  if (found) {
    return found;
  }
  if (hasInstruction(text)) {
    return "instruction";
  }
  return UNSUPPORTED.test(text) ? "unsupported_characters" : null;
}

/**
 * For LLM greetings and acknowledgements on the partner screen. Works from an
 * allow-list of phrases: anything not recognised is rejected and the caller
 * shows the stored template. The scans only give a more useful reason.
 */
export function filterLlmText(text: string, lang: FilterLang): FilterResult {
  const plain = isPlainCourtesy(text);
  const problem = commonProblem(text, MAX_LLM_TEXT_LENGTH);
  // A phrase on the allow-list may contain a word the broad scans dislike ("theek hai").
  const falseAlarm = plain && (problem === "instruction" || problem === "closing_claim");
  if (problem && !falseAlarm) {
    return reject(problem);
  }
  if (lang === "en" && /\p{Script=Devanagari}/u.test(text)) {
    return reject("wrong_language");
  }
  return plain ? ACCEPT : reject("not_plain_text");
}

/**
 * For LLM case and technician summaries. The scans catch known instructions
 * and claims; then every sentence must also have the shape of a plain past or
 * present statement. Many harmless sentences fail: use the stored template.
 *
 * KNOWN LIMIT: these are word and shape rules, not understanding. Some
 * phrasings will still get through.
 */
export function filterSummary(text: string): FilterResult {
  const problem = commonProblem(text, MAX_SUMMARY_LENGTH);
  if (problem) {
    return reject(problem);
  }
  if (saysHazardIsOver(text)) {
    return reject("safety_claim");
  }
  return isStatementOfFact(text) ? ACCEPT : reject("not_a_fact");
}
