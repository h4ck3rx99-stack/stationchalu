/**
 * Whether a slot that a technician signed off while it was hot is really
 * cooling. Only that excuses a temperature over a hazard limit: time alone, or
 * the word of anyone, does not.
 */
import { SIM_READ_GRID_MS } from "../../core/sim";
import { NO_ERROR_CODE, THRESHOLDS, type SimTime, type SlotNumber, type SlotReading } from "../../core/types";
import type { World } from "./world";

/** Our assumption: over 15 s a cooling slot drops by more than sensor noise, which is under 1 degree. */
const COMPARE_READINGS = 3;
const REAL_DROP_C = 1;
/** Far longer than any real cooling below a limit. */
const LONGEST_COOLING_MS = 10 * 60_000;

const LIMITS = { batteryTemp: THRESHOLDS.batteryHazardTempC, chargerTemp: THRESHOLDS.chargerCriticalTempC } as const;
type Field = keyof typeof LIMITS;
const FIELDS = Object.keys(LIMITS) as Field[];

const isHot = (slot: SlotReading, field: Field): boolean => (slot[field] ?? -Infinity) >= LIMITS[field];

/** Every one of these temperatures is known, below the one before, and well below the one 15 s earlier. */
function keepsFalling(temps: readonly (number | null)[]): boolean {
  return temps.every((temp, index) => {
    if (temp === null) return false;
    if (index < COMPARE_READINGS) return true;
    const last = temps[index - 1];
    const earlier = temps[index - COMPARE_READINGS];
    return last !== null && earlier !== null && temp < last && temp <= earlier - REAL_DROP_C;
  });
}

function lastSignOff(world: World, slot: SlotNumber): SimTime | null {
  // The log, not the hazard status, says when that was: the status is lost on reopening.
  const event = world.events.findLast(
    (each) =>
      each.type === "technician_sign_off" && (world.findCase(each.caseId)?.plan.slots.includes(slot) ?? false),
  );
  return event?.simTime ?? null;
}

/**
 * True only if the slot was signed off while it was this hot, and since then it
 * has held the same battery, shown no new error and fallen in every reading.
 */
export async function isCoolingAfterSignOff(world: World, slot: SlotNumber): Promise<boolean> {
  const signedOff = lastSignOff(world, slot);
  if (signedOff === null || world.now - signedOff > LONGEST_COOLING_MS) return false;
  const then = (await world.readingAt(signedOff)).slots[slot];
  const now = (await world.reading()).slots[slot];

  const from = Math.floor(signedOff / SIM_READ_GRID_MS) * SIM_READ_GRID_MS - COMPARE_READINGS * SIM_READ_GRID_MS;
  const tick = Math.floor(world.now / SIM_READ_GRID_MS) * SIM_READ_GRID_MS;
  // The reading taken now stands for the regular one of this moment.
  const samples = [...(await world.history(from, tick - 1)).map((reading) => reading.slots[slot]), now];
  if (samples.length <= COMPARE_READINGS) return false;

  const battery = then.battery?.id;
  if (battery === undefined || samples.some((sample) => sample.battery?.id !== battery)) return false;
  const newError = (sample: SlotReading): boolean =>
    sample.errorCode === null || (sample.errorCode !== NO_ERROR_CODE && sample.errorCode !== then.errorCode);
  if (samples.slice(COMPARE_READINGS).some(newError)) return false;

  return FIELDS.filter((field) => isHot(now, field)).every(
    (field) => isHot(then, field) && keepsFalling(samples.map((sample) => sample[field])),
  );
}

/**
 * The temperatures of a slot that says nothing now, as they were in the last
 * reading that did. Silence does not cool a battery.
 */
export async function lastKnownIfSilent(world: World, slot: SlotNumber): Promise<SlotReading | null> {
  const now = (await world.reading()).slots[slot];
  if (now.batteryTemp !== null && now.chargerTemp !== null) return null;
  // A slot that reports no battery has none that could be hot.
  if (now.status !== null && now.battery === null) return null;
  const seen = Math.min(now.lastSeen ?? world.now, world.now) - 1;
  return seen < 0 ? null : (await world.readingAt(seen)).slots[slot];
}
