/**
 * Applies whatever is due. Nothing runs between requests, so each request first
 * brings the session up to date. Every rule looks at the log to see if its work
 * is done already, so running this again changes nothing.
 */
import { causeReason } from "../../core/case/rules";
import { causeFromReason, reportFailure, transition, type CaseView, type Command, type TransitionResult } from "../../core/case";
import { choose } from "../../core/dispatch/choose";
import { physicalView, simTimeAt } from "../../core/sim";
import { hazardFromReading } from "../../core/safety";
import {
  SLOT_COUNT,
  SLOT_NUMBERS,
  THRESHOLDS,
  type CaseReportedEvent,
  type SimTime,
  type SlotNumber,
  type StationReading,
} from "../../core/types";
import { closeCase, evaluateGate, type GateAction, type GateFailure, type GateReport } from "../../core/verify";
import { isCoolingAfterSignOff, lastKnownIfSilent } from "./cooling";
import { asksForTechnician, clearPowerCut, fixCheck, ifAllowed, nextStep, ranking, stateChanges, stationPaused, suspectBattery } from "./diagnosis";
import { activeJob, jobs, technicians } from "./jobs";
import { checkStep, openPowerQuestion, powerStep, replyDeadline } from "./power";
import { traffic, trafficEvents } from "./rerouting";
import { HOME_STATION_ID, STATIONS } from "./scenario";
import { notice, readAsEmpty } from "./sensors";
import type { World } from "./world";

type WithoutNow<T> = T extends unknown ? Omit<T, "now"> : never;
export type CommandBody = WithoutNow<Command>;

/** Up to this long, the gate gets every reading since the check began. */
const GATE_HISTORY_MS = 60 * 60_000;
/** From before the check began, so that a refusal can be explained at once. */
const GATE_LEAD_MS = 30_000;
/** Our assumption: a battery that was put in as the fix shows within this time whether it helped. */
const FIX_SHOWS_AFTER_MS = 60_000;
/** Our assumption: a slot that looks normal for this long is worth checking. The gate still decides. */
const NORMAL_FOR_MS = 30_000;
/** After this long without readings, a check that needs someone gets a technician. */
const SILENT_FOR_MS = 10 * 60_000;
/** Far more than any real chain of events. Reaching it means a rule repeats itself. */
const MAX_STEPS = 60;

const NO_ANSWER_TO_CHECK = "no readings, and no answer to 2 messages about the check.";

/** For the log: nobody new is called, the one who is here goes on, so that a sign-off is possible. */
const TAKES_OVER = "the technician is already here and takes over.";

/** Runs a state machine command and adds its events. `why` replaces the general reason for a move. */
export function run(world: World, view: CaseView, body: CommandBody, why?: string): TransitionResult {
  const result = transition(view, { ...body, now: world.now } as Command);
  if (!result.ok) return result;
  world.append(
    result.events.map((event) => {
      // A person answers in real time, so a fast clock must not shorten their 30 seconds.
      if (event.type === "hazard_question_asked") {
        return { ...event, deadlineSimTime: world.now + THRESHOLDS.hazardQuestionTimeoutMs * world.clock.speed };
      }
      // The cause stays at the start, where core/case looks for it.
      return event.type === "case_state_changed" && why !== undefined
        ? { ...event, reason: causeReason(causeFromReason(event.reason), why) }
        : event;
    }),
  );
  return result;
}

/** Records a problem on the case it belongs to: open, reopened or new. Returns that case's id. */
export function report(
  world: World,
  slots: readonly SlotNumber[],
  source: CaseReportedEvent["source"],
  reportText: string | null,
): string {
  const route = reportFailure(world.coreEvents, {
    sessionId: world.sessionId,
    stationId: HOME_STATION_ID,
    slots,
    reportText,
    source,
    now: world.now,
    newCaseId: `case-${world.cases.length + 1}`,
  });
  world.append(route.events);
  return route.caseId;
}

