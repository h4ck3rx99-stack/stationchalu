import { HAZARD_TRIGGERS, type HazardTrigger } from "../types";
import * as lex from "./lexicon";
import { canonicalWord, readings } from "./normalise";

export type ReportLevel = "clear" | "ambiguous" | "none";

export interface ReportClassification {
  readonly level: ReportLevel;
  /** Triggers behind the level, in HAZARD_TRIGGERS order. Empty when the level is "none". */
  readonly triggers: readonly HazardTrigger[];
}

interface Clause {
  readonly words: readonly string[];
  readonly isQuestion: boolean;
}

interface Mention {
  readonly trigger: HazardTrigger;
  /** First and last word of the mention. */
  readonly start: number;
  readonly end: number;
  /** False when the words have an everyday meaning too, so a question is always needed. */
  readonly certain: boolean;
}

type WordSet = ReadonlySet<string>;

const has = (words: readonly string[], set: WordSet): boolean => words.some((word) => set.has(word));

/* -------------------------------------------------------------------------- */
/* Splitting a message into clauses                                            */
/* -------------------------------------------------------------------------- */

const HARD_BREAK_WORDS = new Set(
  [
    "but", "lekin", "lakin", "magar", "however", "although", "though", "because", "kyunki", "kyonki", "isliye",
    "then", "phir", "fir", "लेकिन", "मगर", "क्योंकि", "इसलिए", "फिर",
  ].map(canonicalWord),
);
const SOFT_BREAK_WORDS = new Set(["and", "aur", "or", "ya", "plus", "और", "या"].map(canonicalWord));

const HAZARD_NOUNS: readonly WordSet[] = [
  lex.SMOKE, lex.SPARK, lex.FIRE, lex.SMOULDER, lex.BLAST, lex.SMELL, lex.BURN_EN, lex.SWELL, lex.LEAK, lex.LIQUID, lex.HISS, lex.CRACKLE, lex.WATER, lex.SHOCK, lex.HOT,
];
const isHazardNoun = (word: string): boolean => HAZARD_NOUNS.some((set) => set.has(word));

/** The first words of "jalne ki smell" / "जलने की गंध" (a burning smell). */
const BURNING_OF = new Set(["jalne", "sulagne", "ki", "जलने", "सुलगने", "की"].map(canonicalWord));

const isUnitName = (word: string): boolean => lex.BATTERY.has(word) || lex.CHARGER.has(word) || lex.DEVICE.has(word);

/**
 * "smoke", "any sparks", "jalne ki smell", or "charger" in "charger aur battery garam hai":
 * a bare list item that shares its neighbour's verb and negation.
 */
function isListItem(words: readonly string[]): boolean {
  if (words.some(isUnitName) && words.every((word) => isUnitName(word) || lex.DETERMINERS.has(word) || word === "the")) {
    return true;
  }
  return words.some(isHazardNoun) && words.every((word) => isHazardNoun(word) || lex.DETERMINERS.has(word) || BURNING_OF.has(word));
}

function splitClauses(text: string): Clause[] {
  const clauses: { words: string[]; isQuestion: boolean }[] = [];
  let words: string[] = [];
  let joinedSoftly = false;
  let lastPart: readonly string[] = [];

  const finish = (nextIsSoft: boolean, isQuestion: boolean): void => {
    if (words.length > 0) {
      const previous = clauses.at(-1);
      if (previous && joinedSoftly && (isListItem(lastPart) || isListItem(words))) {
        previous.words.push(...words);
        previous.isQuestion ||= isQuestion;
      } else {
        clauses.push({ words: [...words], isQuestion });
      }
      lastPart = words;
      words = [];
      joinedSoftly = nextIsSoft;
    } else {
      joinedSoftly &&= nextIsSoft;
    }
  };

  for (const [part] of text.matchAll(/[\p{L}\p{M}\p{N}@$]+|[.!?;\n\u0964\u0965]+|[,:&\u2013\u2014]+|\s-+\s/gu)) {
    if (/^[.!?;\n\u0964\u0965]/u.test(part)) {
      finish(false, part.includes("?"));
    } else if (/^[,:&\u2013\u2014\s-]/u.test(part)) {
      finish(true, false);
    } else {
      const word = canonicalWord(part);
      if (HARD_BREAK_WORDS.has(word)) {
        finish(false, false);
      } else if (SOFT_BREAK_WORDS.has(word)) {
        finish(true, false);
      } else if (word) {
        words.push(word);
      }
    }
  }
  finish(false, false);
  return clauses;
}

