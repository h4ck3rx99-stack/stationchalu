import {
  GATE_HOLD_SIM_MS,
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
  readonly problem: string | null;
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
 * The only code that creates a `case_closed` event. It runs the gate itself,
 * on slots and times taken from the event log, so no caller can hand it a pass.
 */
export function closeCase({ events, caseId, history, now }: CloseInput): CloseResult {
  const refuse = (problem: string, report: GateReport | null = null): CloseResult => ({
    event: null,
    report,
    problem,
  });

  const view = foldCase(events, caseId);
  if (view.state !== "VERIFYING" || view.verifyingSince === null) return refuse(`The case is ${view.state}, not VERIFYING.`);
  if (view.hazardStatus === "active" || view.hazardStatus === "asking") return refuse("A hazard is open.");
  if (view.blockedByHazardIn !== null) {
    return refuse(`A hazard is open in ${view.blockedByHazardIn} at the same station. It needs sign-off first.`);
  }
  if (!Number.isFinite(now) || now < view.lastEventAt) return refuse("The time is before the latest event.");
  if (history.some((reading) => reading.stationId !== view.stationId)) {
    return refuse("The readings are from another station.");
  }

  const measured = evaluateGate({
    history,
    slots: view.plan.slots,
    verifyingSince: view.verifyingSince,
    slotChangedAt: view.slotChangedAt,
    now,
  });

  const latest = history.filter((reading) => reading.readAt <= now).reduce<StationReading | null>(
    (newest, reading) => (newest === null || reading.readAt > newest.readAt ? reading : newest),
    null,
  );
  const actions: GateAction[] = [
    ...measured.actions,
    ...view.awaitingRetirement.map((slot): GateAction => ({
      slot,
      action: "retire_bad_battery",
      message:
        slot === null
          ? "Take the bad battery out of service."
          : `Take the bad battery from slot ${slot} out of service.`,
    })),
    ...view.plan.slots.flatMap((slot): GateAction[] => {
      const battery = latest?.slots[slot].battery;
      return battery && view.retiredBatteryIds.includes(battery.id)
        ? [{ slot, action: "remove_retired_battery",
            message: `Slot ${slot} holds a battery that is out of service. Put in a different one.` }]
        : [];
    }),
  ];
  const passed = measured.passed && actions.length === 0;
  const report: GateReport = {
    ...measured,
    actions,
    passed,
    outcome:
      passed || measured.outcome === "failed" || actions.length === 0 ? measured.outcome : "needs_action",
  };

  const gate = asPassing(toGateResult(report));
  const start = report.windowStartSimTime;
  const end = report.windowEndSimTime;
  if (gate === null || start === null || end === null) return refuse("The station is not proven to be charging.", report);

  return {
    event: {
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
    },
    report,
    problem: null,
  };
}
