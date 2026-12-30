/**
 * Turns raw readings into a few discrete features.
 *
 * Unknown (null or stale) readings produce no feature at all, so they carry
 * no evidence for or against any cause. The one exception is `link`: missing
 * readings are themselves the sign of an offline station (C10).
 *
 * One fact must not be counted twice. Correlated signals, and what we use:
 * - slot `status` repeats `current` and `errorCode`: `status` is not a feature.
 * - `soc` not rising repeats `current`: `soc` is used only to skip full batteries.
 * - supply absent makes every slot dead: spread, current, voltage and error are
 *   then consequences of it and are skipped.
 * - `networkUp` and freshness describe the same link: they form one feature.
 * - partner checks that repeat a sensor: see `supersededChecks`.
 */
import {
  CHECK_IDS,
  NO_ERROR_CODE,
  SLOT_NUMBERS,
  SOC_FULL_PERCENT,
  THRESHOLDS,
  type CheckId,
  type Observation,
  type SimTime,
  type SlotNumber,
  type SlotReading,
  type StationReading,
} from "../types";
import { isModelledAnswer, type FeatureId } from "./likelihoods";

/** Our assumption: below this the supply is gone, not just low. */
export const SUPPLY_ABSENT_BELOW_V = 50;
/** Our assumption: less current than this is sensor noise. */
export const CURRENT_NOISE_A = 0.1;
/** Our assumption: a healthy slot charges well above this. */
export const TRICKLE_MAX_A = 1;
/** Our assumption: less than this means nothing is seen at the battery terminals. */
export const BATTERY_ZERO_BELOW_V = 5;
/** Our assumption, for a 48 V class battery: below this it is deeply discharged. */
export const BATTERY_VERY_LOW_BELOW_V = 40;
/** Our assumption: this many slots or more points to a shared cause. */
export const MANY_SLOTS = 4;
/**
 * Our assumption: only the last 3 simulated minutes of history count. The gate
 * accepts a supply that has been good for that long, so an older dip should
 * not count against it here either.
 */
export const RECENT_WINDOW_MS = 180_000;
/** On-off changes needed before we call the current intermittent. */
export const INTERMITTENT_CHANGES = 2;

export interface Feature {
  readonly id: FeatureId;
  /** Values that remain possible. Usually one. */
  readonly values: readonly string[];
  readonly observation: Observation;
  readonly summary: string;
}

export interface FeatureInput {
  readonly reading: StationReading | null;
  /**
   * Past readings, any order. Used for unstable supply and on-off current.
   * Must reach back to before the first swap check was asked, if there was one.
   * For supply dips only the last RECENT_WINDOW_MS counts.
   */
  readonly history?: readonly StationReading[];
  readonly affectedSlots: readonly SlotNumber[];
  /**
   * When the first battery swap was asked for. From then on the affected slots
   * may hold another battery, so their symptoms come from before this time.
   */
  readonly swapsBeganAt?: SimTime;
}

export function isFresh(lastSeen: SimTime | null, readAt: SimTime): boolean {
  return lastSeen !== null && readAt - lastSeen <= THRESHOLDS.staleAfterMs;
}

export function known(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null;
}

function freshSlot(reading: StationReading, slot: SlotNumber): SlotReading | null {
  const slotReading = reading.slots[slot];
  return isFresh(slotReading.lastSeen, reading.readAt) ? slotReading : null;
}

/** False when every measured value is missing. A battery's id is a record, not a measurement. */
function hasValues(source: StationReading | SlotReading): boolean {
  const measured =
    "slots" in source
      ? [source.supplyVoltage, source.supplyPresent, source.networkUp]
      : [source.voltage, source.current, source.soc, source.batteryTemp, source.chargerTemp,
          source.status, source.errorCode];
  return measured.some((value) => value !== null && !Number.isNaN(value));
}

/** A full battery draws no current, and an empty slot has nothing to charge. */
function canShowCharging(slot: SlotReading): boolean {
  const soc = known(slot.soc) ?? known(slot.battery?.soc ?? null);
  const empty = slot.battery === null && soc === null;
  return !empty && slot.status !== "full" && (soc === null || soc < SOC_FULL_PERCENT);
}

