/** Everything the screens show, in one object. It depends only on the log and on `world.now`. */
import type { CaseView } from "../../core/case";
import { buildJobCard } from "../../core/dispatch/buildJobCard";
import {
  EMERGENCY_NUMBER,
  HAZARD_ANSWERS,
  HAZARD_ITEMS,
  HAZARD_MESSAGE,
  HAZARD_QUESTION,
} from "../../core/safety";
import { physicalView, type PhysicalView } from "../../core/sim";
import {
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  MAX_CLOCK_SPEED,
  type CaseState,
  type CauseId,
  type CheckDefinition,
  type CheckRecord,
  type Driver,
  type EvidenceItem,
  type GateConditionId,
  type GateConditionResult,
  type HazardStatus,
  type JobCard,
  type RankedCause,
  type RerouteResult,
  type Reservation,
  type SlotNumber,
  type Station,
  type StationReading,
  type Technician,
} from "../../core/types";
import type { GateFailure, GateOutcome, GateAction } from "../../core/verify";
import { roadDistanceKm } from "../../core/geo";
import { SWAP_MINUTES } from "../../core/reroute/assign";
import { lookAtGate } from "./advance";
import { fixCheck, ifAllowed, pendingCheck, ranking, stateChanges, stationPaused } from "./diagnosis";
import type { LogEvent } from "./events";
import { faultsInPlace, type FaultInPlace } from "./facts";
import { actionsForPartner, factsOnly, technicianIsHere, type ShownAction } from "./handling";
import { activeJob, jobs, technicians } from "./jobs";
import { stations, traffic } from "./rerouting";
import { HOME_STATION_ID } from "./scenario";
import type { World } from "./world";

/** How many causes are shown with their evidence. */
const EXPLAINED_CAUSES = 3;
const EVIDENCE_PER_CAUSE = 6;
/** Older closed cases stay in the log, but are left out here. */
const MAX_CASES = 10;

export interface CauseState {
  readonly causeId: CauseId;
  readonly probability: number;
  /** For the top 3 only; empty for the rest. */
  readonly evidence: readonly Pick<EvidenceItem, "effect" | "summary" | "likelihoodRatio">[];
  readonly unknowns: readonly string[];
}

export interface ChecklistState {
  readonly outcome: GateOutcome | "refused";
  /** The six conditions, or null when the gate would not run. */
  readonly conditions: Readonly<Record<GateConditionId, GateConditionResult>> | null;
  readonly heldSimMs: number;
  readonly requiredSimMs: number;
  /** Most telling first. */
  readonly failures: readonly GateFailure[];
  /**
   * What the partner can do to get the case closed. Already checked for safety:
   * a request to handle a battery becomes `wait` when that is not safe.
   */
  readonly actions: readonly ShownAction[];
  /** Everything there is to do, for the technician's screen only. Empty unless one is at the station. */
  readonly technicianActions: readonly GateAction[];
  /** Why the gate would not run, such as an open hazard. */
  readonly refusal: string | null;
}

export interface TimelineState {
  readonly seq: number;
  readonly simTime: number;
  readonly type: string;
  readonly actor: string;
  readonly text: string;
}

export interface CaseStateView {
  readonly id: string;
  readonly state: CaseState;
  readonly openedAt: number;
  readonly closedAt: number | null;
  readonly round: number;
  readonly checksThisRound: number;
  readonly checksThisCase: number;
  readonly maxChecksPerRound: number;
  readonly maxChecksPerCase: number;
  readonly affectedSlots: readonly SlotNumber[];
  readonly slotsToVerify: readonly SlotNumber[];
  readonly actingCause: CauseId | null;
  readonly failedFixes: readonly CauseId[];
  readonly hazard: {
    readonly status: HazardStatus;
    /** Server time at which no answer counts as a hazard. */
    readonly deadlineServerTime: number | null;
  };
  /** True while a hazard somewhere at the station stops all checks. */
  readonly paused: boolean;
  /** Most likely first. */
  readonly ranking: readonly CauseState[];
  /** The one thing the partner is asked now, or null. */
  readonly currentCheck: CheckDefinition | null;
  /** The approved step to take as the fix, in PARTNER_FIX only. Answer it like a check. */
  readonly partnerFix: CheckDefinition | null;
  readonly checksDone: readonly CheckRecord[];
  /** Live while verifying, and as it was at closing. */
  readonly checklist: ChecklistState | null;
  /** Why the last verification failed, or null. */
  readonly lastFailure: string | null;
  readonly jobCardId: string | null;
  /** True while a technician is needed and none is free. Operations must act. */
  readonly noTechnicianFree: boolean;
  readonly timeline: readonly TimelineState[];
}

