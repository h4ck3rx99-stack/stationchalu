import {
  GATE_HOLD_SIM_MS,
  SLOT_NUMBERS,
  type GateConditionId,
  type GateResult,
  type PassingGateConditionResult,
  type PassingGateResult,
  type SimTime,
  type StationEvent,
  type StationReading,
} from "../types";
import { foldCase } from "../case/fold";
import type { NewEvent } from "../case/rules";
import { closingBlockers, type ClosingFacts } from "./closing";
import { evaluateGate, toGateResult, type GateAction, type GateReport } from "./gate";

export interface CloseInput {
  /** This session's whole event log. State, slots and start time come from it, never from the caller. */
  readonly events: readonly StationEvent[];
  readonly caseId: string;
  /** Unfiltered getReadingHistory output for the case's station, up to `now`. */
  readonly history: readonly StationReading[];
  readonly now: SimTime;
}

export interface CloseResult {
  /** The closing event, or null whenever anything at all is not proven. */
  readonly event: Extract<NewEvent, { type: "case_closed" }> | null;
  /** Null when the gate could not run; then `problem` says why. */
  readonly report: GateReport | null;
  /** Why the case cannot close, or null if it can. */
  readonly problem: string | null;
  /** True if an open hazard is the reason. */
  readonly hazardOpen: boolean;
  /** Everything a person can do to get the case closed. */
  readonly actions: readonly GateAction[];
}

/** Narrows a result only if every condition really passed. */
function asPassing(result: GateResult): PassingGateResult | null {
  const pass = (id: GateConditionId): PassingGateConditionResult | null => {
    const condition = result.conditions[id];
    return condition.status === "pass" ? { ...condition, status: "pass" } : null;
  };
  const fresh = pass("readings_fresh");
  const supply = pass("supply_voltage_in_range");
  const current = pass("charging_current_above_threshold");
  const soc = pass("soc_rising");
  const temperatures = pass("temperatures_normal");
  const errors = pass("no_active_error_code");
  if (!result.passed || !fresh || !supply || !current || !soc || !temperatures || !errors) return null;
  return {
    ...result,
    passed: true,
    conditions: {
      readings_fresh: fresh,
      supply_voltage_in_range: supply,
      charging_current_above_threshold: current,
      soc_rising: soc,
      temperatures_normal: temperatures,
      no_active_error_code: errors,
    },
  };
}

/**
 * The only code that creates a `case_closed` event. It runs the gate itself, on
 * slots and times taken from the event log, so no caller can hand it a pass.
 * It returns the event only if folding the log with it really gives CLOSED.
 */
export function closeCase({ events, caseId, history, now }: CloseInput): CloseResult {
  const refuse = (
    problem: string,
    report: GateReport | null = null,
    actions: readonly GateAction[] = report?.actions ?? [],
    hazardOpen = false,
  ): CloseResult => ({ event: null, report, problem, hazardOpen, actions });

  const view = foldCase(events, caseId);
  if (!Number.isFinite(now) || now < view.lastEventAt) return refuse("The time is before the latest event.");
  if (history.some((reading) => reading.stationId !== view.stationId)) {
    return refuse("The readings are from another station.");
  }

  // The readings may show a battery that the log did not know was in a slot.
  // A lost reading does not empty a slot, so the newest one that has a status counts.
  const newestFirst = history.filter((reading) => reading.readAt <= now).sort((a, b) => b.readAt - a.readAt);
  const inLog = view.closing.retiredInSlots;
  const seen = SLOT_NUMBERS.flatMap((slot) => {
    const latest = newestFirst.find((reading) => reading.slots[slot].status !== null);
    const batteryId = latest?.slots[slot].battery?.id;
    // A slot changed after the reading holds something else by now.
    const current = latest !== undefined && latest.readAt >= (view.slotChangedAt[slot] ?? -Infinity);
    return batteryId !== undefined && current && view.retiredBatteryIds.includes(batteryId) && !inLog.some((item) => item.slot === slot)
      ? [{ slot, batteryId }]
      : [];
  });
  const facts: ClosingFacts = { ...view.closing, retiredInSlots: [...inLog, ...seen] };

  const blockers = closingBlockers(facts, null);
  const needed = blockers.flatMap((blocker) => blocker.action ?? []);
  const stopped = blockers.find((blocker) => blocker.code === "wrong_state" || blocker.code === "hazard_open");
  if (stopped !== undefined || view.verifyingSince === null) {
    return refuse(stopped?.reason ?? "The case is not being verified.", null, needed, stopped?.code === "hazard_open");
  }

  const measured = evaluateGate({
    history,
    slots: facts.slots,
    verifyingSince: view.verifyingSince,
    slotChangedAt: view.slotChangedAt,
    offlineIsTheFault: view.actingCause === "C10",
    waitingOnPerson: needed.length > 0,
    now,
  });
  const actions = [...needed, ...measured.actions];
  const report: GateReport = {
    ...measured,
    actions,
    passed: measured.passed && actions.length === 0,
    outcome: measured.outcome === "failed" || actions.length === 0 ? measured.outcome : "needs_action",
  };

  const gate = asPassing(toGateResult(report));
  const start = report.windowStartSimTime;
  const end = report.windowEndSimTime;
  if (gate === null || start === null || end === null) {
    return refuse(actions[0]?.message ?? "The station is not proven to be charging.", report);
  }

  const event: CloseResult["event"] = {
    type: "case_closed",
    actor: "gate",
    simTime: now,
    sessionId: view.sessionId,
    caseId: view.caseId,
    evidence: {
      gate,
      verifiedSlots: report.slots,
      windowStartSimTime: start,
      windowEndSimTime: end,
      continuousHoldSimMs: end - start,
      requiredHoldSimMs: GATE_HOLD_SIM_MS,
      readingTimes: report.readingTimes,
    },
  };

  // The proof: read the log back with this event in it.
  const seq = Math.max(...events.map((each) => each.seq)) + 1;
  const after = foldCase([...events, { ...event, seq }], caseId);
  if (after.state !== "CLOSED") {
    return refuse(after.rejected.at(-1)?.problem ?? "The event log does not accept the closing.", {
      ...report,
      passed: false,
      outcome: "waiting",
    });
  }
  return { event, report, problem: null, hazardOpen: false, actions: [] };
}
