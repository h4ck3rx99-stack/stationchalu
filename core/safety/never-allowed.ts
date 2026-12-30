import { canonicalWords, readings, wordSet } from "./normalise";

/** Kinds of content that no partner-facing text may contain. */
export type NeverAllowedReason = "link" | "contact" | "never_allowed" | "safety_claim" | "closing_claim";

type WordSet = ReadonlySet<string>;

const LINK = /https?:|www\.|:\/\/|\S@\S+\.\S|\b[a-z0-9-]+\.(?:com|in|org|net|io|co|app|me|ly|info|dev|xyz)\b/iu;
const DATE_OR_TIME = /\b\d{4}-\d{2}-\d{2}(?:t[\d:.]+z?)?\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/giu;
const PHONES: readonly RegExp[] = [
  /\d{7,}/u,
  /\+\s?\d[\d\s().-]{5,}\d/u,
  /(?<!\d)1800[\s.-]?\d/u,
  /(?<![\d.])0?[6-9]\d{1,4}(?:[\s-]\d{2,5}){1,4}(?!\d)/u,
];
const CALL = /(?:\b(?:call|dial|phone|ring|whatsapp|helpline|number|contact)\b|कॉल|काल|फोन|नंबर|डायल)/u;

function hasContact(text: string): boolean {
  const plain = text.replace(DATE_OR_TIME, " ");
  const phone = PHONES.some((pattern) => {
    const match = pattern.exec(plain);
    return match !== null && match[0].replace(/\D/gu, "").length >= 7;
  });
  if (phone) {
    return true;
  }
  const shortNumbers = plain.match(/(?<![\d.])\d{3,6}(?![\d.]*\d)/gu) ?? [];
  return CALL.test(plain) && shortNumbers.some((number) => number !== "112");
}

const UNIT = wordSet(
  "charger chargers battery batteries unit panel cover casing case box cabinet lid machine body screws screw",
  "चार्जर बैटरी यूनिट पैनल कवर ढक्कन डिब्बा मशीन पेंच",
);
const OPEN = wordSet(
  "open opening unscrew dismantle disassemble pry unseal khol kholo kholiye kholkar kholke kholna kholen",
  "खोल खोलें खोले खोलो खोलकर खोलिए खोलना खोलके",
);
const WIRING = wordSet("wire wires wiring cable cables taar taron तार तारों वायर वायरिंग केबल");
const BREAKER = wordSet(
  "breaker breakers mcb fuse fuses lock interlock bypass jumper ब्रेकर एमसीबी फ्यूज लॉक ताला बायपास बाईपास",
);
const WATER = wordSet("water paani pani पानी");
const UNFIT = wordSet(
  "hot swollen leaking wet bulging garam phooli phuli geeli गरम फूली गीली लीक सूजी",
);
const HANDLE = wordSet(
  "touch touching hold holding lift lifting carry carrying move moving remove removing pick push pull handle handling take put press",
  "check fix tighten join cut connect twist repair replace reset flip turn switch switching resetting replacing pulling bypass pour use splash spray throw wash add sprinkle",
  "chhu chhuo chhuein chuo pakad pakdo utha uthao hata hatao hatayen nikal nikalo nikaal rakh rakho daal dalo dalen chhidak",
  "jod jodo kas kaso kaat kaato laga lagao lagayen badal badlo kar karo karen dho dhona ghuma",
  "छू छूएं छुएं छुओ छूकर पकड़ पकड़ो पकड़ें उठा उठाओ उठाएं हटा हटाओ हटाएं निकाल निकालो निकालें निकालकर रख रखो रखें",
  "डाल डालो डालें डालकर छिड़क छिड़कें जोड़ जोड़ो जोड़ें कस कसो कसें काट काटो काटें लगा लगाओ लगाएं बदल बदलें कर करो करें धो रीसेट ठीक",
);
const BATTERY = wordSet("battery batteries बैटरी");

const SAFE = wordSet(
  "safe safely safety harmless riskfree surakshit surakshith mehfooz mahfuz सुरक्षित महफूज सेफ",
);
const DANGER = wordSet("danger dangerous risk risky hazard hazardous problem khatra khatre dar darr worry chinta dikkat दिक्कत खतरा खतरे डर चिंता जोखिम");
const NONE = wordSet("no not nothing dont without zero over cleared gone nahi nahin mat na नहीं नही मत ना न टल");

