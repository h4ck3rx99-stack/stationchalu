/** What a person can ask for. The list is closed, and none of these can close a case. */
import type { CaseView } from "../../core/case";
import {
  CHECKS,
  HAZARD_ITEMS,
  LATE_DANGER_ANSWER,
  classifyReport,
  readPowerAnswer,
  type PowerAnswer,
  type HazardAnswer,
} from "../../core/safety";
import { physicalView } from "../../core/sim";
import {
  NOT_SURE_ANSWER,
  type CauseId,
  type CheckId,
  type SlotNumber,
  type StationReading,
} from "../../core/types";
import { failuresNow, lookAtGate, report, run } from "./advance";
import { stillHot } from "./cooling";
import { compareSwap, dangerSignedOff, fixCheck, focusSlot, openDangerQuestion, openQuestion, pendingCheck, powerQuestionId, ranking, stationPaused, suspectBattery } from "./diagnosis";
import { faultsInPlace } from "./facts";
import { actionsForPartner, slotTouch, technicianIsHere } from "./handling";
import { slotInText } from "./words";
import { actionReason, factsOnly, failureReason, type Reason } from "./reasons";
import { activeJob } from "./jobs";
import { closeQuestion, openPowerQuestion, topic } from "./power";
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
      /** The `questionId` this answers, or null from a client that does not say. */
      readonly questionId: string | null;
    }
  /** `answer` is yes, not_sure, no, or the id of an item in the list, which means yes. */
  | { readonly type: "answer_hazard_question"; readonly caseId: string | null; readonly answer: string; readonly questionId: string | null }
  /** Whether the power is back, or whether the neighbours have power: whichever is open. */
  | { readonly type: "answer_power_question"; readonly caseId: string | null; readonly answer: PowerAnswer; readonly questionId: string | null }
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

/**
 * Our assumption: nobody reads the danger question and its list in less real
 * time than this. A quicker "no" is a stray tap, such as the second half of a
 * double tap on the button that was there before.
 */
export const MIN_READING_MS = 1_500;

export type EngineCommandType = EngineCommand["type"];

export interface Refusal {
  readonly code: string;
  readonly message: string;
  /** The values behind it, if there are any. */
  readonly reason: Reason | null;
}

export type Outcome =
  /** `notice`: something to know although the command was accepted. */
  | {
      readonly ok: true;
      readonly notice: Reason | null;
      /** The case it was about, if there is one. */
      readonly caseId?: string;
    }
  | ({ readonly ok: false } & Refusal);

const done = { ok: true, notice: null } as const satisfies Outcome;
const refuse = (code: string, message: string, reason: Reason | null = null): Outcome => ({ ok: false, code, message, reason });

/** The named case, or the newest open one that fits. */
function pickCase(world: World, caseId: string | null, fits: (view: CaseView) => boolean): CaseView | undefined {
  if (caseId !== null) return world.findCase(caseId);
  return world.openCases.findLast(fits) ?? world.openCases.at(-1);
}

/** The answer was given to another question than the one that is open now. Nothing of it is applied. */
const questionChanged = refuse("question_changed", "The question has changed. Please look again.");

const noCase = refuse("no_case", "There is no such open case.");

function fromTransition(result: ReturnType<typeof run>): Outcome {
  return result.ok ? done : refuse(result.code, result.reason);
}

async function reportProblem(world: World, command: Extract<EngineCommand, { type: "report" }>): Promise<Outcome> {
  const named = command.slot ?? slotInText(command.text);
  const { level } = classifyReport(command.text);
  const asked = world.openCases.findLast((view) => openPowerQuestion(world, view) !== null);
  const open = asked === undefined ? null : openPowerQuestion(world, asked);
  if (asked !== undefined && open !== null && named === null && level === "none") {
    // A plain yes or no is the answer, and no new problem. Anything else is a report as always.
    const answer = readPowerAnswer(command.text, topic(open));
    if (answer !== null) {
      world.append([closeQuestion(world, asked, answer, command.text)]);
      return { ...done, caseId: asked.caseId };
    }
  }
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
  return { ...done, caseId: report(world, slots, "partner", command.text) };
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
  if (command.questionId !== null && command.questionId !== openQuestion(world, view)) return questionChanged;
  const slot = await focusSlot(world, view);
  const { checkId, answer, detail } = command;
  if (view.state === "PARTNER_FIX" && fixCheck(view.actingCause) === checkId) {
    // The step is the fix now, not a question: doing it starts the gate.
    if (answer === NOT_SURE_ANSWER) return refuse("not_done", "Please do this step first, or ask for a technician.");
    if (slot !== null) doneByHand(world, checkId, slot);
    return startVerification(world, view.caseId);
  }
  if (pendingCheck(view) === checkId && answer !== NOT_SURE_ANSWER && slot !== null && view.hazardStatus !== "asking") {
    doneByHand(world, checkId, slot);
  }
  const result = run(world, world.findCase(view.caseId) ?? view, { type: "answer_check", checkId, slot, answer, detail });
  if (!result.ok) return fromTransition(result);
  // Once per answer, now, while the readings of the swap are there.
  const compared = await compareSwap(world, view.caseId);
  if (compared !== null) world.append([compared]);
  return { ...done, caseId: view.caseId };
}