function slotLooksAffected(slot: SlotReading): boolean | null {
  const chargerTemp = known(slot.chargerTemp);
  const batteryTemp = known(slot.batteryTemp);
  if (slot.errorCode !== null && slot.errorCode !== NO_ERROR_CODE) return true;
  if (chargerTemp !== null && chargerTemp >= THRESHOLDS.chargerOverheatTempC) return true;
  if (batteryTemp !== null && batteryTemp >= THRESHOLDS.batteryHazardTempC) return true;
  const current = known(slot.current);
  if (current === null || !canShowCharging(slot)) return null;
  return current < THRESHOLDS.minChargingCurrentA;
}

type SupplyState = "absent" | "out_of_range" | "in_range" | "present";

export function supplyState(reading: StationReading): SupplyState | null {
  if (!isFresh(reading.lastSeen, reading.readAt)) return null;
  const volts = known(reading.supplyVoltage);
  if (reading.supplyPresent === false) return "absent";
  if (volts === null) return reading.supplyPresent === true ? "present" : null;
  if (volts < SUPPLY_ABSENT_BELOW_V) return "absent";
  return volts < THRESHOLDS.supplyVoltageMinV || volts > THRESHOLDS.supplyVoltageMaxV
    ? "out_of_range"
    : "in_range";
}

/** Recent history up to and including the current reading, oldest first, one per time. */
function timeline(reading: StationReading, history: readonly StationReading[]): StationReading[] {
  const byTime = new Map<SimTime, StationReading>();
  const oldest = reading.readAt - RECENT_WINDOW_MS;
  for (const past of history) {
    if (past.readAt >= oldest && past.readAt < reading.readAt) byTime.set(past.readAt, past);
  }
  byTime.set(reading.readAt, reading);
  return [...byTime.values()].sort((a, b) => a.readAt - b.readAt);
}

function isIntermittent(readings: readonly StationReading[], slot: SlotNumber): boolean {
  let changes = 0;
  let previous: boolean | null = null;
  for (const reading of readings) {
    const sample = freshSlot(reading, slot);
    const current = sample === null ? null : known(sample.current);
    // A supply dip stops every slot, so it says nothing about one connector.
    if (sample === null || current === null || !canShowCharging(sample)) continue;
    if (supplyState(reading) === "absent") continue;
    const flowing = current >= THRESHOLDS.minChargingCurrentA;
    if (previous !== null && flowing !== previous) changes += 1;
    previous = flowing;
  }
  return changes >= INTERMITTENT_CHANGES;
}

interface Symptom {
  readonly slot: SlotReading;
  /** The reading it came from. */
  readonly from: StationReading;
}

/**
 * What the affected slots showed before the first swap: for each, the last
 * fresh sample. A sample taken with no supply is skipped, since it shows the
 * power cut and not the slot.
 */
function symptomsBefore(
  readings: readonly StationReading[],
  affectedSlots: readonly SlotNumber[],
  time: SimTime,
): ReadonlyMap<SlotNumber, Symptom> {
  const found = new Map<SlotNumber, Symptom>();
  const earlier = readings
    .filter((past) => past.readAt <= time && supplyState(past) !== "absent")
    .sort((a, b) => a.readAt - b.readAt);
  for (const from of earlier) {
    for (const number of SLOT_NUMBERS) {
      const slot = freshSlot(from, number);
      if (slot !== null && hasValues(slot)) found.set(number, { slot, from });
    }
  }
  for (const [number, { slot }] of found) {
    const wanted =
      affectedSlots.length > 0 ? affectedSlots.includes(number) : slotLooksAffected(slot) === true;
    if (!wanted) found.delete(number);
  }
  return found;
}

/** The hottest known value. Swapping batteries must never hide a heat problem. */
function hottest(
  samples: readonly (SlotReading | null)[],
  field: "batteryTemp" | "chargerTemp",
): { value: number; slot: SlotReading } | null {
  let best: { value: number; slot: SlotReading } | null = null;
  for (const slot of samples) {
    const value = slot === null ? null : known(slot[field]);
    if (slot !== null && value !== null && (best === null || value > best.value)) best = { value, slot };
  }
  return best;
}