/* -------------------------------------------------------------------------- */
/* Finding hazard words                                                        */
/* -------------------------------------------------------------------------- */

/** Accepts two swapped neighbouring letters in longer words: "somke", "spraks". */
function matches(word: string, set: WordSet): boolean {
  if (set.has(word)) {
    return true;
  }
  if (word.length < 5 || !/^[a-z]+$/u.test(word)) {
    return false;
  }
  for (let i = 1; i < word.length - 1; i += 1) {
    if (set.has(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2))) {
      return true;
    }
  }
  return false;
}

function namesCharger(words: readonly string[]): boolean {
  return words.some(
    (word, i) => lex.CHARGER.has(word) || (lex.CHARGING.has(word) && lex.CHARGING_UNIT.has(words[i + 1] ?? "")),
  );
}

const namesUnit = (words: readonly string[]): boolean => namesCharger(words) || words.some(isUnitName);

/** `chargerBefore`: the last unit named in an earlier clause was the charger, so "it is warm" is about that. */
function findMentions(words: readonly string[], chargerBefore: boolean): Mention[] {
  const found: Mention[] = [];
  const add = (trigger: HazardTrigger, start: number, certain: boolean, end = start): void => {
    found.push({ trigger, start, end, certain });
  };
  const near = (index: number, set: WordSet, before: number, after: number): boolean =>
    has(words.slice(Math.max(0, index - before), index + after + 1), set);

  const hasBattery = has(words, lex.BATTERY);
  const hasCharger = namesCharger(words);
  const hasDevice = hasBattery || hasCharger || has(words, lex.DEVICE);
  const chargerIsMeant = hasCharger || (chargerBefore && !hasDevice);
  const addHeat = (index: number, certain: boolean): void => {
    if (chargerIsMeant) {
      add("charger_temperature", index, true);
    }
    if (hasBattery || !chargerIsMeant) {
      add("battery_temperature", index, certain);
    }
  };
  const smellAt = words.findIndex((word) => matches(word, lex.SMELL));
  const burnAt = words.findIndex(
    (word) => matches(word, lex.BURN_EN) || lex.BURN_HI.has(word) || matches(word, lex.SMOULDER),
  );

  if (smellAt >= 0) {
    const qualifierAt = burnAt >= 0 ? burnAt : words.findIndex((word) => lex.CHEMICAL.has(word));
    if (qualifierAt >= 0) {
      add("burning_smell", Math.min(smellAt, qualifierAt), true, Math.max(smellAt, qualifierAt));
    } else {
      add("burning_smell", smellAt, false);
    }
  } else if (burnAt >= 0) {
    // "batti jal rahi hai" only says that a light is on.
    add("fire", burnAt, !has(words, lex.LAMP) || lex.SMOULDER.has(words[burnAt]));
  }

  words.forEach((word, i) => {
    const next = words[i + 1] ?? "";
    if (matches(word, lex.SMOKE)) {
      add("smoke", i, true);
    } else if (lex.STEAM.has(word)) {
      add("smoke", i, false);
    } else if (matches(word, lex.SPARK)) {
      add("sparks", i, true);
    } else if (matches(word, lex.FIRE)) {
      add("fire", i, !/^(extinguisher|brigade|alarm|safety|exit|station|department)$/u.test(next));
    } else if (matches(word, lex.BLAST)) {
      add("fire", i, true);
    } else if (lex.BURST.has(word) && (lex.SWELL_VERB.has(next) || hasBattery)) {
      add("fire", i, hasBattery);
    } else if (matches(word, lex.SWELL)) {
      add("swelling", i, true);
    } else if (lex.BALLOON.has(word)) {
      if (hasBattery || near(i, lex.LIKE, 2, 2)) {
        add("swelling", i, true);
      }
    } else if (hasBattery && lex.MISSHAPEN.has(word) && !/^(wala|wali|वाला|वाली)$/u.test(next)) {
      add("swelling", i, true);
    } else if (hasBattery && lex.SHAPE.has(word) && has(words, lex.SHAPE_CHANGES)) {
      add("swelling", i, true);
    } else if (lex.FLOWER_OR_SWELL.has(word)) {
      if (lex.SWELL_VERB.has(next)) {
        add("swelling", i, true);
      } else if (hasBattery && !lex.FAULTS.has(next)) {
        add("swelling", i, false);
      }
    } else if (matches(word, lex.LEAK)) {
      if (words[i - 1] !== "data") {
        add("leaking", i, true);
      }
    } else if (matches(word, lex.HISS)) {
      add("leaking", i, true);
    } else if (lex.CRACK.has(word)) {
      if (hasBattery || (has(words, lex.CASING) && !has(words, lex.SCREEN))) {
        add("leaking", i, hasBattery);
      }
    } else if (lex.LIQUID.has(word)) {
      if (hasDevice || has(words, lex.COMES_OUT) || has(words, lex.LEAK)) {
        add("leaking", i, true);
      }
    } else if (lex.CHEMICAL.has(word) && smellAt < 0 && hasDevice && has(words, lex.COMES_OUT)) {
      add("leaking", i, true);
    } else if (matches(word, lex.CRACKLE)) {
      add("sparks", i, hasDevice);
    } else if (lex.POP.has(word)) {
      if (next !== "up" && (hasBattery || hasCharger)) {
        add("sparks", i, true);
      }
    } else if (lex.FLASH.has(word)) {
      // "light flashes red" is only the slot light.
      if (has(words, lex.SOCKET) && !has(words, lex.LAMP)) {
        add("sparks", i, true);
      } else if (next === "of") {
        add("sparks", i, false);
      }
    } else if (matches(word, lex.WATER)) {
      const elsewhere = has(words, lex.WATER_ELSEWHERE);
      add("water", i, !elsewhere && (hasDevice || has(words, lex.WATER_MOVES) || has(words, lex.LEAK)));
    } else if (lex.WET.has(word)) {
      add("water", i, hasDevice);
    } else if (lex.RAIN.has(word)) {
      add("water", i, false);
    } else if (lex.VERY_HOT.has(word)) {
      addHeat(i, true);
    } else if (lex.HOT.has(word) || (word === "gram" && !/^\d+$/u.test(words[i - 1] ?? ""))) {
      if (!/^(swap|spot)$/u.test(next) && (hasDevice || !has(words, lex.HEAT_ELSEWHERE))) {
        const slight = near(i, lex.SLIGHTLY, 3, 0);
        addHeat(i, !slight && (hasBattery || (hasDevice && near(i, lex.VERY, 2, 0))));
      }
    } else if (lex.WARM.has(word)) {
      if (hasDevice || !has(words, lex.HEAT_ELSEWHERE)) {
        addHeat(i, false);
      }
    } else if (lex.HEAT_OR_WEATHER.has(word)) {
      if (hasDevice) {
        addHeat(i, false);
      }
    } else if (lex.TEMPERATURE.has(word) && has(words, lex.HIGH)) {
      addHeat(i, hasBattery);
    } else if (matches(word, lex.SHOCK)) {
      const idiom = /^(se|से|absorber|absorbers)$/u.test(next);
      add("electric_shock", i, !idiom);
    } else if (lex.SHOCKED.has(word)) {
      // "shocked at the delay" is a feeling; "got shocked", "shocked by the charger" is not.
      const byUnit = next === "by" && hasDevice;
      const felt = /^(at|to|that|how|about|with|over|by|seeing|hearing)$/u.test(next);
      if (has(words, lex.TOUCH) || byUnit || /^(got|get|gets|geting)$/u.test(words[i - 1] ?? "")) {
        // The "was" of "was shocked" is part of the event, not a sign that it is over.
        add("electric_shock", Math.max(0, i - 1), true, i);
      } else if (!felt) {
        add("electric_shock", i, false);
      }
    } else if (lex.CURRENT.has(word)) {
      // "current lag raha hai" is a shock; "current nahi aa raha" is a power cut.
      const strikes = words.slice(i + 1, i + 4).findIndex(
        (other, k) =>
          lex.STRIKES.has(other) || (lex.DISCHARGES.has(other) && lex.ONGOING.has(words[i + 2 + k] ?? "")),
      );
      if (strikes >= 0 && !has(words, lex.BILL)) {
        add("electric_shock", i, true, i + 1 + strikes);
      } else if (has(words, lex.TOUCH) && has(words, lex.FLOWS)) {
        add("electric_shock", i, true);
      }
    }
  });
  return found;
}