export interface GateLook {
  readonly report: GateReport | null;
  /** Why the gate would not even run, such as an open hazard. */
  readonly refusal: string | null;
  readonly actions: readonly GateAction[];
  readonly result: TransitionResult | null;
}

/**
 * The readings for the gate, unfiltered, back to when the check began. A check
 * can wait for a person for hours. After an hour, older readings are added only
 * until each tested slot has said something about its battery: the gate takes
 * what is still to be done from the newest reading that does, so anything older
 * cannot change its answer.
 */
export async function gateHistory(world: World, view: CaseView): Promise<readonly StationReading[]> {
  const start = Math.max(0, (view.verifyingSince ?? world.now) - GATE_LEAD_MS);
  let from = Math.max(start, world.now - GATE_HISTORY_MS);
  let history = await world.history(from);
  const silent = (slot: SlotNumber): boolean =>
    history.every(({ slots }) => slots[slot].status === null && slots[slot].soc === null);
  while (from > start && view.plan.slots.some(silent)) {
    from = Math.max(start, from - GATE_HISTORY_MS);
    history = await world.history(from);
  }
  return history;
}

/** Runs the gate for a verifying case without adding anything to the log. */
export function lookAtGate(world: World, view: CaseView): Promise<GateLook> {
  return world.once(`gate ${view.caseId}`, async () => {
    const history = await gateHistory(world, view);
    const result = transition(view, { type: "run_gate", history, now: world.now });
    if (result.ok) return { report: result.gate, refusal: null, actions: result.gate?.actions ?? [], result };
    const closing = closeCase({ events: world.coreEvents, caseId: view.caseId, history, now: world.now });
    return { report: null, refusal: closing.problem ?? result.reason, actions: closing.actions, result: null };
  });
}

/** What is wrong or unknown in one reading, leaving out what only more readings can tell. */
function problemsIn(reading: StationReading, slots: readonly SlotNumber[]): readonly GateFailure[] {
  const report = evaluateGate({ history: [reading], slots, verifyingSince: reading.readAt, now: reading.readAt });
  // A full or empty slot draws no current, and that is not a fault.
  const cannotCharge = new Set(report.actions.filter((each) => each.action !== "make_safe").map((each) => each.slot));
  const natural = ["charging_current_above_threshold", "soc_rising"];
  return report.failures.filter(({ slot, conditionId, status, measured }) => {
    if (cannotCharge.has(slot) && natural.includes(conditionId)) return false;
    // An unknown with a value is only a condition that is good so far.
    if (status === "unknown" && measured !== null) return false;
    // There is no battery temperature in an empty slot.
    const missing = status === "unknown" && conditionId === "temperatures_normal" && slot !== null;
    return !(missing && readAsEmpty(reading.slots[slot]) && reading.slots[slot].chargerTemp !== null);
  });
}

/** Nothing wrong and nothing unknown on these slots. This may start the gate, but never closes anything. */
function looksNormal(reading: StationReading, slots: readonly SlotNumber[]): boolean {
  const fresh = reading.lastSeen !== null && reading.readAt - reading.lastSeen <= THRESHOLDS.staleAfterMs;
  return fresh && reading.supplyPresent === true && problemsIn(reading, slots).length === 0;
}

/**
 * What a reading taken right now shows to be wrong with this case's slots, most
 * telling first. For explaining only: it is never evidence for closing.
 */
export async function failuresNow(world: World, view: CaseView): Promise<readonly GateFailure[]> {
  return problemsIn(await world.reading(), view.plan.slots).filter((each) => each.status === "fail");
}

type Rule = (world: World) => boolean | Promise<boolean>;

