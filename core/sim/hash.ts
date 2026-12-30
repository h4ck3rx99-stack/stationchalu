/**
 * Deterministic seeded noise for the simulator.
 *
 * Every value comes from a hash of (seed, station, slot, field, tick), so the
 * same inputs give the same answer regardless of call order. No stored state
 * and no Math.random.
 */

import { SIM_READ_GRID_MS } from "./constants";

/**
 * 32-bit FNV-1a hash of the parts, then a murmur3 finaliser. Without the
 * finaliser, neighbouring ticks differ only in their last digit and would get
 * almost the same noise.
 */
export function hashParts(parts: readonly (string | number)[]): number {
  const text = parts.map((part) => String(part)).join("|");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** Noise in [0, 1) for (seed, station, slot, field, tick). */
export function seededUnit(
  seed: string,
  stationId: string,
  slot: number,
  field: string,
  tick: number,
): number {
  const hash = hashParts([seed, stationId, slot, field, tick]);
  return hash / 4294967296;
}

/** Noise in [-1, 1] for (seed, station, slot, field, tick). */
export function seededSigned(
  seed: string,
  stationId: string,
  slot: number,
  field: string,
  tick: number,
): number {
  return seededUnit(seed, stationId, slot, field, tick) * 2 - 1;
}

/** Tick index for a simulated time: fixed 5 s simulated grid. */
export function noiseTick(simTime: number): number {
  return Math.floor(simTime / SIM_READ_GRID_MS);
}
