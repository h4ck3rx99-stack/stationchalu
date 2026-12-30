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
   * Readings older than RECENT_WINDOW_MS are ignored here, but pass everything
   * since the first swap check was asked: `rank` compares swap answers with it.
   */
  readonly history?: readonly StationReading[];
  readonly affectedSlots: readonly SlotNumber[];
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
  if (!arriving) return features;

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
  const fresh = SLOT_NUMBERS.flatMap((slot) => freshSlot(reading, slot) ?? []);
  const affected = fresh.filter(
    (slot) => input.affectedSlots.includes(slot.slot) || slotLooksAffected(slot) === true,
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
    input.affectedSlots.length > 0
      ? fresh.find((slot) => input.affectedSlots.includes(slot.slot))
      : affected[0];
  if (focus === undefined) return features;
  const name = `Slot ${focus.slot}`;

  if (supply !== "absent") {
    const current = known(focus.current);
    if (current !== null && canShowCharging(focus)) {
      const value = isIntermittent(readings, focus.slot) ? "intermittent"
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

  const chargerTemp = known(focus.chargerTemp);
  if (chargerTemp !== null) {
    const value = chargerTemp >= THRESHOLDS.chargerOverheatTempC ? "overheated"
      : chargerTemp > THRESHOLDS.chargerNormalMaxTempC ? "warm" : "normal";
    add("chargerTemp", [value], "chargerTemp", chargerTemp, focus.slot, focus.lastSeen,
      `${name} charger temperature is ${value}.`);
  }

  const batteryTemp = known(focus.batteryTemp);
  if (batteryTemp !== null) {
    const value = batteryTemp >= THRESHOLDS.batteryHazardTempC ? "hazard"
      : batteryTemp > THRESHOLDS.batteryNormalMaxTempC ? "hot" : "normal";
    add("batteryTemp", [value], "batteryTemp", batteryTemp, focus.slot, focus.lastSeen,
      `${name} battery temperature is ${value === "hazard" ? "over the hazard limit" : value}.`);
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
