/** What a person can ask for. The list is closed, and none of these can close a case. */
import type { CaseView } from "../../core/case";
import {
  CHECKS,
  HAZARD_ITEMS,
  classifyReport,
  type HazardAnswer,
} from "../../core/safety";
import { physicalView } from "../../core/sim";
import {
  NOT_SURE_ANSWER,
  type CauseId,
  type CheckId,
  type SlotNumber,
} from "../../core/types";
import { failuresNow, lookAtGate, report, run } from "./advance";
import { fixCheck, focusSlot, pendingCheck, ranking, stationPaused } from "./diagnosis";
import { faultsInPlace } from "./facts";
import { actionsForPartner, factsOnly, slotTouch, technicianIsHere } from "./handling";
import { activeJob } from "./jobs";
import { HOME_STATION_ID } from "./scenario";
import { notice } from "./sensors";
import type { World } from "./world";

export type EngineCommand =
  | { readonly type: "inject_fault"; readonly causeId: CauseId; readonly slot: SlotNumber | null }
  | { readonly type: "repair"; readonly faultId: string }
  | { readonly type: "set_speed"; readonly speed: number }
  | { readonly type: "report"; readonly text: string; readonly slot: SlotNumber | null }
  | {
      readonly type: "answer_check";
      readonly caseId: string | null;
      readonly checkId: CheckId;
      readonly answer: string;
      readonly detail: string | null;
    }
  /** `answer` is yes, not_sure, no, or the id of an item in the list, which means yes. */
  | { readonly type: "answer_hazard_question"; readonly caseId: string | null; readonly answer: string }
  | { readonly type: "say_fixed"; readonly caseId: string | null }
  | { readonly type: "request_technician"; readonly caseId: string | null }
  | { readonly type: "technician_arrive"; readonly caseId: string | null }
  | {
      readonly type: "sign_off";
      readonly caseId: string | null;
      readonly note: string | null;
      /** What the technician found, if they say. */
      readonly causeId: CauseId | null;
    }
  | {
      readonly type: "place_battery";
      readonly slot: SlotNumber;
      readonly battery: "partly_charged" | "full";
      /** Move the battery from this slot instead of bringing a new one. */
      readonly fromSlot: SlotNumber | null;
    };

export type EngineCommandType = EngineCommand["type"];

export interface Refusal {
  readonly code: string;
  readonly message: string;
}

export type Outcome =
  | { readonly ok: true; readonly notice: string | null }
  | ({ readonly ok: false } & Refusal);

const done: Outcome = { ok: true, notice: null };
const refuse = (code: string, message: string): Outcome => ({ ok: false, code, message });

/** The named case, or the newest open one that fits. */
function pickCase(world: World, caseId: string | null, fits: (view: CaseView) => boolean): CaseView | undefined {
  if (caseId !== null) return world.findCase(caseId);
  return world.openCases.findLast(fits) ?? world.openCases.at(-1);
}

const noCase = refuse("no_case", "There is no such open case.");

function fromTransition(result: ReturnType<typeof run>): Outcome {
  return result.ok ? done : refuse(result.code, result.reason);
}

