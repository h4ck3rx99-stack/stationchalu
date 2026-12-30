import { describe, expect, it } from "vitest";
import {
  CASE_STATES,
  CAUSE_IDS,
  CHECK_ANSWERS,
  CHECK_IDS,
  GATE_CONDITION_IDS,
  GATE_HOLD_SIM_MS,
  HAZARD_STATUSES,
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  NOT_SURE_ANSWER,
  SLOT_COUNT,
  SLOT_NUMBERS,
  SOC_RESOLUTION_PERCENT,
  TOP_CAUSE_THRESHOLD,
  type CaseClosedEvent,
  type CheckDefinition,
  type GateEvidence,
  type GateResult,
  type SlotReading,
  type StationEvent,
} from "../../core/types";

describe("core/types contracts", () => {
  it("defines causes C0-C10 with no gaps or duplicates", () => {
    expect(CAUSE_IDS).toEqual([
      "C0",
      "C1",
      "C2",
      "C3",
      "C4",
      "C5",
      "C6",
      "C7",
      "C8",
      "C9",
      "C10",
    ]);
    expect(new Set(CAUSE_IDS).size).toBe(CAUSE_IDS.length);
  });

  it("defines exactly the 8 approved checks", () => {
    expect(CHECK_IDS).toHaveLength(8);
    expect(new Set(CHECK_IDS).size).toBe(8);
  });

  it("defines the SPEC section 5 case states", () => {
    expect(CASE_STATES).toEqual([
      "REPORTED",
      "DIAGNOSING",
      "PARTNER_FIX",
      "WAITING_POWER",
      "TECHNICIAN",
      "VERIFYING",
      "CLOSED",
      "HAZARD",
      "REOPENED",
    ]);
  });

  it("defines 8 numbered slots and 0.1% SOC resolution", () => {
    expect(SLOT_COUNT).toBe(8);
    expect(SLOT_NUMBERS).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(SOC_RESOLUTION_PERCENT).toBe(0.1);
  });

  it("includes not sure as a valid check answer", () => {
    expect(CHECK_ANSWERS).toContain("not_sure");
    expect(NOT_SURE_ANSWER).toBe("not_sure");
  });

  it("defines the six named gate conditions with the SPEC thresholds", () => {
    expect(GATE_CONDITION_IDS).toHaveLength(6);
    expect(new Set(GATE_CONDITION_IDS).size).toBe(6);
    expect(GATE_HOLD_SIM_MS).toBe(3 * 60 * 1000);
    expect(TOP_CAUSE_THRESHOLD).toBe(0.8);
    expect(MAX_CHECKS_PER_ROUND).toBe(4);
    expect(MAX_CHECKS_PER_CASE).toBe(6);
  });

  it("defines the four hazard statuses", () => {
    expect(HAZARD_STATUSES).toEqual(["none", "asking", "active", "signed_off"]);
  });

  it("allows null for stale/missing slot readings instead of 0 or healthy defaults", () => {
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

    expect(staleSlot.voltage).toBeNull();
    expect(staleSlot.current).toBeNull();
    expect(staleSlot.soc).toBeNull();
    expect(staleSlot.lastSeen).toBeNull();
  });

  it("carries an in-test marker and SOC on the slot battery", () => {
    const slotWithTestBattery: SlotReading = {
      slot: 3,
      voltage: 48.2,
      current: 12.4,
      soc: 41.7,
      batteryTemp: 31.2,
      chargerTemp: 38.5,
      status: "charging",
      errorCode: null,
      lastSeen: 120_000,
      battery: { id: "sim-battery-03", soc: 41.7, inTest: true },
    };

    expect(slotWithTestBattery.battery?.inTest).toBe(true);
    expect(slotWithTestBattery.battery?.soc).toBe(41.7);
  });

  it("lets a partner say fixed while requiring gate evidence to close", () => {
    const partnerEvent: Extract<StationEvent, { type: "partner_says_fixed" }> = {
      type: "partner_says_fixed",
      seq: 4,
      simTime: 60_000,
      actor: "partner",
      sessionId: "sim-session-1",
      caseId: "case-1",
      slot: 3,
      note: null,
    };
    expect(partnerEvent.type).toBe("partner_says_fixed");

    const evidence = { requiredHoldSimMs: GATE_HOLD_SIM_MS } as GateEvidence;
    const gate = { passed: true } as GateResult;
    const closedEvent: CaseClosedEvent = {
      type: "case_closed",
      seq: 12,
      simTime: 240_000,
      actor: "gate",
      sessionId: "sim-session-1",
      caseId: "case-1",
      evidence: { ...evidence, gate },
    };
    expect(closedEvent.evidence.gate.passed).toBe(true);
  });

  it("stores Hindi and English text, picture, answers, seconds and not-allowed conditions on checks", () => {
    const check: CheckDefinition = {
      id: "look_slot_light",
      textHi: "स्लॉट की लाइट देखें।",
      textEn: "Look at the slot light.",
      picture: "checks/slot-light.svg",
      answers: ["yes", "no", "not_sure"],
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
    expect(check.textEn.length).toBeGreaterThan(0);
    expect(check.answers).toContain("not_sure");
    expect(check.notAllowedWhen[0]?.type).toBe("hazard_active");
  });
});