export interface DriverState {
  readonly driver: Driver;
  /** `on_the_way`: still coming to this station. */
  readonly status: "on_the_way" | "rerouted" | "unserved" | "expired";
  readonly plan: RerouteResult | null;
  readonly reservation: Reservation | null;
}

export interface AppState {
  /** Always true: no real station is connected. */
  readonly simulated: true;
  /** True when no LLM is set up. Everything still works, with stored texts. */
  readonly basicMode: boolean;
  readonly clock: {
    /** Simulated time of this state. */
    readonly simTime: number;
    readonly speed: number;
    readonly maxSpeed: number;
    readonly speedLocked: boolean;
    /** simTime = anchorSimTime + (server time - anchorServerTime) x speed. */
    readonly anchorServerTime: number;
    readonly anchorSimTime: number;
  };
  readonly station: Station;
  readonly readings: StationReading;
  /** What a person standing there would see. For the station screen only. */
  readonly physical: PhysicalView;
  /** For the "Break something" panel only: the simulator's own truth. */
  readonly simulator: { readonly faults: readonly FaultInPlace[] };
  /** Newest first. */
  readonly cases: readonly CaseStateView[];
  readonly hazardTexts: {
    readonly emergencyNumber: string;
    readonly message: typeof HAZARD_MESSAGE;
    readonly question: typeof HAZARD_QUESTION;
    readonly items: typeof HAZARD_ITEMS;
    readonly answers: typeof HAZARD_ANSWERS;
  };
  readonly jobCards: readonly JobCard[];
  readonly technicians: readonly Technician[];
  readonly drivers: readonly DriverState[];
  readonly stations: readonly Station[];
  readonly events: { readonly used: number; readonly max: number };
}

export interface StateOptions {
  readonly basicMode: boolean;
  readonly maxEvents: number;
}

function explain(causes: readonly RankedCause[]): CauseState[] {
  return causes.map(({ causeId, probability, evidence, unknowns }, index) => {
    const shown = index < EXPLAINED_CAUSES;
    return {
      causeId,
      probability,
      evidence: shown
        ? evidence.slice(0, EVIDENCE_PER_CAUSE).map(({ effect, summary, likelihoodRatio }) => ({ effect, summary, likelihoodRatio }))
        : [],
      unknowns: shown ? unknowns : [],
    };
  });
}

/** Plain words for the timeline. Screens may use `type` for their own wording. */
function describe(event: LogEvent): string {
  if ("evidence" in event) return "Closed by the verification gate.";
  switch (event.type) {
    case "case_reported": {
      const where = event.affectedSlots.length === 0 ? "the station" : `slot ${event.affectedSlots.join(", ")}`;
      return event.source === "sensor" ? `The sensors show a problem at ${where}.` : `A problem was reported at ${where}.`;
    }
    case "check_requested":
      return `Asked for a check: ${event.checkId}.`;
    case "check_answered":
      return `Answer to ${event.checkId}: ${event.answer}.`;
    case "partner_says_fixed":
      return "The partner said it is fixed.";
    case "technician_requested":
      return "The partner asked for a technician.";
    case "technician_assigned":
      return `Technician ${event.technicianId} is on the way.`;
    case "technician_arrived":
      return "The technician arrived.";
    case "technician_sign_off":
      return "The technician signed off.";
    case "hazard_question_asked":
      return "Asked whether there is any danger.";
    case "hazard_status_changed":
      return event.status === "active" ? `Hazard${event.trigger === null ? "" : `: ${event.trigger}`}.` : "No hazard, says the partner.";
    case "gate_result":
      return event.result.passed ? "All six conditions held for 3 minutes." : "The verification failed.";
    case "case_state_changed":
      return event.reason ?? `${event.from} to ${event.to}.`;
    default:
      return event.type;
  }
}

