import { canonicalWord, canonicalWords, normaliseText } from "./normalise";

/**
 * Reads a typed "yes" or "no" to "Is the power back?", or to the question about
 * the neighbours. Strict on purpose: every word has to be known, and every
 * clause has to say the same. Anything else is null, because a wrong guess is
 * worse than leaving the question open.
 */

/** Words that mean the same here, under one name. */
const WORDS: Readonly<Record<string, string>> = {
  YES: "yes yeah yep yup haan han ha हां हाँ हा",
  NO: "no nope",
  NAHI: "nahi nahin nahee nai nhi nahiin na नहीं नही ना",
  NOT: "not hasnt isnt havent didnt",
  POWER: "power electricity light lights bijli bijlee bijali current supply बिजली लाइट करंट पावर सप्लाई",
  A: "aa आ",
  GAYI: "gayi gai gyi gayee gaya gya गई गयी गया",
  AGAYI: "aagayi aagai aagyi aagayee aagaya आगई आगयी",
  AYI: "aayi aai aayee aaya aaee आई आयी आया",
  RAHI: "rahi rhi raha रही रहा",
  CHUKI: "chuki chuka चुकी चुका",
  WAPAS: "wapas vapas waapas wapis वापस वापिस",
  BACK: "back returned restored",
  CAME: "came",
  COME: "come",
  ON: "on",
  HAI: "hai h है",
  /** These say nothing by themselves. */
  FILLER: "the is are it its has have ji जी",
  NOW: "ab abhi now just already अब अभी",
  /** Only with a "no": "not yet", "abhi tak nahi". */
  SO_FAR: "yet still tak तक",
};
const NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries(WORDS).flatMap(([name, list]) => list.split(" ").map((word): [string, string] => [canonicalWord(word), name])),
);

/** "Is the power back" and "kya bijli aa gayi" ask, they do not answer. */
const ASKING: ReadonlySet<string> = new Set(["is", "are", "has", "kya", "क्या"].map(canonicalWord));

const CAME_BACK = /^(?:YES )*(?:YES|(?:WAPAS )?(?:A GAYI|AGAYI|AYI|A CHUKI)|(?:A GAYI|AGAYI|AYI) WAPAS|(?:CAME )?BACK|CAME|ON)$/u;
const STILL_OUT =
  /^(?:(?:NO|NAHI) )*(?:NO|NAHI|NOT|NOT (?:BACK|ON|CAME|COME|COME BACK|CAME BACK)|(?:WAPAS )?NAHI (?:WAPAS )?(?:AYI|A RAHI)|(?:WAPAS )?AYI NAHI)$/u;

function readClause(words: readonly string[]): "yes" | "no" | null {
  if (words.length > 10 || ASKING.has(words[0])) return null;
  const names = words.map((word) => NAMES.get(word));
  if (names.includes(undefined)) return null;
  const has = (name: string): boolean => names.includes(name);
  const said = names.filter((name) => name !== undefined && !["FILLER", "NOW", "SO_FAR", "POWER", "HAI"].includes(name)).join(" ");
  if (STILL_OUT.test(said)) return "no";
  if (has("SO_FAR")) return null;
  // "Bijli hai": there is power.
  if (said === "") return has("POWER") && has("HAI") ? "yes" : null;
  return CAME_BACK.test(said) ? "yes" : null;
}

/**
 * The neighbours either have power or they do not. Whoever says that it has not
 * come back yet, or just that there is none, naturally means their own station,
 * so a "no" has to begin with a plain no. "Nahi, bijli nahi hai" is the button.
 */
function readNeighbourClause(words: readonly string[], index: number): "yes" | "no" | null {
  if (words.length > 10 || ASKING.has(words[0])) return null;
  const names = words.map((word) => NAMES.get(word)).filter((name) => name !== "FILLER");
  const said = names.map((name) => name ?? "?").join(" ");
  if (/^(?:YES ?)+(?:POWER HAI)?$/u.test(said) || said === "POWER HAI") return "yes";
  if (/^(?:(?:NO|NAHI) ?)+(?:POWER NAHI HAI)?$/u.test(said)) return "no";
  return index > 0 && said === "POWER NAHI HAI" ? "no" : null;
}

export function readPowerAnswer(text: string, about: "power" | "neighbours" = "power"): "yes" | "no" | null {
  const plain = normaliseText(text);
  // Question marks, brackets, emoji and the like can turn the meaning round.
  if (/[^\p{L}\p{M}\p{N}\s.,;!\-\u0964]/u.test(plain)) return null;
  const answers = plain
    .split(/[.,;!\-\u0964\n]+/u)
    .map(canonicalWords)
    .filter((words) => words.length > 0)
    .map((words, index) => (about === "power" ? readClause(words) : readNeighbourClause(words, index)));
  const [first] = answers;
  return first !== undefined && answers.every((each) => each === first) ? first : null;
}