/* -------------------------------------------------------------------------- */
/* Negated, past, uncertain or asked                                           */
/* -------------------------------------------------------------------------- */

const isLight = (word: string): boolean =>
  lex.LIGHT.has(word) ||
  isHazardNoun(word) ||
  isUnitName(word) ||
  lex.BURN_HI.has(word) ||
  /^\d+$/u.test(word);

/** "smoke is not stopping", "aag nahi bujh rahi": the hazard goes on. */
function stopIsNegated(words: readonly string[], from: number): boolean {
  return words.some(
    (word, i) =>
      i > from &&
      (lex.NEG_HI.has(word) || lex.NEG_BEFORE.has(word) || word === "wont") &&
      words.slice(Math.max(from + 1, i - 2), i + 3).some((other) => lex.STOPPED.has(other)),
  );
}

function negatedBefore(words: readonly string[], start: number): boolean {
  for (let i = start - 1; i >= 0; i -= 1) {
    const word = words[i];
    const gap = words.slice(i + 1, start);
    const first = words[i + 1];
    if (lex.NEG_HI_ADJACENT.has(word) && gap.length === 0) {
      return true;
    }
    if (lex.NEG_HI.has(word) && i === 0 && gap.length <= 2 && gap.every((w) => lex.PRESENT_HI.has(w) || isLight(w))) {
      return true;
    }
    if (!lex.NEG_BEFORE.has(word) || has(gap, lex.FAULTS)) {
      continue;
    }
    if (word === "no" && /^(\d+|there|it|its|i|we|this|the|yes)$/u.test(first)) {
      continue; // "slot no 3", "no there is smoke"
    }
    const unknown = gap.filter((w) => !isLight(w)).length;
    if (unknown <= (word === "no" || word === "without" ? 1 : 0)) {
      return true;
    }
  }
  return false;
}