function timeline(world: World, view: CaseView): TimelineState[] {
  return world.events.flatMap((event) =>
    "caseId" in event && event.caseId === view.caseId
      ? [{ seq: event.seq, simTime: event.simTime, type: event.type, actor: event.actor, text: factsOnly(describe(event)) }]
      : [],
  );
}

function withFactsOnly(
  conditions: Readonly<Record<GateConditionId, GateConditionResult>>,
): Record<GateConditionId, GateConditionResult> {
  return Object.fromEntries(
    Object.entries(conditions).map(([id, condition]) => [
      id, { ...condition, detail: condition.detail === null ? null : factsOnly(condition.detail) },
    ]),
  ) as Record<GateConditionId, GateConditionResult>;
}

async function checklist(world: World, view: CaseView): Promise<ChecklistState | null> {
  if (view.state === "VERIFYING") {
    const { report, refusal, actions } = await lookAtGate(world, view);
    return {
      outcome: report?.outcome ?? "refused",
      conditions: report === null ? null : withFactsOnly(report.conditions),
      heldSimMs: report?.heldSimMs ?? 0,
      requiredSimMs: report?.requiredSimMs ?? 0,
      failures: (report?.failures ?? []).map((failure) => ({ ...failure, message: factsOnly(failure.message) })),
      actions: await actionsForPartner(world, actions),
      technicianActions: technicianIsHere(world) ? actions : [],
      refusal,
    };
  }
  if (view.state !== "CLOSED") return null;
  const closing = world.closings.findLast((each) => each.caseId === view.caseId);
  if (closing === undefined) return null;
  const { gate, continuousHoldSimMs, requiredHoldSimMs } = closing.evidence;
  return {
    outcome: "passed", conditions: withFactsOnly(gate.conditions), heldSimMs: continuousHoldSimMs,
    requiredSimMs: requiredHoldSimMs, failures: [], actions: [], technicianActions: [], refusal: null,
  };
}

function checksDone(view: CaseView): CheckRecord[] {
  return view.timeline.flatMap(({ event, accepted }) =>
    accepted && event.type === "check_answered"
      ? [{ checkId: event.checkId, slot: event.slot, answer: event.answer, detail: event.detail, answeredAtSimTime: event.simTime }]
      : [],
  );
}

async function caseState(world: World, view: CaseView): Promise<CaseStateView> {
  const paused = stationPaused(world);
  const pending = pendingCheck(view);
  const fix = view.state === "PARTNER_FIX" ? fixCheck(view.actingCause) : null;
  const { clock } = world;
  const failed = stateChanges(view).findLast((change) => change.from === "VERIFYING" && change.to === "DIAGNOSING");
  const needsTechnician = (view.state === "TECHNICIAN" || view.state === "HAZARD") && activeJob(world, view) === undefined;
  return {
    id: view.caseId,
    state: view.state,
    openedAt: view.timeline[0].event.simTime,
    closedAt: view.closedAt,
    round: view.round,
    checksThisRound: view.checksThisRound,
    checksThisCase: view.checksThisCase,
    maxChecksPerRound: MAX_CHECKS_PER_ROUND,
    maxChecksPerCase: MAX_CHECKS_PER_CASE,
    affectedSlots: view.affectedSlots,
    slotsToVerify: view.plan.slots,
    actingCause: view.actingCause,
    failedFixes: view.failedFixes,
    hazard: {
      status: view.hazardStatus,
      deadlineServerTime:
        view.hazardDeadline === null
          ? null
          : clock.anchorServerTime + Math.ceil((view.hazardDeadline - clock.anchorSimTime) / clock.speed),
    },
    paused,
    ranking: explain(await ranking(world, view)),
    currentCheck: pending === null || paused ? null : (await ifAllowed(world, view, pending)).check,
    partnerFix: fix === null || paused ? null : (await ifAllowed(world, view, fix)).check,
    checksDone: checksDone(view),
    checklist: await checklist(world, view),
    lastFailure: failed?.reason ? factsOnly(failed.reason) : null,
    jobCardId: jobs(world).findLast((job) => job.caseId === view.caseId)?.jobCardId ?? null,
    noTechnicianFree: needsTechnician,
    timeline: timeline(world, view),
  };
}

