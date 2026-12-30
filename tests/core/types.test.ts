import { describe, expect, it } from "vitest";
import {
  CASE_STATES,
  CAUSE_IDS,
  CHECK_IDS,
  GATE_CONDITION_IDS,
  GATE_HOLD_SIM_MS,
  HAZARD_SOURCES,
  HAZARD_STATUSES,
  MAX_CLOCK_SPEED,
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  NO_ERROR_CODE,
  NOT_SURE_ANSWER,
  SLOT_COUNT,
  SLOT_NUMBERS,
  SOC_RESOLUTION_PERCENT,
  STATION_READING_FIELDS,
  THRESHOLDS,
  TOP_CAUSE_THRESHOLD,
  type CaseClosedEvent,
  type CaseStateChangedEvent,
  type CheckDefinition,
  type ErrorCode,
  type GateConditionId,
  type GateEvidence,
  type PassingGateConditionResult,
  type PassingGateResult,
  type SessionStartedEvent,
  type SlotReading,
  type StationEvent,
  type StationReading,
  type TelemetrySource,
} from "../../core/types";

// Compile-time contract tests for item 1 (closed evidence/actor/to) and item 2 (errorCode null vs "none").
// @ts-expect-error CLOSED is excluded from case_state_changed; only case_closed may close.
export const _closedStateTarget: CaseStateChangedEvent["to"] = "CLOSED";
// @ts-expect-error CaseClosedEvent.actor must be "gate".
export const _partnerClosedActor: CaseClosedEvent["actor"] = "partner";
// @ts-expect-error GateEvidence requires gate.passed to be true.
export const _failedGateEvidence: GateEvidence["gate"]["passed"] = false;
// @ts-expect-error GateEvidence requires every condition status to be "pass".
export const _unknownEvidenceStatus: GateEvidence["gate"]["conditions"]["readings_fresh"]["status"] = "unknown";
// @ts-expect-error null means unknown only; use NO_ERROR_CODE ("none") for a fresh read with no error.
export const _nullAsReadErrorCode: ErrorCode = null;
// @ts-expect-error errorCode cannot be numeric zero.
export const _numericSlotErrorCode: SlotReading["errorCode"] = 0;
export const _freshNoErrorCode: ErrorCode = NO_ERROR_CODE;
export const _unknownSlotErrorCode: SlotReading["errorCode"] = null;

const staleSlot: SlotReading = {
  slot: 3,
  voltage: null,
  current: null,
  soc: null,
  batteryTemp: null,
  chargerTemp: null,
  status: null,
  errorCode: null,
  lastSeen: null,
  battery: null,
};

const freshSlot: SlotReading = {
  slot: 3,
  voltage: 48.2,
  current: 12.4,
  soc: 41.7,
  batteryTemp: 31.2,
  chargerTemp: 38.5,
  status: "charging",
  errorCode: NO_ERROR_CODE,
  lastSeen: 120_000,
  battery: { id: "sim-battery-03", soc: 41.7, inTest: true },
};

const slots: Readonly<Record<SlotReading["slot"], SlotReading>> = {
  1: { ...staleSlot, slot: 1 },
  2: { ...staleSlot, slot: 2 },
  3: freshSlot,
  4: { ...staleSlot, slot: 4 },
  5: { ...staleSlot, slot: 5 },
  6: { ...staleSlot, slot: 6 },
  7: { ...staleSlot, slot: 7 },
  8: { ...staleSlot, slot: 8 },
};

const reading: StationReading = {
  stationId: "sim-station-1",
  readAt: 120_000,
  lastSeen: 120_000,
  supplyVoltage: 230,
  supplyPresent: true,
  networkUp: true,
  slots,
};

const telemetry: TelemetrySource = {
  getStationReading: () => Promise.resolve(reading),
  getReadingHistory: () => Promise.resolve([reading]),
};

const passCondition = (id: GateConditionId): PassingGateConditionResult => ({
  id,
  status: "pass",
  measured: 1,
  unit: null,
  detail: null,
});

const passingGate: PassingGateResult = {
  passed: true,
  conditions: {
    readings_fresh: passCondition("readings_fresh"),
    supply_voltage_in_range: passCondition("supply_voltage_in_range"),
    charging_current_above_threshold: passCondition("charging_current_above_threshold"),
    soc_rising: passCondition("soc_rising"),
    temperatures_normal: passCondition("temperatures_normal"),
    no_active_error_code: passCondition("no_active_error_code"),
  },
  evaluatedAtSimTime: 300_000,
  windowStartSimTime: 120_000,
  windowEndSimTime: 300_000,
  slots: [3],
};

const evidence: GateEvidence = {
  gate: passingGate,
  verifiedSlots: [3],
  windowStartSimTime: 120_000,
  windowEndSimTime: 300_000,
  continuousHoldSimMs: THRESHOLDS.gateHoldMs,
  requiredHoldSimMs: GATE_HOLD_SIM_MS,
  readingTimes: [120_000, 180_000, 240_000, 300_000],
};

