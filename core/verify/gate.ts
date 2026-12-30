/**
 * The verification gate. It answers one question from live readings only: has
 * every slot under test really been charging, without a break, for 3 simulated
 * minutes? Missing, stale or odd readings are `unknown`, and unknown never passes.
 */
import {
  GATE_CONDITION_IDS,
  GATE_HOLD_SIM_MS,
  SLOT_NUMBERS,
  NO_ERROR_CODE,
  SOC_FULL_PERCENT,
  THRESHOLDS,
  type GateConditionId,
  type GateConditionResult,
  type GateConditionStatus,
  type GateMeasurement,
  type GateResult,
  type SimTime,
  type SlotNumber,
  type SlotReading,
  type StationReading,
} from "../types";

/**
 * Net rise needed over the window. Charge is shown in 0.1% steps, so one step
 * can be rounding alone; two steps cannot. A normal charge gains far more.
 */
export const MIN_SOC_RISE_PERCENT = 0.2;
/** A drop of one 0.1% step can be rounding. Anything bigger is a real fall. */
export const SOC_ROUNDING_PERCENT = 0.1;
/**
 * Share of the readings on the source's own schedule that must be there. A
 * loose connector is good half of the time, so a history with the bad half
 * left out has large holes even when no single gap is too long.
 */
export const MIN_READING_DENSITY = 0.8;
/** How far a gap may be from a whole number of steps, as a share of one step. */
export const SCHEDULE_TOLERANCE = 0.1;
/**
 * How often a station is read. When closing, the newest reading may be no older
 * than this. A source that reads at another pace needs this changed with it.
 */
export const READ_INTERVAL_SIM_MS = 5_000;
/** A fix gets this long to settle, for example for a hot charger to cool, before it can fail. */
export const SETTLE_SIM_MS = GATE_HOLD_SIM_MS;
/**
 * The gate stops here. If fresh readings showed something wrong, the fix has
 * failed; this ends cases that keep flapping. If they only went missing, we
 * cannot verify, which says nothing about the fix.
 */
export const VERIFY_LIMIT_SIM_MS = 10 * 60 * 1000;

const EPSILON = 1e-9;

export interface GateInput {
  /**
   * Unfiltered output of TelemetrySource.getReadingHistory. Never hand-picked
   * readings. Best since `verifyingSince`: an action seen only in readings that
   * are left out is forgotten.
   */
  readonly history: readonly StationReading[];
  readonly slots: readonly SlotNumber[];
  readonly verifyingSince: SimTime;
  readonly now: SimTime;
  /** Last time each slot was touched: battery moved, repair, reseat, vents. */
  readonly slotChangedAt?: Readonly<Partial<Record<SlotNumber, SimTime>>>;
  /**
   * The fault being fixed is the station being offline (C10). Then silence is
   * the fault itself: the fix has failed if nothing at all has come by the end
   * of the settle time, or if the station is silent at the limit.
   */
  readonly offlineIsTheFault?: boolean;
  /** The event log already shows something a person must do, so time cannot run out. */
  readonly waitingOnPerson?: boolean;
}

/** One reason the gate has not passed, ready to show on screen. */
export interface GateFailure {
  readonly conditionId: GateConditionId;
  /** Null when it concerns the whole station. */
  readonly slot: SlotNumber | null;
  readonly status: "fail" | "unknown";
  readonly measured: GateMeasurement;
  readonly unit: string | null;
  readonly message: string;
}

/** Something a person must do before the gate can pass. */
export interface GateAction {
  readonly slot: SlotNumber | null;
  readonly action:
    | "insert_battery"
    | "replace_full_battery"
    | "replace_unreadable_battery"
    | "retire_bad_battery"
    | "remove_retired_battery"
    | "make_safe"
    | "sign_off_hazard";
  /** The battery to act on, if it is known and matters. */
  readonly batteryId: string | null;
  readonly message: string;
}

/**
 * passed: close the case. failed: fresh readings show the fix did not work.
 * needs_action: a person must do something first. waiting: keep watching.
 * cannot_verify: time is up and too few readings came to tell either way.
 */
export type GateOutcome = "passed" | "failed" | "needs_action" | "waiting" | "cannot_verify";