/** A hot slot is a hazard whatever anyone has said, and so is one that was hot when it fell silent. */
const hazardReadings: Rule = async (world) => {
  const hazards = [...notice(await world.reading()).hazards];
  for (const slot of SLOT_NUMBERS) {
    const last = hazards.some((each) => each.slot === slot) ? null : await lastKnownIfSilent(world, slot);
    const { level, triggers } = last === null ? { level: "unknown", triggers: [] } : hazardFromReading(last);
    if (level === "hazard") hazards.push({ slot, triggers });
  }
  for (const { slot, triggers } of hazards) {
    const covering = world.openCases.find((view) => view.plan.slots.includes(slot));
    if (covering?.hazardStatus === "active") continue;
    if (await isCoolingAfterSignOff(world, slot)) continue;
    const caseId = covering?.caseId ?? report(world, [slot], "sensor", null);
    const view = world.findCase(caseId);
    if (view === undefined) continue;
    for (const trigger of triggers) {
      const latest = world.findCase(caseId) ?? view;
      run(world, latest, { type: "report_hazard", trigger, source: "reading", slot });
    }
    return true;
  }
  return false;
};

const hazardTimeouts: Rule = (world) => {
  const due = world.openCases.find(
    (view) => view.hazardStatus === "asking" && view.hazardDeadline !== null && world.now >= view.hazardDeadline,
  );
  return due !== undefined && run(world, due, { type: "hazard_timeout" }).ok;
};

/** Opens a case for a fault that no open case covers yet. */
const sensorFaults: Rule = async (world) => {
  const { station, slots } = notice(await world.reading());
  const covered = new Set(world.openCases.flatMap((view) => view.plan.slots));
  if (station) {
    if (world.openCases.some((view) => view.plan.slots.length === SLOT_COUNT)) return false;
    report(world, [], "sensor", null);
    return true;
  }
  const slot = slots.find((each) => !covered.has(each));
  if (slot === undefined) return false;
  report(world, [slot], "sensor", null);
  return true;
};

/** The partner may have asked while the case could not move yet, such as during a hazard question. */
const ASKED_FOR: CommandBody = { type: "send_technician", reason: "The partner asked for a technician." };

const NO_READINGS: CommandBody = {
  type: "send_technician",
  reason: "No readings for 10 minutes, and the partner cannot go on.",
};

const NOBODY_ANSWERS: CommandBody = {
  type: "send_technician",
  reason: "No readings, and no answer to 2 messages about the power.",
};

const stillDown = (silent: boolean): CommandBody => ({
  type: "resume_diagnosis",
  reason: `The partner says the power is back, but the station still ${silent ? "sends no readings" : "has no supply"}.`,
});

/** The partner asked during the check that is running now, but it could not end then. */
function askedDuringCheck(view: CaseView): boolean {
  const began = stateChanges(view).findLast((change) => change.to === "VERIFYING")?.seq ?? Infinity;
  return view.timeline.some(({ event, accepted }) => accepted && event.type === "technician_requested" && event.seq > began);
}

/** The station, or a slot that something is left to do about, has said nothing for 10 minutes. */
async function isSilent(world: World, view: CaseView, actions: readonly GateAction[]): Promise<boolean> {
  const { lastSeen, slots } = await world.reading();
  const heard = [lastSeen, ...actions.flatMap(({ slot }) => (slot === null ? [] : [slots[slot].lastSeen]))];
  return heard.some((time) => world.now - (time ?? stateChanges(view).at(-1)?.simTime ?? world.now) >= SILENT_FOR_MS);
}

/** When the partner replaced the battery in a battery fault, or null if that is not done, or not the fix. */
function batteryFixTriedAt(view: CaseView): SimTime | null {
  if (!view.plan.retireBadBattery || view.closing.awaitingRetirement.length > 0) return null;
  const began = stateChanges(view).findLast((change) => change.to === "PARTNER_FIX")?.simTime ?? view.lastEventAt;
  return Math.max(began, ...view.plan.slots.map((slot) => view.slotChangedAt[slot] ?? -Infinity));
}

/**
 * True once the readings of the last half minute show no fault on any slot to
 * verify, although there was one when the technician was called. One good
 * reading is not enough: a loose connector has those too.
 */