/** Real milliseconds since the open danger question was asked. The clock keeps its speed while it is open. */
function realTimeSinceAsked(world: World, view: CaseView): number {
  const asked = view.timeline.findLast(({ event, accepted }) => accepted && event.type === "hazard_question_asked")?.event;
  return asked === undefined ? Infinity : (world.now - asked.simTime) / world.clock.speed;
}

/**
 * A danger that someone saw, told in answer to a question that is no longer
 * open. It counts all the same: someone else's "no" does not take it back.
 */
function lateDanger(world: World, known: CaseView | undefined, answer: string): Outcome {
  // Without its case, the danger still counts. It gets a case like any other report.
  const seen = known ?? world.findCase(report(world, [], "partner", null));
  if (seen === undefined) return noCase;
  const triggers = HAZARD_ITEMS.find((each) => each.id === answer)?.triggers ?? [];
  if (seen.hazardStatus === "active" && triggers.length === 0) return { ...done, caseId: seen.caseId };
  // A closed case cannot take it. The report opens it again, or opens a new one.
  const id = seen.state === "CLOSED" ? report(world, seen.affectedSlots, "partner", null) : seen.caseId;
  const latest = (): CaseView => world.findCase(id) ?? seen;
  if (triggers.length > 0) {
    for (const trigger of triggers) {
      const result = run(world, latest(), { type: "report_hazard", trigger, source: "partner_answer", slot: null });
      if (!result.ok) return fromTransition(result);
    }
    return { ...done, caseId: id };
  }
  // "Yes" and "not sure" name no danger, so the log needs the question they answer.
  if (latest().hazardStatus !== "asking") {
    const asked = run(world, latest(), { type: "ask_hazard_question" });
    if (!asked.ok) return fromTransition(asked);
  }
  const result = run(world, latest(), { type: "answer_hazard_question", answer: answer as HazardAnswer });
  return result.ok ? { ...done, caseId: id } : fromTransition(result);
}

/** Once for each question, however often and from however many screens it arrives. */
function writeDownLateAnswer(world: World, view: CaseView, questionId: string, answer: string): Outcome {
  if (!world.events.some((event) => event.type === "late_danger_answer" && event.questionId === questionId)) {
    world.append([
      { type: "late_danger_answer", simTime: world.now, sessionId: world.sessionId, actor: "partner", caseId: view.caseId, questionId, answer },
    ]);
  }
  return { ok: true, notice: { code: "late_danger_answer", conditionId: null, slot: null, measured: null, unit: null, message: LATE_DANGER_ANSWER.en }, caseId: view.caseId };
}