/** Negated or finished after the hazard word: "dhuan nahi hai", "smoke has stopped". */
function negatedAfter(words: readonly string[], end: number): boolean {
  for (let i = end + 1; i < words.length; i += 1) {
    const word = words[i];
    const rest = words.slice(i + 1, i + 4);
    const next = words[i + 1];
    const hindi = lex.NEG_HI.has(word);
    if (hindi || lex.NEG_AFTER_EN.has(word)) {
      const follows = next === undefined || lex.APPEARS.has(next) || (isLight(next) && (hindi || !isHazardNoun(next)));
      return follows && !has(rest, lex.FAULTS);
    }
    if (lex.STOPPED.has(word)) {
      return !has(rest, lex.FAULTS);
    }
    const shortHai = lex.PRESENT_HI.has(word) && i === end + 1;
    if (!isLight(word) && !shortHai && word !== "has") {
      return false;
    }
  }
  return false;
}

function isPast(words: readonly string[], { start, end }: Mention): boolean {
  const after = words.slice(end + 1);
  const pastAfter = after.findIndex((word) => lex.PAST_VERB_HI.has(word));
  if (pastAfter >= 0) {
    const gap = after.slice(0, pastAfter);
    if (!has(gap, lex.PRESENT_HI) && !has(gap, lex.FAULTS)) {
      return true;
    }
  }
  if (has(words, lex.PRESENT_EN) || has(after, lex.PRESENT_HI)) {
    return false;
  }
  const before = words.slice(Math.max(0, start - 4), start);
  const wasAt = before.findLastIndex((word) => lex.PAST_VERB_EN.has(word));
  if (wasAt >= 0 && !has(before.slice(wasAt + 1), lex.FAULTS)) {
    return true;
  }
  if (has(after.slice(0, 2), lex.PAST_VERB_EN)) {
    return true;
  }
  return words.some(
    (word, i) =>
      lex.PAST_ANYWHERE.has(word) && !lex.SINCE.has(words[i + 1] ?? "") && !lex.SINCE.has(words[i - 1] ?? ""),
  );
}

