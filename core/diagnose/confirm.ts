/**
 * Compares a partner's answer to a battery-swap check with what the sensors
 * measured. People misread lights and mix up batteries; the readings do not.
 */
import {
  SOC_FULL_PERCENT,
  THRESHOLDS,
  type CheckAnswerId,
  type CheckId,
  type Observation,
  type SimTime,
  type SlotNumber,
  type SlotReading,
  type StationReading,
  SLOT_NUMBERS,
} from "../types";
import { isFresh, known, supplyState } from "./features";

export type SwapCheckId = "move_battery_to_good_slot" | "put_good_battery_in_bad_slot";

/** Our assumption: ignore the first 10 s after a battery goes in, while charging starts. */
export const SWAP_SETTLE_MS = 10_000;
/** Our assumption: judge by the last minute before the answer, the time the check takes. */
export const SWAP_WINDOW_MS = 60_000;
/** Our assumption: fewer separate measurements than this could be a blip. */
export const MIN_SWAP_READINGS = 3;
/** Twice the 0.1% resolution, so rounding alone cannot look like charging. */
export const SOC_MOVED_PERCENT = 0.2;

/**
 * battery_full is a kind of "not confirmed": a full battery draws no current
 * even in a good slot, so the answer says nothing and is not counted.
 */
export type SwapOutcome = "confirmed" | "conflict" | "unconfirmed" | "battery_full";

export interface SwapMeasurement {
  readonly slot: SlotNumber;
  readonly batteryId: string;
  /** Average current in amps, or null when unknown. */
  readonly currentA: number | null;
  /** Change in charge over the readings used, in percent, or null when unknown. */
  readonly socChange: number | null;
  readonly readings: number;
}

export interface SwapConfirmation {
  readonly outcome: SwapOutcome;
  /** Null when there was nothing usable to measure. */
  readonly measured: SwapMeasurement | null;
  readonly reason: string;
}

export interface ConfirmSwapInput {
  readonly checkId: SwapCheckId;
  readonly answer: CheckAnswerId;
  /** Readings from before `askedAt` up to `now`, any order. */
  readonly history: readonly StationReading[];
  /** The faulty slot in the case. */
  readonly slot: SlotNumber;
  /** When this check was first asked. A repeat of the question keeps the first time. */
  readonly askedAt: SimTime;
  /** When the partner answered. Later readings are ignored: things may have changed. */
  readonly now: SimTime;
  /** The battery that was in the slot when the trouble began. Default: the one there at `askedAt`. */
  readonly suspectBatteryId?: string | null;
}

interface Sample {
  readonly at: SimTime;
  readonly slot: SlotReading;
  readonly supplyGone: boolean;
}

export function isSwapCheck(id: CheckId): id is SwapCheckId {
  return id === "move_battery_to_good_slot" || id === "put_good_battery_in_bad_slot";
}

/** Fresh measurements of one slot up to a time, oldest first, one per moment measured. */
function samplesOf(history: readonly StationReading[], slot: SlotNumber, until: SimTime): Sample[] {
  const byTime = new Map<SimTime, Sample>();
  for (const reading of [...history].sort((a, b) => a.readAt - b.readAt)) {
    const seen = reading.slots[slot];
    if (seen.lastSeen === null || seen.lastSeen > until || !isFresh(seen.lastSeen, reading.readAt)) continue;
    if (known(seen.current) === null && known(seen.soc) === null && seen.status === null) continue;
    byTime.set(seen.lastSeen, { at: seen.lastSeen, slot: seen, supplyGone: supplyState(reading) === "absent" });
  }
  return [...byTime.values()].sort((a, b) => a.at - b.at);
}

/** The battery in a slot at a time, from a fresh reading. Undefined means we do not know. */
export function batteryAt(
  history: readonly StationReading[],
  slot: SlotNumber,
  at: SimTime,
): string | null | undefined {
  const last = samplesOf(history, slot, at).at(-1);
  if (last === undefined || !isFresh(last.at, at)) return undefined;
  return last.slot.battery?.id ?? null;
}

const isFull = ({ slot }: Sample): boolean =>
  slot.status === "full" || (known(slot.soc) ?? known(slot.battery?.soc ?? null) ?? 0) >= SOC_FULL_PERCENT;

const round = (value: number): number => Math.round(value * 10) / 10;

