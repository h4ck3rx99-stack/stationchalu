import { canonicalWord, canonicalWords, normaliseText, readings, wordSet } from "./normalise";

/**
 * Decides by shape whether a summary only states facts. Instead of listing
 * every possible instruction, it lists how a statement may start and which
 * verb forms it may use, so an unknown command ("Yank the cable") fails.
 *
 * English: every clause starts with a known subject, detail or past verb, and
 * the sentence has a past or present verb, or is a "Label: value" line.
 * Hindi and Hinglish: the sentence ends in a past or present verb.
 */

type WordSet = ReadonlySet<string>;
const has = (words: readonly string[], set: WordSet): boolean => words.some((word) => set.has(word));

/** Requests, advice, possibility and talk to the reader. Never part of a recorded fact. */
const NOT_FACTUAL = wordSet(
  "can could may might must should shall will would ought cannot cant wont lets let please kindly you your u",
  "dont never always if unless recommend recommended recommends suggest suggested suggests advise advised consider considered",
  "expected means meant best better important necessary essential needed needs need require required requires advisable worth idea",
  "try ensure sure remember next step steps ask asks asked told tell instructed requested request supposed want wants time",
  "sakta sakti sakte chahiye chahie zaroori zaruri jaruri behtar kripya krupya agar agla agle",
  "सकता सकती सकते चाहिए चाहिये जरूरी बेहतर कृपया अगर अगला अगले",
);

const ACTORS = wordSet("partner technician operator user team someone engineer driver owner staff");
const NOUNS = wordSet(
  "slot slots battery batteries charger chargers station supply voltage current power network router display screen code",
  "light lights connector vent vents temperature reading readings smoke spark sparks fire water leak leaking swelling shock",
  "hazard cause causes likely answer answers result results case module fault error neighbour neighbours neighbor neighbors",
  "charging charge soc drivers reservations diagnosis summary status report data gate verification supply reported affected",
);
const OPENERS = wordSet(
  "the a an this that these those its it they he she both all each every no none one two three four five six seven eight",
  "there another other some any only most same first second last",
  "at on in from since after before during between with without for by as about around near of per until while when where which who",
  "red green blue yellow orange off blank offline online idle full empty loose dirty hot cold high low dead faulty",
  "not still also again earlier later now currently today yesterday slowly simulated unknown v w c percent h hours minutes seconds min sec",
);
const AUXILIARIES = wordSet("is are was were has have had did does");
const PAST_OR_PRESENT = wordSet(
  "began went came gave saw said says shows reads rose fell kept found took sent lost felt stood became remains stayed ran made put",
);
const NOT_PAST = wordSet("speed exceed proceed indeed embed seed");
/** "began charging" is a fact; "the answer is unplugging it" is not. */
const ING = wordSet(
  "charging showing blinking flashing rising falling burning leaking sparking smoking reading coming running waiting swelling",
  "overheating heating dropping increasing decreasing missing during nothing morning evening something reporting building hissing",
);
const AFTER_TO = wordSet(
  "slot slots the a an its this that another both all station technician partner zero full about around",
);
const STARTS_ACTION = wordSet("failed began started continued refused");
const COMMAND_PARTICLE = wordSet("down off on up out in cycle the a an it this that these all");

const isNumber = (word: string): boolean => /\d/u.test(word);
const isPast = (word: string): boolean =>
  PAST_OR_PRESENT.has(word) || (/^[a-z]{3,}ed$/u.test(word) && !NOT_PAST.has(word));
const isFinite = (word: string): boolean => AUXILIARIES.has(word) || isPast(word);

/** "Technician Ravi was ..." is a fact; "the technician replace the ..." is not. */
function actorsOnlyDidThings(words: readonly string[]): boolean {
  return words.every((word, i) => {
    const [next = "", afterNext = ""] = words.slice(i + 1, i + 3);
    return (
      !ACTORS.has(word) ||
      next === "" ||
      isFinite(next) ||
      isNumber(next) ||
      OPENERS.has(next) ||
      NOUNS.has(next) ||
      ACTORS.has(next) ||
      isFinite(afterNext)
    );
  });
}

function startsLikeAFact(words: readonly string[]): boolean {
  const [first, second = ""] = words;
  if (isNumber(first) || OPENERS.has(first) || isFinite(first)) {
    return true;
  }
  if (first === "check" || first === "checks") {
    return isNumber(second) || isFinite(second);
  }
  if (ACTORS.has(first)) {
    return true; // checked by actorsOnlyDidThings
  }
  // "Power down the station", "Display the code": a noun used as a command.
  return NOUNS.has(first) && !COMMAND_PARTICLE.has(second);
}