describe("core/types contracts", () => {
  it("defines causes C0-C10, 8 checks and the case states", () => {
    expect(CAUSE_IDS).toHaveLength(11);
    expect(CAUSE_IDS[0]).toBe("C0");
    expect(CAUSE_IDS[10]).toBe("C10");
    expect(CHECK_IDS).toHaveLength(8);
    expect(new Set(CHECK_IDS).size).toBe(8);
    expect(CASE_STATES).toContain("HAZARD");
    expect(CASE_STATES).toContain("REOPENED");
  });

  it("exports shared THRESHOLDS with ordered, plausible safety assumptions", () => {
    expect(THRESHOLDS.supplyVoltageMinV).toBeLessThan(THRESHOLDS.supplyVoltageMaxV);
    expect(THRESHOLDS.minChargingCurrentA).toBeGreaterThan(0);
    expect(THRESHOLDS.staleAfterMs).toBeGreaterThan(THRESHOLDS.gateMaxGapMs);
    expect(THRESHOLDS.batteryHazardTempC).toBeGreaterThan(THRESHOLDS.batteryNormalMaxTempC);
    expect(THRESHOLDS.chargerOverheatTempC).toBeGreaterThan(THRESHOLDS.chargerNormalMaxTempC);
    expect(THRESHOLDS.chargerCriticalTempC).toBeGreaterThan(THRESHOLDS.chargerOverheatTempC);
    expect(THRESHOLDS.minGateReadings).toBeGreaterThan(0);
    expect(THRESHOLDS.hazardQuestionTimeoutMs).toBeGreaterThan(0);
    expect(THRESHOLDS.reopenWindowMs).toBe(24 * 60 * 60 * 1000);
    expect(THRESHOLDS.reservationTimeoutMs).toBeGreaterThan(0);
    expect(THRESHOLDS.gateHoldMs).toBe(180_000);
    expect(GATE_HOLD_SIM_MS).toBe(THRESHOLDS.gateHoldMs);
    expect(MAX_CLOCK_SPEED).toBeGreaterThanOrEqual(1);
    expect(TOP_CAUSE_THRESHOLD).toBe(0.8);
    expect(MAX_CHECKS_PER_ROUND).toBe(4);
    expect(MAX_CHECKS_PER_CASE).toBe(6);
  });

  it("defines 8 slots, 0.1% SOC resolution, six gate conditions and hazard statuses", () => {
    expect(SLOT_COUNT).toBe(8);
    expect(SLOT_NUMBERS).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(SOC_RESOLUTION_PERCENT).toBe(0.1);
    expect(STATION_READING_FIELDS).toContain("lastSeen");
    expect(GATE_CONDITION_IDS).toHaveLength(6);
    expect(new Set(GATE_CONDITION_IDS).size).toBe(6);
    expect(HAZARD_STATUSES).toEqual(["none", "asking", "active", "signed_off"]);
    expect(HAZARD_SOURCES).toContain("timeout");
  });

  it("uses null for unknown readings and a distinct none errorCode for fresh no-error", () => {
    expect(staleSlot.errorCode).toBeNull();
    expect(staleSlot.lastSeen).toBeNull();
    expect(staleSlot.voltage).toBeNull();
    expect(freshSlot.errorCode).toBe(NO_ERROR_CODE);
    expect(NO_ERROR_CODE).toBe("none");
    expect(reading.lastSeen).toBe(120_000);
    expect(freshSlot.battery?.inTest).toBe(true);
    expect(freshSlot.battery?.soc).toBe(41.7);
    expect(telemetry.getReadingHistory).toBeTypeOf("function");
  });

  it("gives checks their own labelled answer options including not_sure", () => {
    const check: CheckDefinition = {
      id: "look_slot_light",
      textHi: "स्लॉट की लाइट देखें।",
      textEn: "Look at the slot light.",
      picture: "checks/slot-light.svg",
      answers: [
        { id: "green", labelHi: "हरी", labelEn: "Green" },
        { id: "red", labelHi: "लाल", labelEn: "Red" },
        { id: NOT_SURE_ANSWER, labelHi: "पता नहीं", labelEn: "Not sure" },
      ],
      seconds: 10,
      notAllowedWhen: [
        {
          type: "hazard_active",
          reasonHi: "खतरे की स्थिति में कोई भी जाँच न करें।",
          reasonEn: "Do not run any check while a hazard is active.",
        },
      ],
    };

    expect(check.textHi.length).toBeGreaterThan(0);
    expect(check.answers.map((option) => option.id)).toContain(NOT_SURE_ANSWER);
    expect(check.answers.every((option) => option.labelHi && option.labelEn)).toBe(true);
  });

  it("records session, world, case and rerouting events with required fields", () => {
    const sessionStarted: SessionStartedEvent = {
      type: "session_started",
      seq: 0,
      simTime: 0,
      actor: "system",
      sessionId: "sim-session-1",
      seed: "seed-1",
      serverTime: 1_800_000_000_000,
      speed: 1,
    };
    const partnerEvent: StationEvent = {
      type: "partner_says_fixed",
      seq: 4,
      simTime: 60_000,
      actor: "partner",
      sessionId: "sim-session-1",
      caseId: "case-1",
      slot: 3,
      note: null,
    };
    const closedEvent: StationEvent = {
      type: "case_closed",
      seq: 12,
      simTime: 300_000,
      actor: "gate",
      sessionId: "sim-session-1",
      caseId: "case-1",
      evidence,
    };

    expect(sessionStarted.seed).toBe("seed-1");
    expect(partnerEvent.type).toBe("partner_says_fixed");
    expect(closedEvent.type).toBe("case_closed");
  });
});
