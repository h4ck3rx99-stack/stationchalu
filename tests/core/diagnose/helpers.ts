import {
  CHECK_IDS,
  NOT_SURE_ANSWER,
  SLOT_NUMBERS,
  type CauseId,
  type CheckDefinition,
  type CheckId,
  type RankedCause,
  type SlotNumber,
  type SlotReading,
  type StationReading,
} from "../../../core/types";
import type { AnswerObservation } from "../../../core/diagnose";

export const NOW = 600_000;

export function slot(number: SlotNumber, changes: Partial<SlotReading> = {}): SlotReading {
  return {
    slot: number,
    voltage: 50,
    current: 12,
    soc: 45,
    batteryTemp: 30,
    chargerTemp: 38,
    status: "charging",
    errorCode: "none",
    lastSeen: NOW,
    battery: { id: `battery-${number}`, soc: 45, inTest: false },
    ...changes,
  };
}

/** Everything unknown for one slot, but the slot itself was just seen. */
export const NO_VALUES: Partial<SlotReading> = {
  voltage: null, current: null, soc: null, batteryTemp: null,
  chargerTemp: null, status: null, errorCode: null, battery: null,
};

export function station(
  slots: Partial<Record<SlotNumber, Partial<SlotReading>>> = {},
  changes: Partial<StationReading> = {},
  everySlot: Partial<SlotReading> = {},
): StationReading {
  return {
    stationId: "sim-station-1",
    readAt: NOW,
    lastSeen: NOW,
    supplyVoltage: 230,
    supplyPresent: true,
    networkUp: true,
    slots: Object.fromEntries(
      SLOT_NUMBERS.map((n) => [n, slot(n, { ...everySlot, ...slots[n] })]),
    ) as unknown as StationReading["slots"],
    ...changes,
  };
}

export const STALE_STATION = station(
  {},
  { lastSeen: null, supplyVoltage: null, supplyPresent: null, networkUp: null },
  { ...NO_VALUES, lastSeen: null },
);

export function answer(
  checkId: CheckId,
  value: string,
  changes: Partial<AnswerObservation> = {},
): AnswerObservation {
  return {
    kind: "answer", caseId: "case-1", checkId, slot: 3, answer: value,
    detail: null, observedAtSimTime: NOW, ...changes,
  };
}

export function check(id: CheckId, seconds = 30): CheckDefinition {
  return {
    id, seconds, textHi: "जाँच", textEn: id, picture: `checks/${id}.svg`, notAllowedWhen: [],
    answers: [{ id: NOT_SURE_ANSWER, labelHi: "पता नहीं", labelEn: "Not sure" }],
  };
}

export const ALL_CHECKS = CHECK_IDS.map((id) => check(id));

export function p(ranking: readonly RankedCause[], causeId: CauseId): number {
  const found = ranking.find((cause) => cause.causeId === causeId);
  if (found === undefined) throw new Error(`${causeId} missing from ranking`);
  return found.probability;
}

// ---- A battery swap seen in the readings: asked, then moved 20 s later ----
export const ASKED = NOW - 70_000;
export const MOVED = NOW - 50_000;
export const SPARE = { id: "spare", soc: 45, inTest: false };
export const DEAD: Partial<SlotReading> = { current: 0, status: "fault", errorCode: "E1" };
export type Slots = Partial<Record<SlotNumber, Partial<SlotReading>>>;

/** Readings every 5 s from 90 s ago to now, with slot contents that change at MOVED. */
export function timeline(before: Slots, after: (sinceMove: number) => Slots, extra: Partial<StationReading> = {}): StationReading[] {
  return Array.from({ length: 19 }, (_, i) => {
    const at = NOW - 90_000 + i * 5_000;
    const slots = at < MOVED ? before : after(at - MOVED);
    return station(slots, { readAt: at, lastSeen: at, ...extra }, { lastSeen: at });
  });
}

export const rising = (since: number) => 45 + Math.floor(since / 12_000) / 10;
export const spareCharges = timeline({ 3: DEAD }, (t) => ({ 3: { battery: SPARE, soc: rising(t) } }));
export const spareFails = timeline({ 3: DEAD }, () => ({ 3: { ...DEAD, battery: SPARE } }));