async function looksNormalAgain(world: World, view: CaseView): Promise<boolean> {
  const called = stateChanges(view).findLast((change) => change.to === "TECHNICIAN");
  // Readings from before the call say nothing about what was done since.
  if (called === undefined || world.now - called.simTime < NORMAL_FOR_MS) return false;
  const recent = [...(await world.history(world.now - NORMAL_FOR_MS)), await world.reading()];
  if (!recent.every((reading) => looksNormal(reading, view.plan.slots))) return false;
  return !looksNormal(await world.before(called.seq).reading(), view.plan.slots);
}

/** Silence during a wait for power: ask the partner, and never send a technician for the silence alone. */
async function followPower(world: World, view: CaseView, paused: boolean): Promise<boolean> {
  const step = await powerStep(world, view, paused);
  if (step.type === "wait") return false;
  if (step.type === "log") world.append([step.event]);
  else return run(world, view, step.type === "send" ? NOBODY_ANSWERS : stillDown(step.silent)).ok;
  return true;
}

/** Moves each case one step, if there is a step that needs nobody's input. */
const caseSteps: Rule = async (world) => {
  const paused = stationPaused(world);
  for (const view of world.openCases) {
    if (view.hazardStatus === "asking") {
      // The danger comes first, so an open question about the power goes away.
      if (openPowerQuestion(world, view) !== null && (await followPower(world, view, true))) return true;
      continue;
    }
    switch (view.state) {
      case "REPORTED":
      case "REOPENED":
        if (run(world, view, { type: "start_diagnosis" }).ok) return true;
        break;
      case "DIAGNOSING": {
        if (paused) break;
        if (activeJob(world, view)?.status === "on_site") {
          const causeId = (await ranking(world, view))[0]?.causeId ?? null;
          if (run(world, view, { type: "act", causeId, route: "TECHNICIAN" }, TAKES_OVER).ok) return true;
          break;
        }
        const step = await nextStep(world, view);
        if (step.type === "wait") {
          const waiting = await checkStep(world, view);
          if (waiting.type === "log") {
            world.append([waiting.event]);
            return true;
          }
          if (waiting.type !== "send") break;
          const causeId = (await ranking(world, view))[0]?.causeId ?? null;
          if (run(world, view, { type: "act", causeId, route: "TECHNICIAN" }, NO_ANSWER_TO_CHECK).ok) return true;
          break;
        }
        const body: CommandBody =
          step.type === "ask" ? { type: "request_check", checkId: step.checkId, repeat: step.again } : { ...step };
        if (run(world, view, body).ok) return true;
        break;
      }
      case "PARTNER_FIX": {
        if (paused) break;
        if (view.technicianRequested) return run(world, view, ASKED_FOR).ok;
        // The step cannot work without supply, and must not be blamed for that.
        if ((await clearPowerCut(world, view)) && run(world, view, { type: "power_lost" }).ok) return true;
        const triedAt = batteryFixTriedAt(view);
        if (triedAt === null) {
          const fix = fixCheck(view.actingCause);
          const unsafe = fix !== null && (await ifAllowed(world, view, fix)).blocked !== null;
          if (unsafe && run(world, view, { type: "send_technician", reason: "The step is not safe to do now." }).ok) return true;
          break;
        }
        // The new battery is in, but nobody has said so. The gate finds out if it helped.
        if (world.now - triedAt < FIX_SHOWS_AFTER_MS) break;
        const reason = "The battery was replaced. Checking the readings.";
        if (run(world, view, { type: "start_verification", reason }).ok) return true;
        break;
      }
      case "TECHNICIAN":
        if (paused || view.hadHazard || !(await looksNormalAgain(world, view))) break;
        if (run(world, view, { type: "start_verification", reason: "Readings look normal again." }).ok) return true;
        break;
      case "WAITING_POWER":
        if (!paused && asksForTechnician(view)) return run(world, view, ASKED_FOR).ok;
        if ((await world.reading()).supplyPresent === true && run(world, view, { type: "power_returned" }).ok) return true;
        if (await followPower(world, view, paused)) return true;
        break;
      case "VERIFYING": {
        // A request from before this check was for the visit that led to it.
        if (!paused && askedDuringCheck(view)) return run(world, view, ASKED_FOR).ok;
        if (!paused && (await clearPowerCut(world, view)) && run(world, view, { type: "power_lost" }).ok) return true;
        const { result, actions } = await lookAtGate(world, view);
        if (result?.ok && result.events.length > 0) {
          world.append(result.events);
          return true;
        }
        // The partner may not touch a slot whose temperature is not known. With
        // nothing left to do, the gate itself ends a silent check.
        const stranded = !paused && actions.length > 0 && (await isSilent(world, view, actions));
        if (stranded && run(world, view, NO_READINGS).ok) return true;
        break;
      }
    }
  }
  return false;
};

