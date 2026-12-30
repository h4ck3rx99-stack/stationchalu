import type {
  CauseId,
  ErrorCode,
  SimTime,
  SlotNumber,
  SlotReading,
  SlotStatus,
  StationEvent,
  StationReading,
  TelemetrySource,
} from "../types";
import { NO_ERROR_CODE, SOC_FULL_PERCENT } from "../types";
import { ERROR_PRIORITY, SIM_ERROR_CODES, SIM_READ_GRID_MS } from "./constants";
import { noiseTick, seededSigned, seededUnit } from "./hash";
import { BATTERY_HEAT_LIMITS, CHARGER_HEAT_LIMITS, heatAt } from "./heat";
import type { World } from "./world";
import { batteryIn, buildWorld, causesOn, contactLost, sessionStart, slotRecord } from "./world";

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Slow drift plus small per-tick noise around zero, seeded per field. */
function wander(
  world: World,
  slot: number,
  field: string,
  simTime: SimTime,
  drift: number,
  periodMs: number,
  noise: number,
): number {
  const phase = seededUnit(world.seed, world.stationId, slot, `${field}Phase`, 0) * 2 * Math.PI;
  return (
    drift * Math.sin((2 * Math.PI * simTime) / periodMs + phase) +
    noise * seededSigned(world.seed, world.stationId, slot, field, noiseTick(simTime))
  );
}

/** What is truly happening in one slot, before the network is considered. */
function slotState(world: World, slot: SlotNumber, simTime: SimTime): SlotReading {
  const battery = batteryIn(world, slot);
  const chargerHeat = heatAt(world.chargerHeat[slot], CHARGER_HEAT_LIMITS, simTime);
  const batteryHeat = battery && heatAt(battery.heat, BATTERY_HEAT_LIMITS, simTime);

  const active = new Set<CauseId>(causesOn(world, slot));
  if (!contactLost(world, slot, simTime)) active.delete("C6");
  if (chargerHeat.tripped) active.add("C5");
  if (batteryHeat?.tripped) active.add("C9");
  const shown = ERROR_PRIORITY.find((cause) => active.has(cause));

  const soc = battery === null || battery.soc === null ? null : round1(battery.soc);
  const full = soc !== null && soc >= SOC_FULL_PERCENT;
  const has = (...causes: CauseId[]): boolean => causes.some((cause) => active.has(cause));
  const vary = (field: string, drift: number, periodMs: number, noise: number): number =>
    wander(world, slot, field, simTime, drift, periodMs, noise);

  let voltage: number;
  if (battery === null || has("C4")) {
    voltage = 0;
  } else if (has("C8")) {
    voltage = 20 + vary("voltage", 0.8, 900_000, 0.4);
  } else {
    voltage = 47.5 + (soc ?? 50) * 0.045 + vary("voltage", 0.25, 4_400_000, 0.3);
  }

  let current: number;
  if (battery === null || has("C1", "C2", "C4", "C5", "C6", "C7", "C9")) {
    current = 0;
  } else if (has("C3")) {
    current = 0.25 + vary("current", 0.05, 60_000, 0.1);
  } else if (has("C8")) {
    current = 0.2 + vary("current", 0, 1, 0.05);
  } else if (has("C0")) {
    // Deliberately unlike the others: normal voltage, a trickle of current, stays with the slot.
    current = 0.3 + vary("current", 0, 1, 0.05);
  } else if (full) {
    current = 0.05 + vary("current", 0, 1, 0.04);
  } else {
    current = 7.4 + (slot - 1) * 0.35 + vary("current", 0.45, 2_600_000, 0.4);
  }

  let status: SlotStatus = "charging";
  if (shown !== undefined) status = "fault";
  else if (battery === null) status = "idle";
  else if (full) status = "full";

  return {
    slot,
    voltage: round1(voltage),
    current: round1(current),
    soc,
    batteryTemp:
      batteryHeat === null
        ? null
        : round1(
            29.4 + (slot - 1) * 0.35 + vary("batteryTemp", 0.7, 5_600_000, 0.35) + batteryHeat.offset,
          ),
    chargerTemp: round1(
      32.8 + (slot - 1) * 0.35 + vary("chargerTemp", 0.6, 6_900_000, 0.35) + chargerHeat.offset,
    ),
    status,
    errorCode: shown === undefined ? NO_ERROR_CODE : SIM_ERROR_CODES[shown],
    lastSeen: simTime,
    battery: battery === null ? null : { id: battery.id, soc, inTest: battery.inTest },
  };
}

function hasCause(world: World, ...causes: CauseId[]): boolean {
  return world.faults.some((fault) => causes.includes(fault.causeId));
}