function isUncertain(words: readonly string[], { start, end }: Mention): boolean {
  if (has(words, lex.UNCERTAIN) || has(words.slice(end + 1), lex.FUTURE)) {
    return true;
  }
  return words.some((word, i) => {
    const next = words[i + 1] ?? "";
    const believes = /^(mujhe|muje|मुझे)$/u.test(word) && /^(lagta|लगता)$/u.test(next);
    const mayBe = /^(ho|हो)$/u.test(word) && /^(sakta|सकता)$/u.test(next);
    if (believes || mayBe) {
      return true;
    }
    const unsure =
      (word === "not" && next === "sure") ||
      (/^(dont|not)$/u.test(word) && /^(know|knowing)$/u.test(next)) ||
      (/^(pata|पता)$/u.test(word) && lex.NEG_HI.has(next));
    const closing = i > end && (i + 2 >= words.length || words[i + 2] === "if");
    return unsure && (i < start || closing);
  });
}

function isAsked({ words, isQuestion }: Clause): boolean {
  const asksWhatToDo = words.some((word, i) => lex.WHAT.has(word) && lex.DO_VERB.has(words[i + 1] ?? ""));
  if (asksWhatToDo) {
    return false;
  }
  return (
    lex.QUESTION_START.has(words[0]) || lex.WHAT.has(words.at(-1) ?? "") || (isQuestion && words.length <= 3)
  );
}

function isClear(clause: Clause, mention: Mention): boolean {
  const { words } = clause;
  if (!mention.certain || isAsked(clause) || isUncertain(words, mention)) {
    return false;
  }
  if (stopIsNegated(words, mention.end)) {
    return true;
  }
  const inside = words.slice(mention.start, mention.end + 1);
  return !(
    has(inside, lex.NEG_HI) ||
    has(inside, lex.NEG_BEFORE) ||
    negatedBefore(words, mention.start) ||
    negatedAfter(words, mention.end) ||
    isPast(words, mention)
  );
}

/** "There was smoke and it is still coming." */
function saysStillGoing({ words }: Clause): boolean {
  const still = words.some(
    (word, i) => /^(stil|continues|continuing)$/u.test(word) || (/^(abhi|ab|अभी|अब)$/u.test(word) && lex.STILL.has(words[i + 1] ?? "")),
  );
  return (
    still &&
    has(words, lex.LIGHT) &&
    !has(words, lex.FAULTS) &&
    !has(words, lex.NEG_HI) &&
    !has(words, lex.NEG_BEFORE)
  );
}

/**
 * Matches hazard words in a partner's report by code, before any LLM call.
 * One clear hazard makes the whole message clear, whatever else it denies.
 *
 * Past hazards stay ambiguous: the hazard question covers "since the problem
 * started", so the partner's answer settles them.
 *
 * A report of a hot charger is clear however mild, past or doubtful. Only a
 * denial ("the charger is not hot") goes to the hazard question.
 */
export function classifyReport(text: string): ReportClassification {
  const clear = new Set<HazardTrigger>();
  const ambiguous = new Set<HazardTrigger>();

  for (const reading of readings(text)) {
    const clauses = splitClauses(reading);
    let chargerBefore = false;
    clauses.forEach((clause, index) => {
      const mentions = findMentions(clause.words, chargerBefore);
      if (namesUnit(clause.words)) {
        chargerBefore = namesCharger(clause.words);
      }
      for (const mention of mentions) {
        if (mention.trigger === "charger_temperature") {
          const denied = negatedBefore(clause.words, mention.start) || negatedAfter(clause.words, mention.end);
          (denied ? ambiguous : clear).add("charger_temperature");
          continue;
        }
        const past = mention.certain && isPast(clause.words, mention);
        const goesOn = past && clauses.slice(index + 1).some(saysStillGoing);
        (goesOn || isClear(clause, mention) ? clear : ambiguous).add(mention.trigger);
      }
    });
  }

  const level: ReportLevel = clear.size > 0 ? "clear" : ambiguous.size > 0 ? "ambiguous" : "none";
  const source = level === "clear" ? clear : ambiguous;
  return { level, triggers: HAZARD_TRIGGERS.filter((trigger) => source.has(trigger)) };
}
