import type { SimTime } from "../types";

/**
 * Extra heat, in degrees above the healthy temperature, of one charger (C5) or
 * one battery (C9). It relaxes exponentially towards a target, so it rises and
 * falls gradually. Charging trips off when it gets too hot and resumes only
 * once it is back in the normal range.
 */
export interface Heat {
  readonly offset: number;
  readonly at: SimTime;
  readonly heating: boolean;
  readonly tripped: boolean;
}

export interface HeatLimits {
  /** Offset at which charging stops. */
  readonly trip: number;
  /** Offset below which charging resumes. */
  readonly resume: number;
}

/** Offset a fault heats towards. */
const HOT_OFFSET = 42;
const HEATING_TAU_MS = 45_000;
const COOLING_TAU_MS = 120_000;

/**
 * Healthy chargers sit at about 32-36 C, so a tripped charger is above
 * chargerOverheatTempC (65), stays below chargerCriticalTempC (85), and
 * resumes below chargerNormalMaxTempC (55).
 */
export const CHARGER_HEAT_LIMITS: HeatLimits = { trip: 34, resume: 18 };

/**
 * Healthy batteries sit at about 28-33 C, so a tripped battery is above
 * batteryHazardTempC (60) and resumes below batteryNormalMaxTempC (45).
 */
export const BATTERY_HEAT_LIMITS: HeatLimits = { trip: 32, resume: 12 };

export function coldHeat(at: SimTime): Heat {
  return { offset: 0, at, heating: false, tripped: false };
}

/** Heat state at a time at or after `heat.at`. */
export function heatAt(heat: Heat, limits: HeatLimits, time: SimTime): Heat {
  const target = heat.heating ? HOT_OFFSET : 0;
  const tau = heat.heating ? HEATING_TAU_MS : COOLING_TAU_MS;
  const offset = target + (heat.offset - target) * Math.exp(-(time - heat.at) / tau);
  const tripped = heat.heating
    ? heat.tripped || offset >= limits.trip
    : heat.tripped && offset > limits.resume;
  return { offset, at: time, heating: heat.heating, tripped };
}

/** Part of [from, to] in which this heat allows charging; empty when start >= end. */
export function chargingWindow(
  heat: Heat,
  limits: HeatLimits,
  from: SimTime,
  to: SimTime,
): { readonly start: SimTime; readonly end: SimTime } {
  const now = heatAt(heat, limits, from);
  if (now.heating) {
    if (now.tripped) {
      return { start: to, end: to };
    }
    const tripAt =
      from + HEATING_TAU_MS * Math.log((HOT_OFFSET - now.offset) / (HOT_OFFSET - limits.trip));
    return { start: from, end: Math.min(to, tripAt) };
  }
  if (!now.tripped) {
    return { start: from, end: to };
  }
  return { start: from + COOLING_TAU_MS * Math.log(now.offset / limits.resume), end: to };
}
