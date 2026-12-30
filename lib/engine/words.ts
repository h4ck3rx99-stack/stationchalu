/**
 * Hazard words, in one place. Every text in every request is matched here by
 * code, whatever becomes of the request itself: refused, malformed, too long or
 * sent to a full session. What is found is recorded before anything else is.
 */
import type { CaseView } from "../../core/case";
import {
  CHECKS,
  HAZARD_ANSWERS,
  HAZARD_ITEMS,
  classifyReport,
  type ReportClassification,
} from "../../core/safety";
import { CAUSE_IDS, CHECK_IDS, SLOT_NUMBERS, type HazardTrigger, type SlotNumber } from "../../core/types";
import { report, run } from "./advance";
import type { World } from "./world";

export const MAX_TEXT_LENGTH = 500;

export interface HazardWords {
  readonly found: readonly (ReportClassification & { readonly text: string; readonly slot: SlotNumber | null })[];
  /** The case the request named, if it did. It may not exist. */
  readonly caseId: string | null;
  /** The request was meant as a new report, so it is not about whatever case is open. */
  readonly isReport: boolean;
}

/**
 * Values a request may contain that a person chose from a list and did not
 * write. "burning_smell" as an answer is handled as an answer.
 */
const LISTED_VALUES = new Set<string>([
  ...CAUSE_IDS,
  ...CHECK_IDS,
  ...CHECK_IDS.flatMap((id) => CHECKS[id].answers.map((answer) => answer.id)),
  ...HAZARD_ANSWERS.map((answer) => answer.id),
  ...HAZARD_ITEMS.map((item) => item.id),
]);

/** "slot 3", "slot no. 3", "स्लॉट ३". Anything less plain counts as no slot. */
export function slotInText(text: string): SlotNumber | null {
  const western = text.replace(/[\u0966-\u096f]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
  const found = [...western.matchAll(/(?:slot|स्लॉट|स्लाट)\s*(?:no\.?|number|नंबर|नं\.?|#)?\s*(\d+)/giu)].map((match) => Number(match[1]));
  const [slot] = found;
  return new Set(found).size === 1 && slot >= 1 && slot <= 8 ? (slot as SlotNumber) : null;
}

/** Every string anywhere in a value, so that a field added later is covered too. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(strings);
}

function classify(texts: readonly string[], slot: SlotNumber | null): HazardWords["found"] {
  return texts
    .map((text) => text.replaceAll("\u0000", "").trim())
    .filter((text) => text !== "" && !LISTED_VALUES.has(text))
    .map((text) => ({ ...classifyReport(text), text, slot: slot ?? slotInText(text) }))
    .filter(({ level }) => level !== "none")
    // Clear ones first: after a hazard there is no question left to ask.
    .sort((a, b) => Number(b.level === "clear") - Number(a.level === "clear"));
}

/** The hazard words in a request body, before anyone has checked whether it is a valid command. */
export function wordsInBody(body: unknown): HazardWords | null {
  const { type, slot, caseId } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const isReport = type === "report";
  const found = classify(strings(body), isReport ? (SLOT_NUMBERS.find((each) => each === slot) ?? null) : null);
  return found.length === 0 ? null : { found, caseId: typeof caseId === "string" ? caseId : null, isReport };
}

/** The same for a body that is not valid JSON, or was cut off at the limit: every quoted piece counts. */
export function wordsInBrokenBody(raw: string): HazardWords | null {
  const pieces = [...raw.matchAll(/"((?:[^"\\]|\\.)*)/g)].map((match) => match[1]);
  const found = classify(pieces.length > 0 ? pieces : [raw], null);
  return found.length === 0 ? null : { found, caseId: null, isReport: true };
}

export function isClear(words: HazardWords | null): boolean {
  return words?.found.some(({ level }) => level === "clear") ?? false;
}

/** The open hazard already covers this, so writing it down again would only fill the log. */
function alreadyRaised(view: CaseView, trigger: HazardTrigger, slot: SlotNumber | null): boolean {
  if (view.hazardStatus !== "active") return false;
  const since = view.timeline.findLastIndex(({ event, accepted }) => accepted && event.type === "technician_sign_off");
  return view.timeline
    .slice(since + 1)
    .some(({ event }) => event.type === "hazard_status_changed" && event.trigger === trigger && event.slot === slot);
}

/**
 * Records what was found: a hazard for clear words, the stored question for
 * unclear ones. `caseId` is the case that the accepted command was about.
 */
export function raiseHazards(world: World, words: HazardWords, caseId: string | null): void {
  const open = (id: string | null): CaseView | undefined => world.openCases.find((view) => view.caseId === id);
  let filed: string | null = null;
  for (const { level, triggers, text, slot } of words.found) {
    const covering = world.openCases.find((view) => slot !== null && view.plan.slots.includes(slot));
    const about: CaseView | undefined =
      open(caseId) ?? open(filed) ?? open(words.caseId) ?? (words.isReport ? undefined : (covering ?? world.openCases.at(-1)));
    const known = world.openCases.some((view) => triggers.every((trigger) => alreadyRaised(view, trigger, slot)));
    if (about === undefined && level === "clear" && known) continue;
    // Nobody has a case for this yet, or it is a report that was refused.
    const id: string = about?.caseId ?? report(world, slot === null ? [] : [slot], "partner", text.slice(0, MAX_TEXT_LENGTH));
    if (about === undefined) filed = id;
    if (level === "clear") {
      for (const trigger of triggers) {
        const view = open(id);
        if (view !== undefined && !alreadyRaised(view, trigger, slot)) {
          run(world, view, { type: "report_hazard", trigger, source: "report", slot });
        }
      }
    } else {
      const view = open(id);
      if (view !== undefined && view.state !== "HAZARD" && view.hazardStatus !== "asking") {
        run(world, view, { type: "ask_hazard_question" });
      }
    }
  }
}