/**
 * In a battery fault, the battery that was in the slot is the bad one. Once it
 * is in no slot any more, it counts as out of service, so that the swap made
 * during a check does not have to be made again.
 */
const retireSuspects: Rule = async (world) => {
  const present = Object.values(physicalView(world.coreEvents, HOME_STATION_ID, world.now).slots).map((slot) => slot.batteryId);
  for (const view of world.openCases) {
    for (const slot of view.closing.awaitingRetirement) {
      const batteryId = slot === null ? null : await suspectBattery(world, view, slot);
      if (batteryId === null || present.includes(batteryId)) continue;
      world.append([
        { type: "battery_taken_out_of_service", simTime: world.now, sessionId: world.sessionId, actor: "system",
          stationId: HOME_STATION_ID, slot, batteryId, reason: "It was swapped out during a battery fault." },
      ]);
      return true;
    }
  }
  return false;
};

const sendTechnician: Rule = async (world) => {
  const home = STATIONS[0];
  // Hazards first: they get the nearest person who can help.
  const needing = world.openCases
    .filter((view) => (view.state === "HAZARD" || view.state === "TECHNICIAN") && view.hazardStatus !== "asking")
    .filter((view) => activeJob(world, view) === undefined)
    .sort((a, b) => Number(b.state === "HAZARD") - Number(a.state === "HAZARD"));
  for (const view of needing) {
    const chosen = choose({
      technicians: technicians(world),
      causes: await ranking(world, view),
      station: home,
      hazard: view.state === "HAZARD",
    });
    if (chosen.status !== "chosen") return false;
    const jobCardId = `job-${jobs(world).length + 1}`;
    if (run(world, view, { type: "assign_technician", technicianId: chosen.technician.id, jobCardId }).ok) return true;
  }
  return false;
};

const moveDrivers: Rule = (world) => {
  const events = trafficEvents(world);
  world.append(events);
  return events.length > 0;
};

/** In order of urgency. After any change the list starts again from the top. */
const RULES: readonly Rule[] = [
  hazardReadings,
  hazardTimeouts,
  sensorFaults,
  sendTechnician,
  moveDrivers,
  retireSuspects,
  caseSteps,
];

export async function advance(world: World): Promise<void> {
  for (let step = 0; step < MAX_STEPS; step += 1) {
    let changed = false;
    for (const rule of RULES) {
      changed = await rule(world);
      if (changed) break;
    }
    if (!changed) return;
  }
  throw new Error("The engine did not settle");
}

/** The next moment at which something falls due that is not a reading. */
export function nextDeadline(world: World): SimTime {
  const times = [
    ...world.openCases.flatMap((view) => (view.hazardStatus === "asking" ? (view.hazardDeadline ?? []) : [])),
    ...world.openCases.flatMap((view) => {
      const deadline = replyDeadline(world, view);
      return deadline === null ? [] : Math.ceil(simTimeAt(world.clock, deadline));
    }),
    ...traffic(world).reservations.filter((each) => each.status === "held").map((each) => each.expiresAtSimTime),
  ];
  return Math.min(Infinity, ...times);
}