export function extractFeatures(input: FeatureInput): Feature[] {
  const { reading } = input;
  if (reading === null) return [];
  const features: Feature[] = [];
  const readings = timeline(reading, input.history ?? []);

  const add = (
    id: FeatureId,
    values: readonly string[],
    field: Extract<Observation, { kind: "reading" }>["field"],
    value: number | boolean | string | null,
    slot: SlotNumber | null,
    seenAt: SimTime | null,
    summary: string,
  ): void => {
    features.push({
      id,
      values,
      summary,
      observation: {
        kind: "reading",
        stationId: reading.stationId,
        slot,
        field,
        value,
        observedAtSimTime: seenAt ?? reading.readAt,
      },
    });
  };

  // link
  const sources = [reading, ...SLOT_NUMBERS.map((slot) => reading.slots[slot])];
  const latest = (from: readonly (StationReading | SlotReading)[]): SimTime | null => {
    const times = from.map((source) => source.lastSeen).filter((seen) => seen !== null);
    return times.length > 0 ? Math.max(...times) : null;
  };
  const latestSeen = latest(sources.filter(hasValues));
  const arriving = isFresh(latestSeen, reading.readAt);
  if (arriving && reading.networkUp !== false) {
    add("link", ["ok"], "lastSeen", latestSeen, null, null, "Readings are arriving.");
  } else if (reading.networkUp === false) {
    add("link", ["down"], "networkUp", false, null, null, "The network link is down.");
  } else if (isFresh(latest(sources), reading.readAt)) {
    // Seen moments ago, but every value is missing: the first seconds of an
    // outage. Reported through networkUp, since lastSeen alone looks healthy.
    add("link", ["down"], "networkUp", null, null, null, "The station has stopped sending values.");
  } else {
    add("link", ["down"], "lastSeen", latestSeen, null, null, "No fresh readings from the station.");
  }

  const { affectedSlots, swapsBeganAt } = input;
  const swapping = swapsBeganAt !== undefined && swapsBeganAt <= reading.readAt;
  const before = swapping
    ? symptomsBefore([...(input.history ?? []), reading], affectedSlots, swapsBeganAt)
    : new Map<SlotNumber, Symptom>();
  if (!arriving && before.size === 0) return features;

  // supply
  const supply = supplyState(reading);
  if (supply === "absent") {
    const byFlag = reading.supplyPresent === false;
    add("supply", ["absent"], byFlag ? "supplyPresent" : "supplyVoltage",
      byFlag ? false : reading.supplyVoltage, null, reading.lastSeen, "The station has no supply.");
  } else if (supply === "present") {
    add("supply", ["out_of_range", "in_range"], "supplyPresent", true, null, reading.lastSeen,
      "Supply is present; its voltage is unknown.");
  } else if (supply !== null) {
    const unstable = readings.some((past) => supplyState(past) === "out_of_range");
    const bad = supply === "out_of_range" || unstable;
    add("supply", [bad ? "out_of_range" : "in_range"], "supplyVoltage", reading.supplyVoltage, null,
      reading.lastSeen,
      supply === "out_of_range" ? "Supply voltage is outside the normal range."
        : unstable ? "Supply voltage went outside the normal range recently."
          : "Supply voltage is normal.");
  }

  // spread
  // After a swap, an affected slot is judged by what it showed before. If we do
  // not know that, it stays unknown: the live reading may be of another battery.
  const suspects = new Set([...before.values()].flatMap(({ slot }) => slot.battery?.id ?? []));
  const fresh = SLOT_NUMBERS.flatMap((slot) => {
    if (before.has(slot)) return before.get(slot)?.slot ?? [];
    return swapping && affectedSlots.includes(slot) ? [] : (freshSlot(reading, slot) ?? []);
  });
  // A slot that was given the suspect battery is not a second fault.
  const hasSuspect = (slot: SlotReading): boolean =>
    !before.has(slot.slot) && slot.battery !== null && suspects.has(slot.battery.id);
  const affected = fresh.filter(
    (slot) => affectedSlots.includes(slot.slot) || (slotLooksAffected(slot) === true && !hasSuspect(slot)),
  );
  const healthy = fresh.filter(
    (slot) => !affected.includes(slot) && slotLooksAffected(slot) === false,
  );
  // "Only a few" needs at least one slot known to be working; "many" does not.
  if (supply !== "absent" && affected.length > 0 && (affected.length >= MANY_SLOTS || healthy.length > 0)) {
    const value = affected.length >= MANY_SLOTS ? "many" : affected.length > 1 ? "few" : "one";
    add("spread", [value], "current", affected.length, null, null,
      `Slots affected: ${affected.length}.`);
  }

  // One slot stands for the case: the lowest reported slot with fresh readings,
  // or, if none was reported, the lowest that looks affected.
  const focus =
    affectedSlots.length > 0
      ? fresh.find((slot) => affectedSlots.includes(slot.slot))
      : (fresh.find((slot) => before.has(slot.slot)) ?? affected[0]);
  if (focus === undefined) return features;
  const name = `Slot ${focus.slot}`;
  const symptom = before.get(focus.slot);
  const focusReadings =
    symptom === undefined ? readings : timeline(symptom.from, input.history ?? []);

  if (supply !== "absent") {
    const current = known(focus.current);
    if (current !== null && canShowCharging(focus)) {
      const value = isIntermittent(focusReadings, focus.slot) ? "intermittent"
        : current < CURRENT_NOISE_A ? "none"
          : current < TRICKLE_MAX_A ? "trickle" : "normal";
      const text = { intermittent: "current drops in and out", none: "has no charging current",
        trickle: "has only a tiny current", normal: "is charging normally" }[value];
      add("current", [value], "current", current, focus.slot, focus.lastSeen, `${name} ${text}.`);
    }

    const volts = known(focus.voltage);
    if (volts !== null && canShowCharging(focus)) {
      const value = volts < BATTERY_ZERO_BELOW_V ? "zero"
        : volts < BATTERY_VERY_LOW_BELOW_V ? "very_low" : "normal";
      const text = { zero: "shows no battery voltage", very_low: "has a very low battery voltage",
        normal: "has a normal battery voltage" }[value];
      add("batteryVoltage", [value], "voltage", volts, focus.slot, focus.lastSeen, `${name} ${text}.`);
    }

    if (focus.errorCode !== null) {
      const none = focus.errorCode === NO_ERROR_CODE;
      add("error", [none ? "none" : "present"], "errorCode", focus.errorCode, focus.slot,
        focus.lastSeen, none ? `${name} reports no error.` : `${name} reports an error code.`);
    }
  }

  // Heat stays live: the slot before and now, and the suspect battery wherever it is.
  const live = freshSlot(reading, focus.slot);
  const suspectNow = SLOT_NUMBERS.map((slot) => freshSlot(reading, slot)).filter(
    (slot) => slot !== null && hasSuspect(slot),
  );
  const charger = hottest([focus, live], "chargerTemp");
  if (charger !== null) {
    const { value: chargerTemp, slot } = charger;
    const value = chargerTemp >= THRESHOLDS.chargerOverheatTempC ? "overheated"
      : chargerTemp > THRESHOLDS.chargerNormalMaxTempC ? "warm" : "normal";
    add("chargerTemp", [value], "chargerTemp", chargerTemp, slot.slot, slot.lastSeen,
      `${name} charger temperature is ${value}.`);
  }

  const battery = hottest([focus, live, ...suspectNow], "batteryTemp");
  if (battery !== null) {
    const { value: batteryTemp, slot } = battery;
    const value = batteryTemp >= THRESHOLDS.batteryHazardTempC ? "hazard"
      : batteryTemp > THRESHOLDS.batteryNormalMaxTempC ? "hot" : "normal";
    add("batteryTemp", [value], "batteryTemp", batteryTemp, slot.slot, slot.lastSeen,
      `Slot ${slot.slot} battery temperature is ${value === "hazard" ? "over the hazard limit" : value}.`);
  }

  return features;
}