/**
 * Station telemetry at a simulated time. Depends only on the events with
 * simTime <= the asked time. While the station is offline every measured value
 * is null and `lastSeen` stays at the moment contact was lost.
 *
 * The station controller and router run on a small backup battery, so a power
 * cut is still reported: supply reads a measured 0 V, not unknown.
 */
export function readStation(
  events: readonly StationEvent[],
  stationId: string,
  simTime: SimTime,
): StationReading {
  const world = buildWorld(events, stationId, simTime);
  const { offline } = world;
  if (offline !== null) {
    return {
      stationId,
      readAt: simTime,
      lastSeen: offline.since,
      supplyVoltage: null,
      supplyPresent: null,
      networkUp: null,
      slots: slotRecord((slot) => ({
        slot,
        voltage: null,
        current: null,
        soc: null,
        batteryTemp: null,
        chargerTemp: null,
        status: null,
        errorCode: null,
        lastSeen: offline.since,
        battery: offline.batteries[slot],
      })),
    };
  }

  const powerLost = hasCause(world, "C1", "C2");
  let supplyVoltage = 230 + wander(world, 0, "supply", simTime, 1.1, 5_000_000, 1.2);
  if (powerLost) {
    supplyVoltage = 0;
  } else if (hasCause(world, "C3")) {
    supplyVoltage = 185 + wander(world, 0, "lowSupply", simTime, 8, 44_000, 4);
  }
  return {
    stationId,
    readAt: simTime,
    lastSeen: simTime,
    supplyVoltage: round1(supplyVoltage),
    supplyPresent: !powerLost,
    networkUp: true,
    slots: slotRecord((slot) => slotState(world, slot, simTime)),
  };
}

/**
 * Readings on the fixed 5 s simulated grid within [from, to], oldest first.
 * Each equals readStation at that time. Nothing is returned for times before
 * the session started.
 */
export function readHistory(
  events: readonly StationEvent[],
  stationId: string,
  from: SimTime,
  to: SimTime,
): StationReading[] {
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    throw new RangeError(`History range must be finite, got ${String(from)}..${String(to)}`);
  }
  const start = sessionStart(events, to);
  if (start === null) {
    return [];
  }
  const readings: StationReading[] = [];
  const first = Math.ceil(Math.max(from, start.simTime) / SIM_READ_GRID_MS) * SIM_READ_GRID_MS;
  for (let time = first; time <= to; time += SIM_READ_GRID_MS) {
    readings.push(readStation(events, stationId, time));
  }
  return readings;
}

/** The simulator behind the replaceable TelemetrySource interface. */
export function createSimulatedTelemetry(events: readonly StationEvent[]): TelemetrySource {
  const log = [...events];
  return {
    getStationReading: async (stationId, atSimTime) => readStation(log, stationId, atSimTime),
    getReadingHistory: async (stationId, fromSimTime, toSimTime) =>
      readHistory(log, stationId, fromSimTime, toSimTime),
  };
}

export type SlotLight = "charging" | "full" | "fault" | "idle" | "off";

export interface PhysicalSlotView {
  readonly slot: SlotNumber;
  readonly light: SlotLight;
  /** Code on the slot display, "none" for no error, or null when the display is dark. */
  readonly displayCode: ErrorCode | null;
  readonly ventsBlocked: boolean;
  readonly batteryId: string | null;
}

export interface PhysicalView {
  readonly stationId: string;
  readonly simTime: SimTime;
  readonly neighboursHavePower: boolean;
  readonly routerLightOn: boolean;
  readonly slots: Readonly<Record<SlotNumber, PhysicalSlotView>>;
}

/**
 * What a person standing at the station would see, even while it is offline.
 *
 * For the station screen only. Diagnosis and the verification gate must NEVER
 * use this: they may only use telemetry readings and the partner's answers.
 */
export function physicalView(
  events: readonly StationEvent[],
  stationId: string,
  simTime: SimTime,
): PhysicalView {
  const world = buildWorld(events, stationId, simTime);
  const powerLost = hasCause(world, "C1", "C2");
  return {
    stationId,
    simTime,
    neighboursHavePower: !hasCause(world, "C1"),
    routerLightOn: world.offline === null,
    slots: slotRecord((slot) => {
      const state = slotState(world, slot, simTime);
      const dead = powerLost || causesOn(world, slot).has("C4");
      return {
        slot,
        light: dead || state.status === null || state.status === "offline" ? "off" : state.status,
        displayCode: powerLost ? null : state.errorCode,
        ventsBlocked: world.faults.some(
          (fault) => fault.causeId === "C5" && fault.slot === slot && !fault.cleared,
        ),
        batteryId: state.battery?.id ?? null,
      };
    }),
  };
}