export interface GateReport extends GateResult {
  readonly outcome: GateOutcome;
  readonly failures: readonly GateFailure[];
  readonly actions: readonly GateAction[];
  /** How long everything has been good without a break, up to the latest reading. */
  readonly heldSimMs: number;
  readonly requiredSimMs: number;
  /** Observation times that filled the window. */
  readonly readingTimes: readonly SimTime[];
  /** True if no reading with values in it is still fresh. */
  readonly silent: boolean;
}

interface Finding {
  readonly status: GateConditionStatus;
  readonly measured: GateMeasurement;
  readonly unit: string | null;
  readonly message: string;
}

type SlotCondition = Exclude<GateConditionId, "readings_fresh" | "supply_voltage_in_range" | "soc_rising">;

interface Sample {
  readonly reading: StationReading;
  /** When the oldest fact in this reading was observed, or null if any is missing. */
  readonly seenAt: SimTime | null;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function seconds(ms: number): number {
  return Math.floor(ms / 1000);
}

function socOf(slot: SlotReading): number | null {
  const soc = finite(slot.soc);
  return soc !== null && soc >= 0 && soc <= SOC_FULL_PERCENT ? soc : null;
}

function isFull(slot: SlotReading): boolean {
  const soc = socOf(slot);
  return slot.status === "full" || (soc !== null && soc >= SOC_FULL_PERCENT);
}

function isFresh(sample: Sample, floor: SimTime): boolean {
  const { seenAt, reading } = sample;
  return (
    seenAt !== null &&
    seenAt >= floor &&
    seenAt <= reading.readAt &&
    reading.readAt - seenAt <= THRESHOLDS.staleAfterMs &&
    reading.networkUp !== false
  );
}

function toSample(reading: StationReading, slots: readonly SlotNumber[]): Sample {
  const times = [reading.lastSeen, ...slots.map((slot) => reading.slots[slot].lastSeen)].map(finite);
  // An observation from after the reading is impossible, so it counts as missing.
  const known = times.filter((time) => time !== null && time <= reading.readAt) as SimTime[];
  return { reading, seenAt: known.length === times.length ? Math.min(...known) : null };
}

function checkSupply(reading: StationReading): Finding {
  const volts = finite(reading.supplyVoltage);
  const base = { measured: volts, unit: "V" };
  const range = `needs ${THRESHOLDS.supplyVoltageMinV}-${THRESHOLDS.supplyVoltageMaxV} V`;
  if (reading.supplyPresent === false) {
    return { ...base, status: "fail", message: `The station has no supply; ${range}.` };
  }
  if (volts === null || reading.supplyPresent === null) {
    return { ...base, status: "unknown", message: "Supply voltage is unknown." };
  }
  const ok = volts >= THRESHOLDS.supplyVoltageMinV && volts <= THRESHOLDS.supplyVoltageMaxV;
  return { ...base, status: ok ? "pass" : "fail", message: `Supply is ${round1(volts)} V; ${range}.` };
}

function checkSlot(slot: SlotReading, id: SlotCondition): Finding {
  const name = `Slot ${slot.slot}`;
  switch (id) {
    case "charging_current_above_threshold": {
      const amps = finite(slot.current);
      const base = { measured: amps, unit: "A" };
      if (amps === null) return { ...base, status: "unknown", message: `${name}: charging current is unknown.` };
      return {
        ...base,
        status: amps > THRESHOLDS.minChargingCurrentA ? "pass" : "fail",
        message: `${name}: ${round1(amps) === 0 ? "no current, 0" : `current is ${round1(amps)}`} A; needs more than ${THRESHOLDS.minChargingCurrentA} A.`,
      };
    }
    case "temperatures_normal": {
      const battery = finite(slot.batteryTemp);
      const charger = finite(slot.chargerTemp);
      const unit = "°C";
      if (charger !== null && charger > THRESHOLDS.chargerNormalMaxTempC) {
        return { status: "fail", measured: charger, unit,
          message: `${name}: charger is at ${round1(charger)} °C; limit is ${THRESHOLDS.chargerNormalMaxTempC} °C.` };
      }
      if (battery !== null && battery > THRESHOLDS.batteryNormalMaxTempC) {
        return { status: "fail", measured: battery, unit,
          message: `${name}: battery is at ${round1(battery)} °C; limit is ${THRESHOLDS.batteryNormalMaxTempC} °C.` };
      }
      if (battery === null || charger === null) {
        return { status: "unknown", measured: null, unit, message: `${name}: a temperature is unknown.` };
      }
      return { status: "pass", measured: Math.max(battery, charger), unit, message: `${name}: temperatures are normal.` };
    }
    case "no_active_error_code": {
      const base = { measured: slot.errorCode, unit: null };
      if (slot.errorCode !== null && slot.errorCode !== NO_ERROR_CODE) {
        return { ...base, status: "fail", message: `${name}: error code ${slot.errorCode} is active.` };
      }
      if (slot.status === "fault" || slot.status === "offline") {
        return { measured: slot.status, unit: null, status: "fail", message: `${name}: the slot reports "${slot.status}".` };
      }
      if (slot.errorCode === null) return { ...base, status: "unknown", message: `${name}: error code is unknown.` };
      return { ...base, status: "pass", message: `${name}: no error code.` };
    }
  }
}

/** Net rise with no real fall. A full battery fails: its charge cannot rise. */
function checkSocRising(samples: readonly Sample[], slot: SlotNumber, complete: boolean): Finding {
  const unit = "%";
  const readings = samples.map((sample) => sample.reading.slots[slot]);
  if (readings.some(isFull)) {
    return { status: "fail", measured: SOC_FULL_PERCENT, unit,
      message: `Slot ${slot}: the battery is full, so its charge cannot rise. Put in a battery that is not full.` };
  }
  const values = readings.map(socOf);
  let highest = -Infinity;
  for (const value of values) {
    if (value === null) continue;
    if (value < highest - SOC_ROUNDING_PERCENT - EPSILON) {
      return { status: "fail", measured: round1(value - highest), unit,
        message: `Slot ${slot}: charge fell by ${round1(highest - value)}%.` };
    }
    highest = Math.max(highest, value);
  }
  const first = values[0] ?? null;
  const last = values.at(-1) ?? null;
  if (first === null || last === null || values.includes(null)) {
    return { status: "unknown", measured: null, unit, message: `Slot ${slot}: state of charge is unknown.` };
  }
  const rise = round1(last - first);
  if (!complete) {
    return { status: "unknown", measured: rise, unit, message: `Slot ${slot}: charge is up ${rise}% so far.` };
  }
  return {
    status: rise >= MIN_SOC_RISE_PERCENT - EPSILON ? "pass" : "fail",
    measured: rise,
    unit,
    message: `Slot ${slot}: charge rose ${rise}%; needs at least ${MIN_SOC_RISE_PERCENT}%.`,
  };
}

/** Null when the observation times could be a full, unedited history. */
function scheduleProblem(times: readonly SimTime[]): string | null {
  const gaps = times.slice(1).map((time, i) => time - times[i]);
  if (gaps.length === 0) return null;
  const longest = Math.max(...gaps);
  if (longest > THRESHOLDS.gateMaxGapMs) return `There is a ${seconds(longest)} s gap between readings.`;
  const step = Math.min(...gaps);
  if (gaps.some((gap) => Math.abs(gap / step - Math.round(gap / step)) > SCHEDULE_TOLERANCE)) {
    return "Readings are not on a regular schedule, so a dropout could be hidden between them.";
  }
  const expected = Math.round((times[times.length - 1] - times[0]) / step) + 1;
  if (times.length < expected * MIN_READING_DENSITY) return "Too many readings are missing.";
  return null;
}

const SLOT_CONDITIONS = [
  "charging_current_above_threshold",
  "temperatures_normal",
  "no_active_error_code",
] as const satisfies readonly SlotCondition[];

function sampleIsGood(sample: Sample, slots: readonly SlotNumber[], floor: SimTime): boolean {
  return (
    isFresh(sample, floor) &&
    checkSupply(sample.reading).status === "pass" &&
    slots.every((number) => {
      const slot = sample.reading.slots[number];
      return (
        socOf(slot) !== null &&
        !isFull(slot) &&
        SLOT_CONDITIONS.every((id) => checkSlot(slot, id).status === "pass")
      );
    })
  );
}

/** Length of the unbroken good run that ends at the latest reading. */
function heldFor(samples: readonly Sample[], slots: readonly SlotNumber[], floor: SimTime): number {
  let newest: SimTime | null = null;
  let oldest: SimTime | null = null;
  for (const sample of [...samples].reverse()) {
    if (sample.seenAt === null || !sampleIsGood(sample, slots, floor)) break;
    if (oldest !== null && oldest - sample.seenAt > THRESHOLDS.gateMaxGapMs) break;
    newest ??= sample.seenAt;
    oldest = sample.seenAt;
  }
  return newest === null || oldest === null ? 0 : newest - oldest;
}

/** The latest time a tested slot was seen holding a different battery than before. */
function batteryChangedAt(readings: readonly StationReading[], slots: readonly SlotNumber[]): SimTime {
  let changed = -Infinity;
  for (const slot of slots) {
    let previous: string | null | undefined;
    for (const reading of readings) {
      // While offline the battery is only "last known", so it proves nothing.
      if (reading.slots[slot].soc === null && reading.slots[slot].status === null) continue;
      const id = reading.slots[slot].battery?.id ?? null;
      if (previous !== undefined && id !== previous) changed = Math.max(changed, reading.readAt);
      previous = id;
    }
  }
  return changed;
}

/** False when a reading says nothing about the battery in this slot: not if it is full, or even there. */
function showsBattery(slot: SlotReading): boolean {
  return slot.status !== null || socOf(slot) !== null;
}

function batteryAction(slot: SlotReading): GateAction | null {
  if (!showsBattery(slot)) return null;
  const batteryId = slot.battery?.id ?? null;
  if (isFull(slot)) {
    return { slot: slot.slot, action: "replace_full_battery", batteryId,
      message: `Slot ${slot.slot} holds a full battery. Put in a battery that is not full.` };
  }
  if (slot.battery === null) {
    return { slot: slot.slot, action: "insert_battery", batteryId,
      message: `Slot ${slot.slot} is empty. Put in a battery that is not full.` };
  }
  if (socOf(slot) === null) {
    return { slot: slot.slot, action: "replace_unreadable_battery", batteryId,
      message: `The charge of the battery in slot ${slot.slot} cannot be read. Put in another battery that is not full.` };
  }
  return null;
}

/**
 * What a person must do about the battery in a slot, from the newest reading
 * that says something about it. It stands until a newer one says otherwise:
 * a lost reading does not change the battery. A changed battery moves `floor`.
 */
function standingBatteryAction(samples: readonly Sample[], slot: SlotNumber, floor: SimTime): GateAction | null {
  const newest = samples.findLast(({ reading }) => {
    const seenAt = finite(reading.slots[slot].lastSeen);
    return (
      seenAt !== null && seenAt >= floor && seenAt <= reading.readAt &&
      reading.readAt - seenAt <= THRESHOLDS.staleAfterMs &&
      reading.networkUp !== false && showsBattery(reading.slots[slot])
    );
  });
  return newest === undefined ? null : batteryAction(newest.reading.slots[slot]);
}

/** True if the station or a slot under test sent nothing at all in this reading. */
function isBlank(reading: StationReading, slots: readonly SlotNumber[]): boolean {
  const none = (values: readonly unknown[]): boolean => values.every((value) => value === null || Number.isNaN(value));
  return (
    none([reading.supplyVoltage, reading.supplyPresent]) ||
    slots.some((number) => {
      const slot = reading.slots[number];
      return none([slot.current, slot.soc, slot.batteryTemp, slot.chargerTemp, slot.status, slot.errorCode]);
    })
  );
}

/**
 * True if a reading shows a fault that a different battery would not explain,
 * in facts that are fresh at `now`. Unknown is not a fault. Each slot is judged
 * on its own, so one silent slot cannot hide a fault in another.
 */
function showsFault(reading: StationReading, slots: readonly SlotNumber[], floor: SimTime, now: SimTime): boolean {
  const fresh = (lastSeen: SimTime | null): boolean => {
    const seenAt = finite(lastSeen);
    return seenAt !== null && seenAt >= floor && seenAt <= reading.readAt && now - seenAt <= THRESHOLDS.staleAfterMs;
  };
  if (reading.networkUp === false) return false;
  if (fresh(reading.lastSeen) && checkSupply(reading).status === "fail") return true;
  return slots.some((number) => {
    const slot = reading.slots[number];
    if (!fresh(slot.lastSeen)) return false;
    // No current proves a fault only if the battery is known to be able to take one.
    if (showsBattery(slot) && batteryAction(slot) === null) {
      return SLOT_CONDITIONS.some((id) => checkSlot(slot, id).status === "fail");
    }
    return (
      checkSlot(slot, "no_active_error_code").status === "fail" ||
      checkSlot(slot, "temperatures_normal").status === "fail"
    );
  });
}

/** The order in which reasons are shown: what the partner can see first. */
const SHOW_ORDER: readonly GateConditionId[] = [
  "charging_current_above_threshold",
  "supply_voltage_in_range",
  "no_active_error_code",
  "temperatures_normal",
  "soc_rising",
  "readings_fresh",
];

interface Found {
  readonly id: GateConditionId;
  readonly slot: SlotNumber | null;
  readonly finding: Finding;
}

/**
 * What the newest still-fresh reading shows to be wrong, for the seconds before
 * the first reading of this check arrives. Only failures: it can explain a
 * refusal, but it is never part of the watched time and so never helps to pass.
 */
function failuresBefore(readings: readonly StationReading[], slots: readonly SlotNumber[], now: SimTime): Found[] {
  const newest = readings.at(-1);
  if (newest === undefined) return [];
  const sample = toSample(newest, slots);
  if (sample.seenAt === null || now - sample.seenAt > THRESHOLDS.staleAfterMs || !isFresh(sample, -Infinity)) return [];
  const found: Found[] = [
    { id: "supply_voltage_in_range", slot: null, finding: checkSupply(newest) },
    ...slots.flatMap((slot): Found[] => [
      ...SLOT_CONDITIONS.map((id) => ({ id, slot, finding: checkSlot(newest.slots[slot], id) })),
      { id: "soc_rising", slot, finding: checkSocRising([sample], slot, false) },
    ]),
  ];
  return found
    .filter(({ finding }) => finding.status === "fail")
    .map(({ id, slot, finding }) => ({
      id, slot, finding: { ...finding, message: `${finding.message} Read just before this check began.` },
    }));
}

/**
 * Slots that are not under test but were over a hazard limit in a reading that
 * is still fresh. Nothing at the station may close then. A hot slot that goes
 * silent stays hot until its last reading is stale.
 */
function hotElsewhere(readings: readonly StationReading[], slots: readonly SlotNumber[], now: SimTime): Found[] {
  return SLOT_NUMBERS.filter((slot) => !slots.includes(slot)).flatMap((number): Found[] => {
    for (const reading of [...readings].reverse()) {
      const slot = reading.slots[number];
      const seenAt = finite(slot.lastSeen);
      if (now - reading.readAt > THRESHOLDS.staleAfterMs) break;
      if (seenAt === null || seenAt > reading.readAt || now - seenAt > THRESHOLDS.staleAfterMs) continue;
      const battery = finite(slot.batteryTemp);
      const charger = finite(slot.chargerTemp);
      const hot = (what: string, temp: number, limit: number): Found[] => [
        { id: "temperatures_normal", slot: number,
          finding: { status: "fail", measured: temp, unit: "°C",
            message: `Slot ${number}: ${what} is at ${round1(temp)} °C; the hazard limit is ${limit} °C.` } },
      ];
      if (battery !== null && battery >= THRESHOLDS.batteryHazardTempC) {
        return hot("battery", battery, THRESHOLDS.batteryHazardTempC);
      }
      if (charger !== null && charger >= THRESHOLDS.chargerCriticalTempC) {
        return hot("charger", charger, THRESHOLDS.chargerCriticalTempC);
      }
    }
    return [];
  });
}

const RANK: Readonly<Record<GateConditionStatus, number>> = { fail: 2, unknown: 1, pass: 0 };

/** For a passing condition, the reading closest to failing. */
function closest(id: GateConditionId, findings: readonly Finding[]): Finding {
  const number = (finding: Finding): number =>
    typeof finding.measured === "number" ? finding.measured : 0;
  const nominal = (THRESHOLDS.supplyVoltageMinV + THRESHOLDS.supplyVoltageMaxV) / 2;
  const risk = (finding: Finding): number => {
    if (id === "temperatures_normal") return number(finding);
    if (id === "supply_voltage_in_range") return Math.abs(number(finding) - nominal);
    return -number(finding);
  };
  return findings.reduce((worst, next) => (risk(next) > risk(worst) ? next : worst));
}

/** Combines one condition over the window: the latest failure wins, then the latest unknown. */
function overWindow(id: GateConditionId, findings: readonly Finding[], complete: boolean): Finding {
  const bad =
    findings.findLast((finding) => finding.status === "fail") ??
    findings.findLast((finding) => finding.status === "unknown");
  if (bad !== undefined) return bad;
  const good = closest(id, findings);
  return complete ? good : { ...good, status: "unknown", message: `${good.message} Good so far.` };
}

/**
 * Failures before unknowns, then by what matters most to the partner, then by
 * slot. While readings are missing, that comes first: it explains every unknown.
 */
function inShowOrder(found: readonly Found[], waitingForReadings: boolean): Found[] {
  const first = (item: Found): number => (waitingForReadings && item.id === "readings_fresh" ? 0 : 1);
  return [...found].sort(
    (a, b) =>
      RANK[b.finding.status] - RANK[a.finding.status] ||
      first(a) - first(b) ||
      SHOW_ORDER.indexOf(a.id) - SHOW_ORDER.indexOf(b.id) ||
      (a.slot ?? 0) - (b.slot ?? 0),
  );
}

export function evaluateGate(input: GateInput): GateReport {
  const { now, verifyingSince } = input;
  const slots = [...new Set(input.slots)].sort((a, b) => a - b);
  const readings = input.history
    .filter((reading) => Number.isFinite(reading.readAt) && reading.readAt <= now)
    .sort((a, b) => a.readAt - b.readAt);
  const floor = Math.max(
    verifyingSince,
    ...slots.map((slot) => input.slotChangedAt?.[slot] ?? -Infinity),
    batteryChangedAt(readings, slots),
  );
  const usable = readings.filter((r) => r.readAt >= floor).map((r) => toSample(r, slots));
  const latest = usable.at(-1);

  // The latest stretch of at least 3 minutes, or everything since the floor if shorter.
  const start =
    latest === undefined
      ? floor
      : (usable.findLast((s) => latest.reading.readAt - s.reading.readAt >= GATE_HOLD_SIM_MS)?.reading
          .readAt ?? floor);
  const watched = usable.filter((sample) => sample.reading.readAt >= start);
  const times = [
    ...new Set(watched.flatMap((s) => (s.seenAt !== null && isFresh(s, floor) ? [s.seenAt] : []))),
  ].sort((a, b) => a - b);
  const firstTime = times.at(0) ?? null;
  const lastTime = times.at(-1) ?? null;
  const span = firstTime === null || lastTime === null ? 0 : lastTime - firstTime;

  const lastWithValues = usable.reduce<SimTime | null>(
    (newest, s) =>
      s.seenAt !== null && isFresh(s, floor) && !isBlank(s.reading, slots) ? Math.max(newest ?? s.seenAt, s.seenAt) : newest,
    null,
  );
  const silent = lastWithValues === null || now - lastWithValues > THRESHOLDS.staleAfterMs;
  const stillOffline = input.offlineIsTheFault === true && lastWithValues === null;
  const waitingForReadings =
    latest === undefined || !isFresh(latest, floor) || isBlank(latest.reading, slots) ||
    lastWithValues === null || now - lastWithValues > READ_INTERVAL_SIM_MS;

  const freshness = ((): Finding => {
    const finding = (status: GateConditionStatus, message: string): Finding => ({
      status, message, measured: seconds(span), unit: "s",
    });
    if (slots.length === 0) return finding("unknown", "No slot is under test.");
    if (new Set(readings.map((r) => r.stationId)).size > 1) {
      return finding("unknown", "Readings from more than one station are mixed.");
    }
    if (stillOffline) return finding("unknown", "The station is still offline: no readings since this check began.");
    if (lastWithValues === null) return finding("unknown", "Waiting for readings: none have come since this check began.");
    if (waitingForReadings) {
      return finding("unknown", `Waiting for readings: the last complete one was ${seconds(now - lastWithValues)} s ago.`);
    }
    if (watched.some((sample) => !isFresh(sample, floor))) {
      return finding("unknown", "Some readings are missing or too old.");
    }
    const problem = scheduleProblem(times);
    if (problem !== null) return finding("unknown", problem);
    if (span < GATE_HOLD_SIM_MS) {
      return finding("unknown", `${seconds(span)} s of ${seconds(GATE_HOLD_SIM_MS)} s watched so far.`);
    }
    if (times.length < THRESHOLDS.minGateReadings) {
      return finding("unknown", `Only ${times.length} readings; needs ${THRESHOLDS.minGateReadings}.`);
    }
    return finding("pass", `Fresh readings for ${seconds(span)} s.`);
  })();
  const complete = freshness.status === "pass";

  const found: Found[] = [
    { id: "readings_fresh", slot: null, finding: freshness },
  ];
  if (watched.length > 0) {
    found.push({
      id: "supply_voltage_in_range",
      slot: null,
      finding: overWindow("supply_voltage_in_range", watched.map((s) => checkSupply(s.reading)), complete),
    });
    for (const slot of slots) {
      for (const id of SLOT_CONDITIONS) {
        const findings = watched.map((s) => checkSlot(s.reading.slots[slot], id));
        found.push({ id, slot, finding: overWindow(id, findings, complete) });
      }
      found.push({ id: "soc_rising", slot, finding: checkSocRising(watched, slot, complete) });
    }
  }

  if (times.length === 0) found.push(...failuresBefore(readings, slots, now));
  const hot = hotElsewhere(readings, slots, now);
  found.push(...hot);

  const condition = (id: GateConditionId): GateConditionResult => {
    const mine = found.filter((item) => item.id === id).map((item) => item.finding);
    if (mine.length === 0) {
      return { id, status: "unknown", measured: null, unit: null, detail: "No readings yet." };
    }
    const worst = Math.max(...mine.map((finding) => RANK[finding.status]));
    const chosen = closest(id, mine.filter((finding) => RANK[finding.status] === worst));
    return { id, status: chosen.status, measured: chosen.measured, unit: chosen.unit, detail: chosen.message };
  };
  const conditions: Record<GateConditionId, GateConditionResult> = {
    readings_fresh: condition("readings_fresh"),
    supply_voltage_in_range: condition("supply_voltage_in_range"),
    charging_current_above_threshold: condition("charging_current_above_threshold"),
    soc_rising: condition("soc_rising"),
    temperatures_normal: condition("temperatures_normal"),
    no_active_error_code: condition("no_active_error_code"),
  };

  const passed = GATE_CONDITION_IDS.every((id) => conditions[id].status === "pass");
  const actions: GateAction[] = [
    ...hot.map(({ slot }): GateAction => ({
      slot, action: "make_safe", batteryId: null,
      message: `Slot ${slot} is dangerously hot. Keep away and do not touch it; a technician must make it safe.`,
    })),
    ...slots.flatMap((slot) => standingBatteryAction(usable, slot, floor) ?? []),
  ];

  const elapsed = now - floor;
  let outcome: GateOutcome = "waiting";
  if (passed) outcome = "passed";
  else if (latest !== undefined && elapsed >= SETTLE_SIM_MS && showsFault(latest.reading, slots, floor, now)) outcome = "failed";
  else if (stillOffline && elapsed >= SETTLE_SIM_MS) outcome = "failed";
  else if (actions.length > 0) outcome = "needs_action";
  else if (input.waitingOnPerson === true) outcome = "waiting";
  else if (elapsed >= VERIFY_LIMIT_SIM_MS) {
    const wentWrong =
      watched.some(({ reading }) => showsFault(reading, slots, floor, reading.readAt)) ||
      // A full battery also fails this condition, but that is no fault of the station.
      found.some(({ id, slot, finding }) =>
        id === "soc_rising" && slot !== null && finding.status === "fail" &&
        !watched.some(({ reading }) => batteryAction(reading.slots[slot]) !== null));
    const failed = silent ? input.offlineIsTheFault === true : wentWrong;
    outcome = failed ? "failed" : "cannot_verify";
  }

  return {
    passed,
    conditions,
    evaluatedAtSimTime: now,
    windowStartSimTime: firstTime,
    windowEndSimTime: lastTime,
    slots,
    outcome,
    failures: inShowOrder(found, waitingForReadings).flatMap(({ id, slot, finding }): GateFailure[] =>
      finding.status === "pass"
        ? []
        : [{ conditionId: id, slot, status: finding.status, measured: finding.measured,
            unit: finding.unit, message: finding.message }],
    ),
    actions,
    heldSimMs: heldFor(usable, slots, floor),
    requiredSimMs: GATE_HOLD_SIM_MS,
    readingTimes: times,
    silent,
  };
}

/** The plain GateResult, without the screen extras, for the event log. */
export function toGateResult(report: GateReport): GateResult {
  const { passed, conditions, evaluatedAtSimTime, windowStartSimTime, windowEndSimTime, slots } = report;
  return { passed, conditions, evaluatedAtSimTime, windowStartSimTime, windowEndSimTime, slots };
}