function answerHazard(world: World, command: Extract<EngineCommand, { type: "answer_hazard_question" }>): Outcome {
  const view = pickCase(world, command.caseId, (each) => each.hazardStatus === "asking");
  // An item of the list can be a new danger. A plain "yes" is about its own question only.
  const isPlain = command.answer === "yes" || command.answer === "not_sure";
  if (view === undefined) return command.answer === "no" ? noCase : lateDanger(world, undefined, command.answer);
  if (command.questionId !== null && command.questionId !== openDangerQuestion(world, view)) {
    if (isPlain && command.caseId !== null && dangerSignedOff(world, view, command.questionId)) {
      return writeDownLateAnswer(world, view, command.questionId, command.answer);
    }
    // Only "no" can clear a danger, so only "no" depends on the question it was given to.
    return command.answer === "no" ? questionChanged : lateDanger(world, view, command.answer);
  }
  if (view.hazardStatus !== "asking") {
    // Without the id of its question, nobody can say that it is an old one.
    return isPlain ? lateDanger(world, view, command.answer) : refuse("not_asked", "No hazard question is open.");
  }
  // Only "no" clears a danger, so only "no" has to wait. Every other answer is the safe direction.
  if (command.answer === "no" && realTimeSinceAsked(world, view) < MIN_READING_MS) {
    return refuse("too_soon", "This answer came before the question could be read. Please read the whole list first.");
  }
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

/** Only what the partner says. What follows from it is decided in `advance`. */
function answerPower(world: World, command: Extract<EngineCommand, { type: "answer_power_question" }>): Outcome {
  const view = pickCase(world, command.caseId, (each) => openPowerQuestion(world, each) !== null);
  if (view === undefined) return noCase;
  const open = openPowerQuestion(world, view);
  if (open === null) return refuse("power_question_over", "This question is not open any more. Please look again.");
  if (command.questionId !== null && command.questionId !== powerQuestionId(world, open.asked)) return questionChanged;
  world.append([closeQuestion(world, view, command.answer)]);
  return { ...done, caseId: view.caseId };
}

/**
 * The first thing to say about a case that the gate has not closed yet: an open
 * hazard, then what is wrong at this very moment (the gate's own readings may
 * be a few seconds old), then what has to be done, then what the gate waits for.
 */
async function whyNotClosed(world: World, view: CaseView): Promise<Reason | null> {
  const { report: gate, refusal, actions } = await lookAtGate(world, view);
  if (refusal !== null) {
    return { code: "hazard_open", conditionId: null, slot: null, measured: null, unit: null, message: factsOnly(refusal) };
  }
  const [failure] = await failuresNow(world, view);
  if (failure !== undefined) return failureReason(failure);
  const [needed] = await actionsForPartner(world, actions);
  if (needed !== undefined) return actionReason(needed);
  const waiting = gate?.failures[0];
  return waiting === undefined ? null : failureReason(waiting);
}

/**
 * A claim, never proof. While a fresh reading still shows the fault it is
 * refused at once and changes nothing: a tap is not an attempt at a fix, so it
 * must not lower the belief in any cause. Otherwise it starts the gate.
 */
async function sayFixed(world: World, caseId: string | null): Promise<Outcome> {
  const beingFixed = ["PARTNER_FIX", "TECHNICIAN", "WAITING_POWER"];
  const view = pickCase(world, caseId, (each) => beingFixed.includes(each.state) || each.state === "VERIFYING");
  if (view === undefined) return noCase;
  // The tap says that somebody is there. It does not say whether the power is back.
  const open = openPowerQuestion(world, view);
  if (open !== null) {
    return topic(open) === "power"
      ? refuse("power_question_open", "First tell us: is the power back?")
      : refuse("neighbour_question_open", "First tell us: do the shops or houses next to you have power?");
  }
  const paused = stationPaused(world);
  const ownHazard = view.hazardStatus === "active" || view.hazardStatus === "asking";
  if (paused && !ownHazard && view.state !== "VERIFYING") {
    return refuse("hazard_open", "There is an open hazard at this station. That comes first.");
  }
  const [failure] = paused ? [] : await failuresNow(world, view);
  if (failure !== undefined && view.state !== "CLOSED") {
    const reason = failureReason(failure);
    return refuse("still_broken", reason.message, reason);
  }
  if (view.state === "VERIFYING") {
    const reason = await whyNotClosed(world, view);
    return refuse("still_checking", reason?.message || "The readings are still being checked.", reason);
  }
  if (view.state === "DIAGNOSING" && view.hazardStatus !== "asking") {
    // The readings look good, so let the gate decide.
    const causeId = (await ranking(world, view))[0]?.causeId ?? null;
    const acted = run(world, view, { type: "act", causeId, route: "PARTNER_FIX" });
    if (!acted.ok) return fromTransition(acted);
  }
  return startVerification(world, view.caseId);
}

async function startVerification(world: World, caseId: string): Promise<Outcome> {
  const view = world.findCase(caseId);
  if (view === undefined) return noCase;
  const result = run(world, view, { type: "partner_says_fixed", slot: view.affectedSlots[0] ?? null, note: null });
  if (!result.ok) return fromTransition(result);
  const verifying = world.findCase(caseId) ?? view;
  return { ok: true, notice: await whyNotClosed(world, verifying), caseId };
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

function refuseTouch(code: string, slot: SlotNumber, reading: StationReading, message: string): Outcome {
  const { batteryTemp, chargerTemp } = reading.slots[slot];
  const known = [batteryTemp, chargerTemp].filter((temp) => temp !== null);
  const measured = known.length === 0 ? null : Math.max(...known);
  return refuse(code, message, { code, conditionId: null, slot, measured, unit: "°C", message });
}

async function placeBattery(world: World, command: Extract<EngineCommand, { type: "place_battery" }>): Promise<Outcome> {
  const { slot, fromSlot } = command;
  if (fromSlot === slot) return refuse("same_slot", "Choose two different slots.");
  const reading = await world.reading();
  if (!technicianIsHere(world)) {
    const touched = (fromSlot === null ? [slot] : [slot, fromSlot]).map((each) => ({ each, touch: slotTouch(reading, each) }));
    const hot = touched.find(({ touch }) => touch === "too_hot");
    if (hot !== undefined) return refuseTouch("too_hot", hot.each, reading, `Slot ${hot.each} is too hot to touch. Keep away and wait.`);
    if (stationPaused(world)) return refuse("hazard_open", "Do not touch anything while there may be a hazard.");
    const unknown = touched.find(({ touch }) => touch === "unknown");
    if (unknown !== undefined) {
      const message = `The temperature of slot ${unknown.each} is not known. Please wait, and do not touch it.`;
      return refuseTouch("temperature_unknown", unknown.each, reading, message);
    }
  }

  const now = physicalView(world.coreEvents, HOME_STATION_ID, world.now).slots;
  const base = { simTime: world.now, sessionId: world.sessionId, actor: "partner", stationId: HOME_STATION_ID } as const;
  const moved = fromSlot === null ? null : now[fromSlot].batteryId;
  if (fromSlot !== null && moved === null) return refuse("no_battery", `Slot ${fromSlot} is empty.`);

  // In a battery fault, `advance` retires the suspect once it is in no slot. If
  // nobody knows which battery that is, it is the one that comes out now.
  const out = now[slot].batteryId;
  let retires = false;
  for (const view of world.openCases) {
    for (const each of view.closing.awaitingRetirement) {
      retires ||= each === null || (each === slot && (await suspectBattery(world, view, slot)) === null);
    }
  }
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

async function signOff(world: World, command: Extract<EngineCommand, { type: "sign_off" }>): Promise<Outcome> {
  const view = pickCase(world, command.caseId, (each) => activeJob(world, each)?.status === "on_site");
  if (view === undefined) return noCase;
  const job = activeJob(world, view);
  if (job?.status !== "on_site") return refuse("not_here", "A technician must be at the station to sign off.");
  if (view.state === "VERIFYING") return refuse("already_checking", "The readings are being checked already. No sign-off is needed.");
  // The same technician stays until it is safe, instead of a second one coming for the same slot.
  const hot = await stillHot(world, view.plan.slots);
  if (hot !== null) {
    const { slot, measured, silent } = hot;
    const code = silent ? "hot_and_silent" : "not_cooling";
    const message = silent
      ? `Slot ${slot} was at ${measured} °C when its readings stopped. Wait until they are back.`
      : `Slot ${slot} is still ${measured} °C and not cooling.`;
    return refuse(code, message, { code, conditionId: null, slot, measured, unit: "°C", message });
  }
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
  return outcome.ok ? outcome : { ...outcome, message: factsOnly(outcome.message) };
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
    case "answer_power_question":
      return answerPower(world, command);
    case "say_fixed":
      return sayFixed(world, command.caseId);
    case "request_technician": {
      const view = pickCase(world, command.caseId, () => true);
      if (view === undefined) return noCase;
      const job = activeJob(world, view);
      if (job === undefined || view.state === "CLOSED") return fromTransition(run(world, view, { type: "request_technician" }));
      // Asking again must not send a second one, or end a check for nothing.
      const message = job.status === "on_site" ? "The technician is already here." : "A technician is already on the way.";
      return { ...done, notice: { code: "technician_already_sent", conditionId: null, slot: null, measured: null, unit: null, message } };
    }
    case "technician_arrive":
      return technicianArrives(world, command.caseId);
    case "sign_off":
      return signOff(world, command);
    case "place_battery":
      return placeBattery(world, command);
  }
}