/**
 * Checks whose answer would only repeat a fact we already hold. Their answers
 * are shown but not counted, and they are not worth asking.
 */
export function supersededChecks(observations: readonly Observation[]): ReadonlySet<CheckId> {
  let supplyGone = false;
  let linkOk = false;
  let hasCurrent = false;
  let hasError = false;
  let hasDisplay = false;
  for (const seen of observations) {
    if (seen.kind === "answer") {
      hasDisplay ||= seen.checkId === "read_display_code" && isModelledAnswer(seen.checkId, seen.answer);
      continue;
    }
    if (seen.field === "supplyPresent" && seen.value === false) supplyGone = true;
    if (seen.field === "supplyVoltage" && typeof seen.value === "number" && seen.value < SUPPLY_ABSENT_BELOW_V) {
      supplyGone = true;
    }
    if (seen.field === "lastSeen" && typeof seen.value === "number") {
      linkOk = isFresh(seen.value, seen.observedAtSimTime);
    }
    if (seen.slot !== null && seen.field === "current" && seen.value !== null) hasCurrent = true;
    if (seen.slot !== null && seen.field === "errorCode" && seen.value !== null) hasError = true;
  }
  return new Set(
    CHECK_IDS.filter((id) => {
      if (id === "look_slot_light") return supplyGone || hasCurrent || hasError || hasDisplay;
      if (id === "read_display_code") return supplyGone || hasError;
      if (id === "check_router_light") return linkOk;
      return false;
    }),
  );
}