export function confirmSwapAnswer(input: ConfirmSwapInput): SwapConfirmation {
  const { checkId, answer, history, slot, askedAt, now } = input;
  const unconfirmed = (reason: string, measured: SwapMeasurement | null = null): SwapConfirmation =>
    ({ outcome: "unconfirmed", measured, reason });

  if (answer !== "charges" && answer !== "does_not_charge") {
    return unconfirmed("The partner gave no clear answer to compare.");
  }
  const before = batteryAt(history, slot, askedAt);
  if (before === undefined) return unconfirmed(`We have no fresh reading of slot ${slot} from before the check.`);
  const suspect = input.suspectBatteryId ?? before;

  // Which slot should show the result, and which battery should be in it?
  let watched = slot;
  let batteryId: string | null | undefined;
  if (checkId === "move_battery_to_good_slot") {
    if (suspect === null) return unconfirmed("We do not know which battery was to be moved.");
    const target = SLOT_NUMBERS.find((n) => n !== slot && batteryAt(history, n, now) === suspect);
    // Already there when asked means it was not moved for this check.
    if (target === undefined || batteryAt(history, target, askedAt) === suspect) {
      return unconfirmed(`The readings do not show battery ${suspect} moving to another slot.`);
    }
    watched = target;
    batteryId = suspect;
  } else {
    batteryId = batteryAt(history, slot, now);
    if (batteryId === undefined) return unconfirmed(`We have no fresh reading of slot ${slot}.`);
    if (batteryId === null || batteryId === before || batteryId === suspect) {
      return unconfirmed(`The readings do not show a different battery in slot ${slot}.`);
    }
  }

  // Only the latest unbroken stay of that battery in that slot counts.
  const all = samplesOf(history, watched, now);
  const lastOther = all.findLastIndex((s) => s.at <= askedAt || s.slot.battery?.id !== batteryId);
  const stay = all.slice(lastOther + 1);
  const start = Math.max(stay[0]?.at ?? now, askedAt) + SWAP_SETTLE_MS;
  const used = stay.filter((s) => s.at >= start && s.at >= now - SWAP_WINDOW_MS);

  const currents = used.flatMap((s) => known(s.slot.current) ?? []);
  const charges = used.flatMap((s) => known(s.slot.soc) ?? []);
  const socChange = charges.length >= 2 ? round(charges[charges.length - 1] - charges[0]) : null;
  const measured: SwapMeasurement = {
    slot: watched,
    batteryId,
    currentA:
      currents.length > 0 ? round(currents.reduce((sum, amps) => sum + amps, 0) / currents.length) : null,
    socChange,
    readings: used.length,
  };

  // Checked first: one look is enough to know that a battery is full.
  if (stay.some(isFull)) {
    return { outcome: "battery_full", measured, reason: `The battery in slot ${watched} is full.` };
  }
  if (used.length < MIN_SWAP_READINGS) {
    return unconfirmed(`Too few readings of slot ${watched} since the battery went in.`, measured);
  }
  if (used.some((s) => s.supplyGone)) return unconfirmed("The station lost its supply during the check.", measured);

  const rose = socChange !== null && socChange >= SOC_MOVED_PERCENT;
  const fell = socChange !== null && socChange <= -SOC_MOVED_PERCENT;
  const flowing = currents.filter((amps) => amps >= THRESHOLDS.minChargingCurrentA).length;
  let charging: boolean;
  if (currents.length >= MIN_SWAP_READINGS) {
    if (flowing > 0 && flowing < currents.length) {
      return unconfirmed(`Current in slot ${watched} goes on and off.`, measured);
    }
    charging = flowing > 0;
    if (charging ? fell : rose) {
      return unconfirmed(`Current and charge level in slot ${watched} do not agree.`, measured);
    }
  } else if (rose) {
    charging = true;
  } else {
    // A level that stays flat for a minute is too weak to prove "not charging".
    return unconfirmed(`We cannot see the current in slot ${watched}.`, measured);
  }

  const facts = [
    measured.currentA === null ? null : `${measured.currentA} A`,
    socChange === null ? null : `charge level changed by ${socChange}%`,
  ].filter((fact) => fact !== null).join(", ");
  const seen = `Slot ${watched} ${charging ? "is charging" : "is not charging"} battery ${batteryId} (${facts})`;
  return charging === (answer === "charges")
    ? { outcome: "confirmed", measured, reason: `${seen}, as the partner said.` }
    : { outcome: "conflict", measured, reason: `${seen}, but the partner said the opposite.` };
}

/** A partner's answer, with the time the check was asked if we know it. */
export type DiagnosisAnswer = Extract<Observation, { readonly kind: "answer" }> & {
  /** From the check_requested event. Without it a swap answer stays unconfirmed. */
  readonly askedAtSimTime?: SimTime;
};

/** Confirms one swap answer in the light of all answers in the case. */
export function confirmInCase(
  answer: DiagnosisAnswer & { readonly checkId: SwapCheckId },
  answers: readonly DiagnosisAnswer[],
  history: readonly StationReading[],
  affectedSlots: readonly SlotNumber[],
): SwapConfirmation {
  const slot = answer.slot ?? affectedSlots[0];
  const asks = (checkIds: (id: CheckId) => boolean): SimTime[] =>
    answers.flatMap((a) =>
      checkIds(a.checkId) && a.observedAtSimTime <= answer.observedAtSimTime ? (a.askedAtSimTime ?? []) : [],
    );
  if (slot === undefined || answer.askedAtSimTime === undefined) {
    return { outcome: "unconfirmed", measured: null, reason: "We do not know when or where the check was done." };
  }
  return confirmSwapAnswer({
    checkId: answer.checkId,
    answer: answer.answer,
    history,
    slot,
    askedAt: Math.min(...asks((id) => id === answer.checkId)),
    now: answer.observedAtSimTime,
    // The suspect is the battery that was there before anyone swapped anything.
    suspectBatteryId: batteryAt(history, slot, Math.min(...asks(isSwapCheck))) ?? null,
  });
}
