/**
 * Applies whatever is due. Nothing runs between requests, so each request first
 * brings the session up to date. Every rule looks at the log to see if its work
 * is done already, so running this again changes nothing.
 */
import { reportFailure, transition, type CaseView, type Command, type TransitionResult } from "../../core/case";
import { choose } from "../../core/dispatch/choose";
import { physicalView } from "../../core/sim";
import { GATE_HOLD_SIM_MS, SLOT_COUNT, THRESHOLDS, type CaseReportedEvent, type SimTime, type SlotNumber } from "../../core/types";
import { closeCase, evaluateGate, type GateAction, type GateFailure, type GateReport } from "../../core/verify";
import { nextStep, ranking, stationPaused, suspectBattery } from "./diagnosis";
import { activeJob, jobs, technicians } from "./jobs";
import { traffic, trafficEvents } from "./rerouting";
import { HOME_STATION_ID, STATIONS } from "./scenario";
import { notice } from "./sensors";
import type { World } from "./world";

type WithoutNow<T> = T extends unknown ? Omit<T, "now"> : never;
export type CommandBody = WithoutNow<Command>;

/** The gate judges the latest 3 minutes. Older readings cannot change its answer. */
const GATE_HISTORY_MS = GATE_HOLD_SIM_MS + 20_000;
/** From before the check began, so that a refusal can be explained at once. */
const GATE_LEAD_MS = 30_000;
/**
 * Our assumption: a slot that a technician has just signed off may take this
 * long to cool. If it is still over the limit after that, it is a new hazard.
 */
export const COOLING_AFTER_SIGN_OFF_MS = 180_000;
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

/** Runs the gate for a verifying case without adding anything to the log. */
export function lookAtGate(world: World, view: CaseView): Promise<GateLook> {
  return world.once(`gate ${view.caseId}`, async () => {
    const from = Math.max((view.verifyingSince ?? world.now) - GATE_LEAD_MS, world.now - GATE_HISTORY_MS);
    const history = await world.history(from);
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

/** A hot slot is a hazard whatever anyone has said. */
const hazardReadings: Rule = async (world) => {
  const { hazards } = notice(await world.reading());
  for (const { slot, triggers } of hazards) {
    const covering = world.openCases.find((view) => view.plan.slots.includes(slot));
    if (covering?.hazardStatus === "active") continue;
    // The log, not the status, says when a technician last made a slot safe: the status is lost on reopening.
    const signedOff = world.events.findLast(
      (event) =>
        event.type === "technician_sign_off" &&
        (world.findCase(event.caseId)?.plan.slots.includes(slot) ?? false),
    );
    if (signedOff !== undefined && world.now - signedOff.simTime < COOLING_AFTER_SIGN_OFF_MS) continue;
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
      case "WAITING_POWER":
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