/** Evidence for the leading causes only: the rest would triple the size of every poll. */
function shorten(causes: readonly RankedCause[]): RankedCause[] {
  return causes.map((cause, index) =>
    index < EXPLAINED_CAUSES
      ? { ...cause, evidence: cause.evidence.slice(0, EVIDENCE_PER_CAUSE) }
      : { ...cause, evidence: [], unknowns: [] },
  );
}

/** A job card shows what was known when the technician was sent. Only its status moves on. */
async function jobCards(world: World): Promise<JobCard[]> {
  return Promise.all(
    jobs(world).map(async (job) => {
      const known = world.memory.jobCards.get(job.jobCardId);
      if (known !== undefined) return { ...known, status: job.status };
      const then = world.before(job.assignedSeq);
      const view = then.findCase(job.caseId);
      const card = buildJobCard({
        id: job.jobCardId,
        caseId: job.caseId,
        stationId: HOME_STATION_ID,
        technicianId: job.technicianId,
        now: job.assignedAt,
        affectedSlots: view?.affectedSlots ?? [],
        causes: view === undefined ? [] : shorten(await ranking(then, view)),
        checks: view === undefined ? [] : checksDone(view),
        readings: await then.reading(),
        hazardActive: view?.hazardStatus === "active",
      });
      if (world.isSaved(job.assignedSeq)) world.memory.jobCards.set(job.jobCardId, card);
      return { ...card, status: job.status };
    }),
  );
}

function drivers(world: World): DriverState[] {
  const { drivers: all, reservations, unserved } = traffic(world);
  const places = new Map(stations(world).map((station) => [station.id, station]));
  return all.map((driver): DriverState => {
    const reservation = reservations.findLast((each) => each.driverId === driver.id) ?? null;
    const missed = unserved.get(driver.id);
    if (missed !== undefined) {
      return {
        driver, status: "unserved", reservation: null,
        plan: { status: "unserved", driverId: driver.id, reason: missed.reason, detail: missed.detail, escalatedToOperations: true },
      };
    }
    const place = reservation === null ? undefined : places.get(reservation.stationId);
    if (reservation === null || place === undefined || reservation.status === "released") {
      return { driver, status: "on_the_way", plan: null, reservation: null };
    }
    const ahead = reservations.filter(
      (each) => each.status === "held" && each.stationId === place.id && reservations.indexOf(each) < reservations.indexOf(reservation),
    ).length;
    return {
      driver,
      status: reservation.status === "held" ? "rerouted" : "expired",
      reservation,
      plan: {
        status: "assigned", driverId: driver.id, stationId: place.id, reservationId: reservation.id,
        distanceKm: roadDistanceKm(driver.location, place.location),
        estimatedWaitMinutes: (place.queueLength + ahead) * SWAP_MINUTES,
      },
    };
  });
}

export async function buildState(world: World, options: StateOptions): Promise<AppState> {
  const { clock } = world;
  const places = stations(world);
  const home = places.find((station) => station.id === HOME_STATION_ID) ?? places[0];
  return {
    simulated: true,
    basicMode: options.basicMode,
    clock: {
      simTime: world.now,
      speed: clock.speed,
      maxSpeed: MAX_CLOCK_SPEED,
      speedLocked: world.openCases.some((view) => view.hazardStatus === "asking"),
      anchorServerTime: clock.anchorServerTime,
      anchorSimTime: clock.anchorSimTime,
    },
    station: home,
    readings: await world.reading(),
    physical: physicalView(world.coreEvents, HOME_STATION_ID, world.now),
    simulator: { faults: faultsInPlace(world) },
    cases: await Promise.all([...world.cases].slice(-MAX_CASES).reverse().map((view) => caseState(world, view))),
    hazardTexts: {
      emergencyNumber: EMERGENCY_NUMBER,
      message: HAZARD_MESSAGE,
      question: HAZARD_QUESTION,
      items: HAZARD_ITEMS,
      answers: HAZARD_ANSWERS,
    },
    jobCards: await jobCards(world),
    technicians: technicians(world),
    drivers: drivers(world),
    stations: places,
    events: { used: world.events.length, max: options.maxEvents },
  };
}