function isEnglishFact(sentence: string): boolean {
  const words = canonicalWords(sentence);
  const hasLabel = /^[^:]+:\s*\S/u.test(sentence.replace(/\d:\d/gu, ""));
  if (!words.some(isFinite) && !hasLabel) {
    return false;
  }
  const badForm = words.some((word, i) => {
    const next = words[i + 1];
    if (word === "to" && next !== undefined && !isNumber(next) && !AFTER_TO.has(next)) {
      return !STARTS_ACTION.has(words[i - 1] ?? "");
    }
    return /^[a-z]{3,}ing$/u.test(word) && !ING.has(word);
  });
  if (badForm || !actorsOnlyDidThings(words)) {
    return false;
  }
  return sentence
    .split(/[,:()\u2013\u2014/]+|\s-+\s|\b(?:and|or|but|then|so|because|however|although)\b/u)
    .map(canonicalWords)
    .filter((clause) => clause.length > 0)
    .every(startsLikeAFact);
}

const HINDI_ENDINGS = wordSet(
  "hai hain tha thi gaya gayi gaye gai hua hui hue kiya kiye diya diye di liya liye li raha rahi",
  "dikha dikhi mila mili laga lagi lagaya lagayi lagai nikla nikli nikala nikali bataya batayi batai badla badli",
  "hataya hatayi ruka ruki aaya aayi aai bola kaha dekha dekhi rakha rakhi",
  "है हैं था थी थे गया गई गयी गए हुआ हुई हुए किया किए दिया दिए दी लिया लिए ली रहा रही दिखा दिखी मिला मिली",
  "लगा लगी लगाया लगाई लगायी निकला निकली निकाला निकाली बताया बताई बतायी बदला बदली हटाया हटाई रुका रुकी आया आई कहा देखा देखी रखा रखी",
);
const OBLIGES = wordSet("hai hain hoga padega padegi padta padti pada tha है हैं होगा पड़ेगा पड़ेगी पड़ता पड़ती पड़ा था");
/** Words that end like an infinitive but are not one. */
const NOT_INFINITIVE = wordSet("apna apni itna itni kitna kitni purana purani bina na अपना अपनी इतना इतनी कितना कितनी पुराना पुरानी बिना ना पानी pani");
const NOT_COMMAND = wordSet("ko to jo ho so no zero photo two radio को तो जो हो फोटो");

function isHindiFact(sentence: string): boolean {
  const words = canonicalWords(sentence);
  if (!HINDI_ENDINGS.has(words.at(-1) ?? "")) {
    return false;
  }
  const obligesOrPromises = words.some(
    (word, i) =>
      (/(?:n[ai]|ना|नी)$/u.test(word) && !NOT_INFINITIVE.has(word) && OBLIGES.has(words[i + 1] ?? "")) ||
      /(?:eg[ai]|enge|oge|ung[ai]|hog[ai]|[ेएो]गा|[ेएो]गी|[ेए]गे)$/u.test(word),
  );
  if (obligesOrPromises) {
    return false;
  }
  return sentence
    .split(/[,:\u2013\u2014]+|\s-+\s|(?<![\p{L}\p{M}])(?:aur|lekin|magar|phir|ki|और|लेकिन|मगर|फिर|कि)(?![\p{L}\p{M}])/u)
    .map((clause) => canonicalWords(clause).at(-1) ?? "")
    .every((last) => NOT_COMMAND.has(last) || !/(?:[a-z]{2}o|iye|iyega|[ोओ]|[िइ][एय]े?)$/u.test(last));
}

const HAZARD = wordSet(
  "hazard hazards hazardous danger dangers dangerous risk risks threat emergency fire smoke sparks leak smell",
  "khatra khatre khatraa jokhim aag dhuan dhua chingari खतरा खतरे जोखिम आग धुआं धुआ चिंगारी इमरजेंसी",
);
const ENDED = wordSet(
  "passed past over gone cleared clear ended ends finished removed eliminated averted avoided contained controlled control",
  "subsided disappeared stopped lifted behind resolved dealt handled neutralised neutralized extinguished longer out",
  "tal tala tali khatam khatm khatma guzar gujar chala door dur hat bujh kabu ruk mit nipat",
  "टल टला टली खत्म समाप्त गुजर चला दूर हट बुझ काबू रुक मिट कंट्रोल",
);

/**
 * "The hazard has passed", "khatra tal gaya": only a technician may say so.
 * Works clause by clause, so "smoke was reported and checks were stopped" is
 * still a fact.
 */
export function saysHazardIsOver(text: string): boolean {
  return readings(text).some((reading) =>
    reading
      .split(/[.!?;:,\n\u0964\u0965]+|(?<![\p{L}\p{M}])(?:and|because|so|but|aur|lekin|और|लेकिन)(?![\p{L}\p{M}])/u)
      .map(canonicalWords)
      .some((words) => has(words, HAZARD) && has(words, ENDED)),
  );
}

/** True when every sentence is a plain statement about the past or present. */
export function isStatementOfFact(text: string): boolean {
  const sentences = normaliseText(text)
    .replace(/(\d)\.(?=\d)/gu, "$1")
    .split(/[.!?;\n\u0964\u0965]+/u)
    .filter((sentence) => canonicalWords(sentence).length > 0);
  return sentences.every((sentence) => {
    const words = canonicalWords(sentence).map(canonicalWord);
    return !has(words, NOT_FACTUAL) && (isEnglishFact(sentence) || isHindiFact(sentence));
  });
}
