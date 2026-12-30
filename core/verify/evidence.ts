import {
  GATE_CONDITION_IDS,
  GATE_HOLD_SIM_MS,
  NO_ERROR_CODE,
  THRESHOLDS,
  type CaseClosedEvent,
  type SimTime,
  type SlotNumber,
} from "../types";
import { MIN_SOC_RISE_PERCENT, READ_INTERVAL_SIM_MS } from "./gate";

/** What the rest of the event log says must be true of the evidence. */
export interface EvidenceContext {
  readonly slots: readonly SlotNumber[];
  /** The window may not start before this: verification start or last slot change. */
  readonly notBefore: SimTime;
}

function sameSlots(actual: readonly SlotNumber[], expected: readonly SlotNumber[]): boolean {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((slot) => actual.includes(slot))
  );
}

function problem(event: CaseClosedEvent, context: EvidenceContext): string | null {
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

  if (context.slots.length === 0) return "no slot is under test";
  if (!sameSlots(evidence.verifiedSlots, context.slots) || !sameSlots(gate.slots, context.slots)) {
    return "the verified slots are not the slots under test";
  }

  if (![start, end, event.simTime].every(Number.isFinite)) return "the window times are not valid";
  if (gate.windowStartSimTime !== start || gate.windowEndSimTime !== end) return "the two windows differ";
  if (gate.evaluatedAtSimTime !== event.simTime) return "the gate ran at a different time";
  if (end - start < GATE_HOLD_SIM_MS) return "the hold was too short";
  if (evidence.continuousHoldSimMs !== end - start || evidence.requiredHoldSimMs !== GATE_HOLD_SIM_MS) {
    return "the hold time does not match the window";
  }
  if (start < context.notBefore) return "the window starts before the last change";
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

/**
 * Checks a `case_closed` event read back from the log. Returns why it does not
 * stand up, or null. It can only check the event against the rest of the log:
 * it cannot see the telemetry again.
 */
export function evidenceProblem(event: CaseClosedEvent, context: EvidenceContext): string | null {
  try {
    return problem(event, context);
  } catch {
    return "the evidence is malformed";
  }
}
