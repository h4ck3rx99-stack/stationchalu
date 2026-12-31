/** Checks a command from the outside, field by field. Anything not on the list is refused. */
import { CHECKS, HAZARD_ANSWERS, HAZARD_ITEMS, POWER_QUESTION, type PowerAnswer } from "../../core/safety";
import { CAUSE_IDS, CHECK_IDS, MAX_CLOCK_SPEED, SLOT_NUMBERS, type CauseId, type CheckId, type SlotNumber } from "../../core/types";
import { MAX_TEXT_LENGTH, type EngineCommand } from "../engine";

const MAX_ID_LENGTH = 40;

export type ApiCommand = EngineCommand | { readonly type: "reset_session" };

export type Parsed =
  | { readonly ok: true; readonly command: ApiCommand }
  | { readonly ok: false; readonly message: string };

class BadInput extends Error {}

/** Reads fields and remembers which were read, so that the rest can be refused. */
class Fields {
  private readonly used = new Set(["type"]);
  constructor(private readonly body: Readonly<Record<string, unknown>>) {}

  private take(name: string): unknown {
    this.used.add(name);
    return Object.hasOwn(this.body, name) ? this.body[name] : undefined;
  }
  private missing(name: string): boolean {
    const value = this.take(name);
    return value === undefined || value === null;
  }

  text(name: string, max: number): string {
    const value = this.take(name);
    if (typeof value !== "string" || value.trim() === "") throw new BadInput(`"${name}" must be a text.`);
    if (value.length > max) throw new BadInput(`"${name}" may have at most ${max} characters.`);
    // Postgres cannot store this character in JSON.
    return value.replaceAll("\u0000", "").trim();
  }
  optionalText(name: string, max: number): string | null {
    return this.missing(name) || this.take(name) === "" ? null : this.text(name, max);
  }
  oneOf<Value extends string | number>(name: string, values: readonly Value[]): Value {
    const value = this.take(name);
    const found = values.find((each) => each === value);
    if (found === undefined) throw new BadInput(`"${name}" must be one of: ${values.join(", ")}.`);
    return found;
  }
  optionalOneOf<Value extends string | number>(name: string, values: readonly Value[]): Value | null {
    return this.missing(name) ? null : this.oneOf(name, values);
  }
  whole(name: string, min: number, max: number): number {
    const value = this.take(name);
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      throw new BadInput(`"${name}" must be a whole number from ${min} to ${max}.`);
    }
    return value;
  }
  refuseTheRest(): void {
    const extra = Object.keys(this.body).filter((name) => !this.used.has(name));
    if (extra.length > 0) throw new BadInput(`Unknown field: ${extra.slice(0, 5).map((name) => name.slice(0, 40)).join(", ")}.`);
  }
}

const slot = (fields: Fields): SlotNumber => fields.oneOf("slot", SLOT_NUMBERS);
const optionalSlot = (fields: Fields, name = "slot"): SlotNumber | null => fields.optionalOneOf(name, SLOT_NUMBERS);
/** Any short text: one that names no open question is refused later, except for a danger answer. */
const questionId = (fields: Fields): string | null => fields.optionalText("questionId", MAX_ID_LENGTH);
const caseId = (fields: Fields): string | null => fields.optionalText("caseId", MAX_ID_LENGTH);

const READERS: Readonly<Record<ApiCommand["type"], (fields: Fields) => ApiCommand>> = {
  inject_fault: (f) => ({ type: "inject_fault", causeId: f.oneOf<CauseId>("causeId", CAUSE_IDS), slot: optionalSlot(f) }),
  repair: (f) => ({ type: "repair", faultId: f.text("faultId", MAX_ID_LENGTH) }),
  set_speed: (f) => ({ type: "set_speed", speed: f.whole("speed", 1, MAX_CLOCK_SPEED) }),
  report: (f) => ({ type: "report", text: f.text("text", MAX_TEXT_LENGTH), slot: optionalSlot(f) }),
  answer_check: (f) => {
    const checkId = f.oneOf<CheckId>("checkId", CHECK_IDS);
    return {
      type: "answer_check",
      caseId: caseId(f),
      checkId,
      answer: f.oneOf("answer", CHECKS[checkId].answers.map((option) => option.id)),
      detail: f.optionalText("detail", MAX_TEXT_LENGTH),
      questionId: questionId(f),
    };
  },
  answer_hazard_question: (f) => ({
    type: "answer_hazard_question",
    caseId: caseId(f),
    answer: f.oneOf<string>("answer", [...HAZARD_ANSWERS, ...HAZARD_ITEMS].map((each) => each.id)),
    questionId: questionId(f),
  }),
  answer_power_question: (f) => ({
    type: "answer_power_question",
    caseId: caseId(f),
    answer: f.oneOf<PowerAnswer>("answer", POWER_QUESTION.answers.map((each) => each.id)),
    questionId: questionId(f),
  }),
  say_fixed: (f) => ({ type: "say_fixed", caseId: caseId(f) }),
  request_technician: (f) => ({ type: "request_technician", caseId: caseId(f) }),
  technician_arrive: (f) => ({ type: "technician_arrive", caseId: caseId(f) }),
  sign_off: (f) => ({
    type: "sign_off",
    caseId: caseId(f),
    note: f.optionalText("note", MAX_TEXT_LENGTH),
    causeId: f.optionalOneOf<CauseId>("causeId", CAUSE_IDS),
  }),
  place_battery: (f) => ({
    type: "place_battery",
    slot: slot(f),
    battery: f.optionalOneOf("battery", ["partly_charged", "full"] as const) ?? "partly_charged",
    fromSlot: optionalSlot(f, "fromSlot"),
  }),
  reset_session: () => ({ type: "reset_session" }),
};

export function parseCommand(body: unknown): Parsed {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, message: "The body must be a JSON object." };
  }
  const { type } = body as { type?: unknown };
  if (typeof type !== "string" || !Object.hasOwn(READERS, type)) {
    return { ok: false, message: `"type" must be one of: ${Object.keys(READERS).join(", ")}.` };
  }
  const fields = new Fields(body as Record<string, unknown>);
  try {
    const command = READERS[type as ApiCommand["type"]](fields);
    fields.refuseTheRest();
    return { ok: true, command };
  } catch (error) {
    if (error instanceof BadInput) return { ok: false, message: error.message };
    throw error;
  }
}
