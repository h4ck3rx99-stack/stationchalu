/**
 * Applies whatever is due. Nothing runs between requests, so each request first
 * brings the session up to date. Every rule looks at the log to see if its work
 * is done already, so running this again changes nothing.
 */
import { reportFailure, transition, type CaseView, type Command, type TransitionResult } from "../../core/case";
import { choose } from "../../core/dispatch/choose";
import { physicalView } from "../../core/sim";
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
import { NOTHING_TRIED, nextStep, ranking, stateChanges, stationPaused, suspectBattery } from "./diagnosis";
import { activeJob, jobs, technicians } from "./jobs";
import { traffic, trafficEvents } from "./rerouting";
import { HOME_STATION_ID, STATIONS } from "./scenario";
import { notice } from "./sensors";
import type { World } from "./world";

type WithoutNow<T> = T extends unknown ? Omit<T, "now"> : never;
export type CommandBody = WithoutNow<Command>;

/** Up to this long, the gate gets every reading since the check began. */
const GATE_HISTORY_MS = 60 * 60_000;
/** From before the check began, so that a refusal can be explained at once. */
const GATE_LEAD_MS = 30_000;
/** Our assumption: a battery that was put in as the fix shows within this time whether it helped. */
const FIX_SHOWS_AFTER_MS = 60_000;
/** Far more than any real chain of events. Reaching it means a rule repeats itself. */
const MAX_STEPS = 60;

/** Runs a state machine command and adds its events. */
export function run(world: World, view: CaseView, body: CommandBody): TransitionResult {
  const result = transition(view, { ...body, now: world.now } as Command);
  if (!result.ok) return result;
  world.append(
    result.events.map((event) =>
      // A person answers in real time, so a fast clock must not shorten their 30 seconds.
      event.type === "hazard_question_asked"
        ? { ...event, deadlineSimTime: world.now + THRESHOLDS.hazardQuestionTimeoutMs * world.clock.speed }
        : event,
    ),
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

/**
 * What a reading taken right now shows to be wrong with this case's slots, most
 * telling first. For explaining only: it is never evidence for closing.
 */
export async function failuresNow(world: World, view: CaseView): Promise<readonly GateFailure[]> {
  const report = evaluateGate({
    history: [await world.reading()],
    slots: view.plan.slots,
    verifyingSince: world.now,
    now: world.now,
  });
  // A full or empty slot draws no current, and that is not a fault.
  const cannotCharge = new Set(report.actions.filter((each) => each.action !== "make_safe").map((each) => each.slot));
  const natural = ["charging_current_above_threshold", "soc_rising"];
  return report.failures.filter(
    (each) => each.status === "fail" && !(cannotCharge.has(each.slot) && natural.includes(each.conditionId)),
  );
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

/** When the partner replaced the battery in a battery fault, or null if that is not done, or not the fix. */
function batteryFixTriedAt(view: CaseView): SimTime | null {
  if (!view.plan.retireBadBattery || view.closing.awaitingRetirement.length > 0) return null;
  const began = stateChanges(view).findLast((change) => change.to === "PARTNER_FIX")?.simTime ?? view.lastEventAt;
  return Math.max(began, ...view.plan.slots.map((slot) => view.slotChangedAt[slot] ?? -Infinity));
}

/**
 * The partner wants a technician instead of trying a fix or waiting for power.
 * The state machine leads there only through a verification, so it is passed
 * without running the gate. The reason names no cause: nothing was tried.
 */
function leaveForTechnician(world: World, view: CaseView): boolean {
  const base = {
    type: "case_state_changed", simTime: world.now, sessionId: world.sessionId, actor: "system", caseId: view.caseId,
  } as const;
  world.append([
    { ...base, from: view.state, to: "VERIFYING", reason: "The partner asked for a technician." },
    { ...base, from: "VERIFYING", to: "DIAGNOSING", reason: `${NOTHING_TRIED} no fix was tried.` },
  ]);
  return true;
}

/** Moves each case one step, if there is a step that needs nobody's input. */
const caseSteps: Rule = async (world) => {
  const paused = stationPaused(world);
  for (const view of world.openCases) {
    if (view.hazardStatus === "asking") continue;
    switch (view.state) {
      case "REPORTED":
      case "REOPENED":
        if (run(world, view, { type: "start_diagnosis" }).ok) return true;
        break;
      case "DIAGNOSING": {
        if (paused) break;
        const step = await nextStep(world, view);
        if (step.type === "wait") break;
        if (step.type === "ask" && step.again) {
          // The state machine refuses the same check twice in a round. This one
          // repeat is what diagnosis asks for, and it still counts to the limits.
          world.append([
            { type: "check_requested", simTime: world.now, sessionId: world.sessionId, actor: "system",
              caseId: view.caseId, checkId: step.checkId, round: view.round },
          ]);
          return true;
        }
        const body: CommandBody =
          step.type === "ask" ? { type: "request_check", checkId: step.checkId } : { ...step };
        if (run(world, view, body).ok) return true;
        break;
      }
      case "PARTNER_FIX": {
        if (paused) break;
        if (view.technicianRequested) return leaveForTechnician(world, view);
        // The new battery is in, but nobody has said so. The gate finds out if it helped.
        const triedAt = batteryFixTriedAt(view);
        const due = triedAt !== null && world.now - triedAt >= FIX_SHOWS_AFTER_MS;
        if (due && run(world, view, { type: "partner_says_fixed", slot: null, note: "The battery was replaced." }).ok) return true;
        break;
      }
      case "WAITING_POWER":
        if (!paused && view.technicianRequested) return leaveForTechnician(world, view);
        if ((await world.reading()).supplyPresent === true && run(world, view, { type: "power_returned" }).ok) return true;
        break;
      case "VERIFYING": {
        const { result } = await lookAtGate(world, view);
        if (result?.ok && result.events.length > 0) {
          world.append(result.events);
          return true;
        }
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
    ...traffic(world).reservations.filter((each) => each.status === "held").map((each) => each.expiresAtSimTime),
  ];
  return Math.min(Infinity, ...times);
}
