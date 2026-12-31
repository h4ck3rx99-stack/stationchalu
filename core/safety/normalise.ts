/**
 * Text normalisation shared by the hazard matcher and the LLM text filter.
 * Pure string work: no language model, no lookups outside this folder.
 */

const INVISIBLE = /[\u00ad\u034f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/gu;
const LATIN_ACCENTS = /[\u0300-\u036f]/gu;
const DEVANAGARI_NUKTA = /\u093c/gu;
/** Chandrabindu, anusvara and visarga are typed inconsistently, so words are compared without them. */
const DEVANAGARI_NASALS = /[\u0901-\u0903]/gu;

const LOOKALIKES: Readonly<Record<string, string>> = {
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  х: "x",
  у: "y",
  і: "i",
  к: "k",
  м: "m",
  т: "t",
  ο: "o",
  α: "a",
  ε: "e",
};

const DIGIT_LETTERS: Readonly<Record<string, string>> = {
  "0": "o",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
  "@": "a",
  $: "s",
};

const WORD = /[\p{L}\p{M}\p{N}@$]+/gu;

/** Case, width, accents, nukta, invisible characters, Devanagari digits and look-alike letters. */
export function normaliseText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(INVISIBLE, "")
    .replace(LATIN_ACCENTS, "")
    .replace(DEVANAGARI_NUKTA, "")
    .replace(/[\u0966-\u096f]/gu, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(/[\u2018\u2019\u02bc`´]/gu, "'")
    .toLowerCase()
    .replace(/[\u0370-\u04ff]/gu, (letter) => LOOKALIKES[letter] ?? letter)
    .replace(/(\p{L})'(?=\p{L})/gu, "$1");
}

/** Joins letters typed one by one: "s m o k e", "c.l.o.s.e", "आ ग" is left alone (two letters). */
function joinSpelledOut(text: string): string {
  return text.replace(
    /(?<![\p{L}\p{M}\p{N}@$])(?:[\p{L}\p{N}@$]\p{M}*[\s.\-_*]+){2,}[\p{L}\p{N}@$]\p{M}*(?![\p{L}\p{M}\p{N}@$])/gu,
    (run) => (/\p{L}/u.test(run) ? run.replace(/[\s.\-_*]+/gu, "") : run),
  );
}

function decodeDigits(word: string, one: "i" | "l"): string {
  if (!/[a-z]/u.test(word) || !/[0-9@$]/u.test(word)) {
    return word;
  }
  const numbered = /^([a-z]{3,})(\d+)$/u.exec(word);
  if (numbered) {
    return `${numbered[1]} ${numbered[2]}`;
  }
  return word.replace(/[0-9@$]/gu, (char) => (char === "1" ? one : (DIGIT_LETTERS[char] ?? char)));
}

/**
 * Every reading of a message worth matching. Tricks such as "sm0ke",
 * "s m o k e" and "smo-ke" are undone in at least one of them.
 */
export function readings(text: string): string[] {
  const camelSplit = text.replace(/(\p{Ll}{2})(\p{Lu}\p{Ll})/gu, "$1 $2");
  const base = joinSpelledOut(normaliseText(camelSplit)).replace(/(\d)\.(?=\d)/gu, "$1");
  const glued = base
    .replace(/(\p{L})[!|](?=\p{L})/gu, "$1i")
    .replace(/([\p{L}\p{M}])[-_.*/\\](?=\p{L})/gu, "$1");
  const all = [base, glued].flatMap((variant) =>
    (["i", "l"] as const).map((one) => variant.replace(WORD, (word) => decodeDigits(word, one))),
  );
  return [...new Set(all)];
}

/** The form words are compared in: repeated letters squeezed, Devanagari nasals dropped. */
export function canonicalWord(word: string): string {
  return normaliseText(word)
    .replace(DEVANAGARI_NASALS, "")
    .replace(/(\p{L}\p{M}*)\1+/gu, "$1");
}

export function canonicalWords(text: string): string[] {
  return (text.match(WORD) ?? []).map(canonicalWord);
}

/** A set of whole words, written as a space-separated list. */
export function wordSet(...lists: readonly string[]): ReadonlySet<string> {
  return new Set(lists.flatMap((list) => list.split(/\s+/u).filter(Boolean).map(canonicalWord)));
}