/** "slot 3", "slot no. 3", "स्लॉट ३". Anything less plain counts as no slot. */
function slotInText(text: string): SlotNumber | null {
  const western = text.replace(/[\u0966-\u096f]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
  const found = [...western.matchAll(/(?:slot|स्लॉट|स्लाट)\s*(?:no\.?|number|नंबर|नं\.?|#)?\s*(\d+)/giu)].map((match) => Number(match[1]));
  const [slot] = found;
  return new Set(found).size === 1 && slot >= 1 && slot <= 8 ? (slot as SlotNumber) : null;
}

/**
 * Hazard words in anything a partner writes. Code decides here, before any LLM.
 * Returns true if the text led to a hazard or to the hazard question.
 */
function hazardWords(world: World, caseId: string, text: string | null, slot: SlotNumber | null): boolean {
  const { level, triggers } = classifyReport(text ?? "");
  const find = (): CaseView | undefined => world.findCase(caseId);
  if (level === "clear") {
    for (const trigger of triggers) {
      const view = find();
      if (view !== undefined) run(world, view, { type: "report_hazard", trigger, source: "report", slot });
    }
    return true;
  }
  const view = find();
  if (level !== "ambiguous" || view === undefined || view.state === "HAZARD" || view.hazardStatus === "asking") return false;
  const result = run(world, view, { type: "ask_hazard_question" });
  return result.ok;
}

async function reportProblem(world: World, command: Extract<EngineCommand, { type: "report" }>): Promise<Outcome> {
  const named = command.slot ?? slotInText(command.text);
  const { level } = classifyReport(command.text);
  let slots: readonly SlotNumber[] = named === null ? [] : [named];
  if (named === null && level !== "clear") {
    // No slot was named. If the sensors show exactly where the trouble is, the
    // report is about that. If they show nothing, it could be anywhere.
    const seen = notice(await world.reading());
    if (!seen.station && seen.slots.length > 0) {
      const known = world.openCases.findLast((view) => view.affectedSlots.some((slot) => seen.slots.includes(slot)));
      slots = known === undefined ? seen.slots : seen.slots.filter((slot) => known.affectedSlots.includes(slot));
    }
  }
  const caseId = report(world, slots, "partner", command.text);
  hazardWords(world, caseId, command.text, named);
  return done;
}

/** The two checks that change something physically: doing them is the repair. */
function doneByHand(world: World, checkId: CheckId, slot: SlotNumber): void {
  const base = { simTime: world.now, sessionId: world.sessionId, actor: "partner", stationId: HOME_STATION_ID, slot } as const;
  if (checkId === "reseat_connector") world.append([{ ...base, type: "connector_reseated" }]);
  if (checkId === "clear_vents") world.append([{ ...base, type: "vents_cleared" }]);
}

async function answerCheck(world: World, command: Extract<EngineCommand, { type: "answer_check" }>): Promise<Outcome> {
  const view = pickCase(world, command.caseId, (each) =>
    pendingCheck(each) === command.checkId || (each.state === "PARTNER_FIX" && fixCheck(each.actingCause) === command.checkId));
  if (view === undefined) return noCase;
  if (!CHECKS[command.checkId].answers.some((option) => option.id === command.answer)) {
    return refuse("bad_answer", "This is not one of the answers to this check.");
  }
  const slot = await focusSlot(world, view);
  const { checkId, answer, detail } = command;
  if (view.state === "PARTNER_FIX" && fixCheck(view.actingCause) === checkId) {
    // The step is the fix now, not a question: doing it starts the gate.
    if (answer === NOT_SURE_ANSWER) return refuse("not_done", "Please do this step first, or ask for a technician.");
    if (slot !== null) doneByHand(world, checkId, slot);
    const outcome = await sayFixed(world, view.caseId);
    if (outcome.ok) hazardWords(world, view.caseId, detail, null);
    return outcome;
  }
  if (pendingCheck(view) === checkId && answer !== NOT_SURE_ANSWER && slot !== null && view.hazardStatus !== "asking") {
    doneByHand(world, checkId, slot);
  }
  const result = run(world, world.findCase(view.caseId) ?? view, { type: "answer_check", checkId, slot, answer, detail });
  if (!result.ok) return fromTransition(result);
  hazardWords(world, view.caseId, detail, null);
  return done;
}

function answerHazard(world: World, command: Extract<EngineCommand, { type: "answer_hazard_question" }>): Outcome {
  const view = pickCase(world, command.caseId, (each) => each.hazardStatus === "asking");
  if (view === undefined) return noCase;
  if (view.hazardStatus !== "asking") return refuse("not_asked", "No hazard question is open.");
  const item = HAZARD_ITEMS.find((each) => each.id === command.answer);
  if (item === undefined) {
    return fromTransition(run(world, view, { type: "answer_hazard_question", answer: command.answer as HazardAnswer }));
  }
  for (const trigger of item.triggers) {
    const result = run(world, world.findCase(view.caseId) ?? view, {
      type: "report_hazard", trigger, source: "partner_answer", slot: null,
    });
    if (!result.ok) return fromTransition(result);
  }
  return done;
}

/** A claim, never proof. It starts the gate, or is refused with what the readings show. */
async function sayFixed(world: World, caseId: string | null): Promise<Outcome> {
  const beingFixed = ["PARTNER_FIX", "TECHNICIAN", "WAITING_POWER"];
  const view = pickCase(world, caseId, (each) => beingFixed.includes(each.state) || each.state === "VERIFYING");
  if (view === undefined) return noCase;
  if (view.state === "VERIFYING") {
    const { report: gate, refusal, actions } = await lookAtGate(world, view);
    const [failure] = await failuresNow(world, view);
    const [needed] = await actionsForPartner(world, actions);
    return refuse("still_checking", refusal ?? failure ?? needed?.message ?? gate?.failures[0]?.message ?? "The readings are still being checked.");
  }
  if (view.state === "DIAGNOSING" && view.hazardStatus !== "asking") {
    const [failure] = await failuresNow(world, view);
    if (failure !== undefined) return refuse("still_broken", failure);
    // The readings look good, so let the gate decide.
    const causeId = (await ranking(world, view))[0]?.causeId ?? null;
    const acted = run(world, view, { type: "act", causeId, route: "PARTNER_FIX" });
    if (!acted.ok) return fromTransition(acted);
  }
  const latest = world.findCase(view.caseId) ?? view;
  const result = run(world, latest, { type: "partner_says_fixed", slot: latest.affectedSlots[0] ?? null, note: null });
  if (!result.ok) return fromTransition(result);
  const verifying = world.findCase(view.caseId);
  if (verifying === undefined) return done;
  // What is wrong at this very moment comes first: the gate's own readings may be a few seconds old.
  const [failure] = await failuresNow(world, verifying);
  const look = await lookAtGate(world, verifying);
  const [needed] = await actionsForPartner(world, look.actions);
  return { ok: true, notice: look.refusal ?? failure ?? needed?.message ?? look.report?.failures[0]?.message ?? null };
}

function injectFault(world: World, { causeId, slot }: Extract<EngineCommand, { type: "inject_fault" }>): Outcome {
  const inSlot = ["C0", "C4", "C5", "C6"].includes(causeId);
  const inBattery = ["C7", "C8", "C9"].includes(causeId);
  if ((inSlot || inBattery) && slot === null) return refuse("slot_needed", "This fault needs a slot.");
  if (inBattery && slot !== null && physicalView(world.coreEvents, HOME_STATION_ID, world.now).slots[slot].batteryId === null) {
    return refuse("no_battery", `Slot ${slot} holds no battery to break.`);
  }
  const at = inSlot || inBattery ? slot : null;
  if (faultsInPlace(world).some((fault) => fault.causeId === causeId && fault.slot === at)) {
    return refuse("already_broken", "This fault is already there.");
  }
  const count = world.events.filter((event) => event.type === "fault_injected").length;
  world.append([
    { type: "fault_injected", simTime: world.now, sessionId: world.sessionId, actor: "simulator",
      stationId: HOME_STATION_ID, faultId: `fault-${count + 1}`, causeId, slot: at },
  ]);
  return done;
}

function repair(world: World, faultId: string): Outcome {
  const fault = faultsInPlace(world).find((each) => each.faultId === faultId);
  if (fault === undefined) return refuse("no_fault", "There is no such fault to repair.");
  world.append([
    { type: "fault_repaired", simTime: world.now, sessionId: world.sessionId, actor: "simulator",
      stationId: HOME_STATION_ID, faultId, causeId: fault.causeId, slot: fault.slot },
  ]);
  return done;
}

function setSpeed(world: World, speed: number): Outcome {
  if (world.openCases.some((view) => view.hazardStatus === "asking")) {
    return refuse("hazard_open", "The speed cannot change while the hazard question is open.");
  }
  if (world.clock.speed === speed) return done;
  world.append([
    { type: "clock_speed_changed", simTime: world.now, sessionId: world.sessionId, actor: "operations",
      speed, serverTime: world.serverNow },
  ]);
  return done;
}

async function placeBattery(world: World, command: Extract<EngineCommand, { type: "place_battery" }>): Promise<Outcome> {
  const { slot, fromSlot } = command;
  if (fromSlot === slot) return refuse("same_slot", "Choose two different slots.");
  const reading = await world.reading();
  if (!technicianIsHere(world)) {
    const touched = (fromSlot === null ? [slot] : [slot, fromSlot]).map((each) => ({ each, touch: slotTouch(reading, each) }));
    const hot = touched.find(({ touch }) => touch === "too_hot");
    if (hot !== undefined) return refuse("too_hot", `Slot ${hot.each} is too hot to touch. Keep away and wait.`);
    if (stationPaused(world)) return refuse("hazard_open", "Do not touch anything while there may be a hazard.");
    const unknown = touched.find(({ touch }) => touch === "unknown");
    if (unknown !== undefined) {
      return refuse("temperature_unknown", `The temperature of slot ${unknown.each} is not known. Please wait, and do not touch it.`);
    }
  }

  const now = physicalView(world.coreEvents, HOME_STATION_ID, world.now).slots;
  const base = { simTime: world.now, sessionId: world.sessionId, actor: "partner", stationId: HOME_STATION_ID } as const;
  const moved = fromSlot === null ? null : now[fromSlot].batteryId;
  if (fromSlot !== null && moved === null) return refuse("no_battery", `Slot ${fromSlot} is empty.`);

  // In a battery fault, the battery that comes out is the bad one: it leaves service.
  const out = now[slot].batteryId;
  const faulty = notice(reading).slots.includes(slot);
  const retires = world.openCases.some(({ closing, plan }) =>
    closing.awaitingRetirement.some((each) => each === slot || each === null) ||
    (closing.awaitingRetirement.length > 0 && plan.slots.includes(slot) && faulty),
  );
  if (out !== null && retires) {
    world.append([
      { ...base, type: "battery_taken_out_of_service", slot, batteryId: out, reason: "Replaced during a battery fault." },
    ]);
  }
  const count = world.events.filter((event) => event.type === "battery_placed").length;
  world.append([
    { ...base, type: "battery_placed", slot,
      battery: moved === null
        ? { id: `sim-battery-new-${count + 1}`, soc: command.battery === "full" ? 100 : 40, inTest: true }
        // The charge of a moved battery is whatever it is: the sensors will read it.
        : { id: moved, soc: null, inTest: false } },
  ]);
  return done;
}

function technicianArrives(world: World, caseId: string | null): Outcome {
  const view = pickCase(world, caseId, (each) => activeJob(world, each)?.status === "en_route");
  if (view === undefined) return noCase;
  const job = activeJob(world, view);
  if (job === undefined) return refuse("no_technician", "No technician is on the way to this case.");
  if (job.status === "on_site") return refuse("already_here", "The technician is already here.");
  world.append([
    { type: "technician_arrived", simTime: world.now, sessionId: world.sessionId, actor: "technician",
      caseId: view.caseId, technicianId: job.technicianId, jobCardId: job.jobCardId },
  ]);
  return done;
}

function signOff(world: World, command: Extract<EngineCommand, { type: "sign_off" }>): Outcome {
  const view = pickCase(world, command.caseId, (each) => activeJob(world, each)?.status === "on_site");
  if (view === undefined) return noCase;
  const job = activeJob(world, view);
  if (job?.status !== "on_site") return refuse("not_here", "A technician must be at the station to sign off.");
  return fromTransition(
    run(world, view, {
      type: "technician_sign_off",
      technicianId: job.technicianId,
      note: command.note,
      ...(command.causeId === null ? {} : { causeId: command.causeId }),
    }),
  );
}

/** Applies one command to a world that is up to date. A refusal may leave events behind: roll back. */
export async function apply(world: World, command: EngineCommand): Promise<Outcome> {
  const outcome = await applyCommand(world, command);
  // These texts go straight to a partner, so they may state facts but not ask for a battery to be handled.
  if (!outcome.ok) return { ...outcome, message: factsOnly(outcome.message) || "The readings are still being checked." };
  return { ok: true, notice: outcome.notice === null ? null : factsOnly(outcome.notice) || null };
}

async function applyCommand(world: World, command: EngineCommand): Promise<Outcome> {
  switch (command.type) {
    case "inject_fault":
      return injectFault(world, command);
    case "repair":
      return repair(world, command.faultId);
    case "set_speed":
      return setSpeed(world, command.speed);
    case "report":
      return reportProblem(world, command);
    case "answer_check":
      return answerCheck(world, command);
    case "answer_hazard_question":
      return answerHazard(world, command);
    case "say_fixed":
      return sayFixed(world, command.caseId);
    case "request_technician": {
      const view = pickCase(world, command.caseId, () => true);
      return view === undefined ? noCase : fromTransition(run(world, view, { type: "request_technician" }));
    }
    case "technician_arrive":
      return technicianArrives(world, command.caseId);
    case "sign_off":
      return signOff(world, command);
    case "place_battery":
      return placeBattery(world, command);
  }
}
