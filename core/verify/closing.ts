/**
 * The one rule for closing a case. `closeCase` asks it before it makes a closing
 * event, and `foldCase` asks it again when it reads one from the log. Anything
 * that decides whether a case may close belongs here and nowhere else.
 */
import {
  GATE_CONDITION_IDS,
  GATE_HOLD_SIM_MS,
  NO_ERROR_CODE,
  THRESHOLDS,
  type CaseClosedEvent,
  type CaseState,
  type HazardStatus,
  type SimTime,
  type SlotNumber,
} from "../types";
import { MIN_SOC_RISE_PERCENT, READ_INTERVAL_SIM_MS, type GateAction } from "./gate";

/** Everything about the case and its station, taken from the event log, that bears on closing. */
export interface ClosingFacts {
  readonly state: CaseState;
  readonly hazardStatus: HazardStatus;
  /** Another case at this station whose hazard or hazard question is open. */
  readonly hazardInCase: string | null;
  /** Slots whose bad battery must still leave service; null if the slot is not known. */
  readonly awaitingRetirement: readonly (SlotNumber | null)[];
  /** Batteries that are out of service but sit in a slot, any slot of the station. */
  readonly retiredInSlots: readonly { readonly slot: SlotNumber; readonly batteryId: string }[];
  readonly slots: readonly SlotNumber[];
  /** The window may not start before this: verification start or last slot change. */
  readonly notBefore: SimTime;
}

export interface ClosingBlocker {
  readonly code: "wrong_state" | "hazard_open" | "battery" | "evidence";
  readonly reason: string;
  /** What a person can do about it, or null if it needs only time or a valid event. */
  readonly action: GateAction | null;
}

function sameSlots(actual: readonly SlotNumber[], expected: readonly SlotNumber[]): boolean {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((slot) => actual.includes(slot))
  );
}

function evidenceProblem(event: CaseClosedEvent, facts: ClosingFacts): string | null {
  // Events come back from a database, so nothing here trusts the static types.
  if ((event.actor as string) !== "gate") return "only the gate may close a case";
  const { evidence } = event;
  const { gate, readingTimes, windowStartSimTime: start, windowEndSimTime: end } = evidence;

  if ((gate.passed as boolean) !== true) return "the gate did not pass";
  for (const id of GATE_CONDITION_IDS) {
    const condition = gate.conditions[id];
    if (condition.id !== id || (condition.status as string) !== "pass") return `${id} did not pass`;
  }
  const measured = (id: (typeof GATE_CONDITION_IDS)[number]): number => {
    const value = gate.conditions[id].measured;
    return typeof value === "number" ? value : NaN;
  };
  const supply = measured("supply_voltage_in_range");
  if (!(supply >= THRESHOLDS.supplyVoltageMinV && supply <= THRESHOLDS.supplyVoltageMaxV)) {
    return "the measured supply is out of range";
  }
  if (!(measured("charging_current_above_threshold") > THRESHOLDS.minChargingCurrentA)) {
    return "the measured current is too low";
  }
  if (!(measured("soc_rising") >= MIN_SOC_RISE_PERCENT)) return "the measured charge did not rise";
  if (!(measured("temperatures_normal") <= THRESHOLDS.chargerNormalMaxTempC)) {
    return "the measured temperature is too high";
  }
  if (gate.conditions.no_active_error_code.measured !== NO_ERROR_CODE) return "an error code was active";

  if (facts.slots.length === 0) return "no slot is under test";
  if (!sameSlots(evidence.verifiedSlots, facts.slots) || !sameSlots(gate.slots, facts.slots)) {
    return "the verified slots are not the slots under test";
  }

  if (![start, end, event.simTime].every(Number.isFinite)) return "the window times are not valid";
  if (gate.windowStartSimTime !== start || gate.windowEndSimTime !== end) return "the two windows differ";
  if (gate.evaluatedAtSimTime !== event.simTime) return "the gate ran at a different time";
  if (end - start < GATE_HOLD_SIM_MS) return "the hold was too short";
  if (evidence.continuousHoldSimMs !== end - start || evidence.requiredHoldSimMs !== GATE_HOLD_SIM_MS) {
    return "the hold time does not match the window";
  }
  if (start < facts.notBefore) return "the window starts before the last change";
  if (end > event.simTime || event.simTime - end > READ_INTERVAL_SIM_MS) {
    return "the window does not end at the time of closing";
  }

  if (!Array.isArray(readingTimes) || readingTimes.length < THRESHOLDS.minGateReadings) {
    return "there are too few readings";
  }
  if (readingTimes[0] !== start || readingTimes[readingTimes.length - 1] !== end) {
    return "the readings do not cover the window";
  }
  for (let i = 1; i < readingTimes.length; i += 1) {
    const gap = readingTimes[i] - readingTimes[i - 1];
    if (!(gap > 0)) return "the readings are out of order";
    if (gap > THRESHOLDS.gateMaxGapMs) return "there is a long gap between readings";
  }
  return null;
}

/** What the event log alone already says against closing. */
function logBlockers(facts: ClosingFacts): ClosingBlocker[] {
  const blockers: ClosingBlocker[] = [];
  if (facts.state !== "VERIFYING") {
    blockers.push({ code: "wrong_state", reason: `The case is ${facts.state}, not VERIFYING.`, action: null });
  }
  const signOff = (reason: string, message: string): ClosingBlocker => ({
    code: "hazard_open",
    reason,
    action: { slot: null, action: "sign_off_hazard", batteryId: null, message },
  });
  if (facts.hazardStatus === "active" || facts.hazardStatus === "asking") {
    blockers.push(signOff("A hazard is open.", "Answer the hazard question, or have a technician sign the hazard off."));
  }
  if (facts.hazardInCase !== null) {
    blockers.push(signOff(
      `A hazard is open in ${facts.hazardInCase} at the same station.`,
      `Settle the hazard in ${facts.hazardInCase} first: nothing at this station can close until then.`,
    ));
  }
  for (const slot of facts.awaitingRetirement) {
    const message = `Take the bad battery${slot === null ? "" : ` from slot ${slot}`} out of service.`;
    blockers.push({
      code: "battery", reason: message,
      action: { slot, action: "retire_bad_battery", batteryId: null, message },
    });
  }
  for (const { slot, batteryId } of facts.retiredInSlots) {
    const message = `Take battery ${batteryId} out of slot ${slot}. It is out of service.`;
    blockers.push({
      code: "battery", reason: message,
      action: { slot, action: "remove_retired_battery", batteryId, message },
    });
  }
  return blockers;
}

/**
 * Everything that stops a case from closing; empty means it may close. Without
 * an event it judges the log alone. With one it also checks the evidence, but
 * only against the log: it cannot see the telemetry again.
 */
export function closingBlockers(facts: ClosingFacts, event: CaseClosedEvent | null): ClosingBlocker[] {
  const blockers = logBlockers(facts);
  if (event === null) return blockers;
  let problem: string | null;
  try {
    problem = evidenceProblem(event, facts);
  } catch {
    problem = "the evidence is malformed";
  }
  if (problem !== null) {
    blockers.push({ code: "evidence", reason: `The closing event does not stand up: ${problem}.`, action: null });
  }
  return blockers;
}