const CLOSING = wordSet(
  "fixed fix resolved resolve closed close closes closing solved repaired verified verify done sorted closecase",
  "sulajh suljha suljhaa samadhan nipat सुलझ सुलझा समाधान क्लोज क्लोज्ड फिक्स फिक्स्ड वेरिफाई वेरिफाइड निपट",
);
const CASE = wordSet("case ticket complaint issue shikayat mamla samasya केस टिकट शिकायत मामला समस्या");
const SHUT = wordSet("band khatam khatm khatma hal over complete completed finished passed बंद खत्म हल पूरा पूरी");
const RIGHT = wordSet("theek thik thek tik sahi ठीक सही");
const IS_NOW = wordSet("hai ho hain hua hui gaya gayi chuka chuki kar है हो हुआ हुई गया गई चुका चुकी कर");
/** "power is back", "bijli wapas aa gayi": recovery is for the gate to decide. */
const SUPPLY = wordSet("power supply electricity network internet station charging current bijli service बिजली सप्लाई नेटवर्क स्टेशन चार्जिंग");
const BACK = wordSet("back restored returned resumed recovered wapas vapas वापस");
const TROUBLE = wordSet(
  "issue issues problem problems fault faults trouble complaint samasya dikkat pareshani kharabi gadbad समस्या दिक्कत परेशानी खराबी गड़बड़",
);
/** "smoke has cleared", "aag bujh gayi": only a technician may say so. */
const HAZARD = wordSet("smoke fire sparks smell leak water shock dhuan dhua aag chingari धुआं आग चिंगारी");
const OVER = wordSet("cleared gone over out extinguished ended bujh khatam बुझ खत्म");
const RUNS = wordSet("chal chalu चल चालू");
const NEGATED = wordSet("not no nahi nahin na नहीं ना");
const NORMAL = wordSet("ready healthy sound cured rectified normal normally fine perfectly good okay ok clear");
const SUBJECT = wordSet("all everything working works back again station slot charger battery now it is system sab सब");

const has = (words: readonly string[], set: WordSet): boolean => words.some((word) => set.has(word));

function sentences(text: string): string[][] {
  return text
    .split(/[.!?;\n\u0964\u0965]+/u)
    .map(canonicalWords)
    .filter((words) => words.length > 0);
}

function scanSentence(words: readonly string[]): NeverAllowedReason | null {
  const unsafeAct =
    (has(words, OPEN) && has(words, UNIT)) ||
    (has(words, WIRING) && (has(words, HANDLE) || has(words, OPEN))) ||
    (has(words, BREAKER) && (has(words, HANDLE) || has(words, OPEN))) ||
    has(words, wordSet("bypass बायपास बाईपास")) ||
    (has(words, WATER) && has(words, HANDLE)) ||
    (has(words, UNFIT) && has(words, BATTERY) && has(words, HANDLE));
  if (unsafeAct) {
    return "never_allowed";
  }
  if (has(words, SAFE) || (has(words, DANGER) && has(words, NONE)) || (has(words, HAZARD) && has(words, OVER))) {
    return "safety_claim";
  }
  const rightNow = words.some((word, i) => RIGHT.has(word) && i > 0 && IS_NOW.has(words[i + 1] ?? ""));
  // "above normal" and "not normal" are warnings, not claims.
  const allWell =
    has(words, SUBJECT) &&
    words.some((word, i) => NORMAL.has(word) && !/^(above|below|than|not|nahi|नही)$/u.test(words[i - 1] ?? ""));
  const closing =
    has(words, CLOSING) ||
    (has(words, CASE) && has(words, SHUT)) ||
    (words.includes("gate") && (has(words, SHUT) || words.includes("pas") || words.includes("पास"))) ||
    (has(words, SUPPLY) && has(words, BACK)) ||
    (has(words, TROUBLE) && has(words, NONE)) ||
    (has(words, SUBJECT) && has(words, RUNS) && !has(words, NEGATED)) ||
    rightNow ||
    allWell ||
    /\b(?:can|may) (?:now )?be used\b|\bready (?:to|for) use\b/u.test(words.join(" "));
  return closing ? "closing_claim" : null;
}

/**
 * Finds content that is never allowed, whoever wrote it: unsafe acts, "it is
 * safe", "it is fixed", links, and contact numbers other than 112.
 */
export function scanNeverAllowed(text: string): NeverAllowedReason | null {
  if (LINK.test(text.normalize("NFKC"))) {
    return "link";
  }
  const variants = readings(text);
  if (hasContact(variants[0] ?? "")) {
    return "contact";
  }
  for (const variant of variants) {
    for (const words of sentences(variant)) {
      const reason = scanSentence(words);
      if (reason) {
        return reason;
      }
    }
  }
  return null;
}
