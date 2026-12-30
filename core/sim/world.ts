import type { CauseId, SimSeed, SimTime, SlotBattery, SlotNumber, StationEvent } from "../types";
import { SLOT_NUMBERS, SOC_FULL_PERCENT } from "../types";
import {
  CONNECTOR_CYCLE_MS,
  CONNECTOR_DROP_MS,
  DEEP_DISCHARGE_MAX_SOC,
  SOC_RISE_PER_MINUTE,
} from "./constants";
import type { Heat } from "./heat";
import {
  BATTERY_HEAT_LIMITS,
  CHARGER_HEAT_LIMITS,
  chargingWindow,
  coldHeat,
  heatAt,
} from "./heat";
import { initialStation } from "./initial";

interface BatteryState {
  readonly id: string;
  /** Unrounded percent, or null when a battery arrived with unknown charge. */
  soc: number | null;
  inTest: boolean;
  heat: Heat;
}

interface ActiveFault {
  readonly faultId: string;
  readonly causeId: CauseId;
  /** Slot-bound faults (C0, C4, C5, C6) only. */
  readonly slot: SlotNumber | null;
  /** Battery-bound faults (C7, C8, C9) only: they move with the battery. */
  readonly batteryId: string | null;
  readonly injectedAt: SimTime;
  /** C5 after vents_cleared, or C6 after connector_reseated. */
  cleared: boolean;
}

type SlotRecord<T> = Record<SlotNumber, T>;

/** True physical state of one station, whether or not it is online. */
export interface World {
  readonly seed: SimSeed;
  readonly stationId: string;
  readonly startedAt: SimTime;
  readonly slots: SlotRecord<string | null>;
  readonly batteries: Map<string, BatteryState>;
  readonly chargerHeat: SlotRecord<Heat>;
  faults: ActiveFault[];
  /** Set while C10 is active: when contact was lost and what was last reported in each slot. */
  offline: { readonly since: SimTime; readonly batteries: SlotRecord<SlotBattery | null> } | null;
}

export function slotRecord<T>(make: (slot: SlotNumber) => T): SlotRecord<T> {
  return {
    1: make(1),
    2: make(2),
    3: make(3),
    4: make(4),
    5: make(5),
    6: make(6),
    7: make(7),
    8: make(8),
  };
}

/** The first session_started event, or null if there is none at or before simTime. */
export function sessionStart(
  events: readonly StationEvent[],
  simTime: SimTime,
): Extract<StationEvent, { type: "session_started" }> | null {
  let first: Extract<StationEvent, { type: "session_started" }> | null = null;
  for (const event of events) {
    if (event.type === "session_started" && event.simTime <= simTime) {
      if (first === null || event.seq < first.seq) {
        first = event;
      }
    }
  }
  return first;
}

export function batteryIn(world: World, slot: SlotNumber): BatteryState | null {
  const id = world.slots[slot];
  return id === null ? null : (world.batteries.get(id) ?? null);
}

/**
 * Causes acting on a slot now. C5 and C9 are left out because they act through
 * heat, C10 because it does not touch the slot, and a reseated C6 because it is
 * cured.
 */
export function causesOn(world: World, slot: SlotNumber): ReadonlySet<CauseId> {
  const batteryId = world.slots[slot];
  const causes = new Set<CauseId>();
  for (const fault of world.faults) {
    switch (fault.causeId) {
      case "C1":
      case "C2":
      case "C3":
        causes.add(fault.causeId);
        break;
      case "C0":
      case "C4":
        if (fault.slot === slot) causes.add(fault.causeId);
        break;
      case "C6":
        if (fault.slot === slot && batteryId !== null && !fault.cleared) causes.add("C6");
        break;
      case "C7":
      case "C8":
        if (batteryId !== null && fault.batteryId === batteryId) causes.add(fault.causeId);
        break;
    }
  }
  return causes;
}

/** When the loose connector on this slot started, or null if it has none. */
function looseSince(world: World, slot: SlotNumber): SimTime | null {
  const times = world.faults
    .filter((fault) => fault.causeId === "C6" && fault.slot === slot && !fault.cleared)
    .map((fault) => fault.injectedAt);
  return times.length === 0 ? null : Math.min(...times);
}

export function contactLost(world: World, slot: SlotNumber, simTime: SimTime): boolean {
  const since = looseSince(world, slot);
  return since !== null && (simTime - since) % CONNECTOR_CYCLE_MS < CONNECTOR_DROP_MS;
}

/** Milliseconds of good contact in the first `elapsed` ms of a loose connector. */
function contactMs(elapsed: number): number {
  const perCycle = CONNECTOR_CYCLE_MS - CONNECTOR_DROP_MS;
  return (
    Math.floor(elapsed / CONNECTOR_CYCLE_MS) * perCycle +
    Math.max(0, (elapsed % CONNECTOR_CYCLE_MS) - CONNECTOR_DROP_MS)
  );
}

/** Add the charge gained between two times during which no event happens. */
function charge(world: World, from: SimTime, to: SimTime): void {
  if (to <= from) {
    return;
  }
  for (const slot of SLOT_NUMBERS) {
    const battery = batteryIn(world, slot);
    if (battery === null || battery.soc === null) {
      continue;
    }
    // Every cause here except an intermittent connector stops charge from rising.
    if ([...causesOn(world, slot)].some((cause) => cause !== "C6")) {
      continue;
    }
    const byCharger = chargingWindow(world.chargerHeat[slot], CHARGER_HEAT_LIMITS, from, to);
    const byBattery = chargingWindow(battery.heat, BATTERY_HEAT_LIMITS, from, to);
    const start = Math.max(byCharger.start, byBattery.start);
    const end = Math.min(byCharger.end, byBattery.end);
    if (end <= start) {
      continue;
    }
    const since = looseSince(world, slot);
    const chargingMs = since === null ? end - start : contactMs(end - since) - contactMs(start - since);
    battery.soc = Math.min(
      SOC_FULL_PERCENT,
      battery.soc + (SOC_RISE_PER_MINUTE * chargingMs) / 60_000,
    );
  }
}

/** Point every charger and battery at its new heat target after faults change. */
function retargetHeat(world: World, simTime: SimTime): void {
  for (const slot of SLOT_NUMBERS) {
    const heating = world.faults.some(
      (fault) => fault.causeId === "C5" && fault.slot === slot && !fault.cleared,
    );
    const heat = heatAt(world.chargerHeat[slot], CHARGER_HEAT_LIMITS, simTime);
    world.chargerHeat[slot] = { ...heat, heating };
  }
  for (const battery of world.batteries.values()) {
    const heating = world.faults.some(
      (fault) => fault.causeId === "C9" && fault.batteryId === battery.id,
    );
    battery.heat = { ...heatAt(battery.heat, BATTERY_HEAT_LIMITS, simTime), heating };
  }
}

function clampSoc(soc: number): number {
  return Math.min(SOC_FULL_PERCENT, Math.max(0, soc));
}

function hasFault(world: World, causeId: CauseId, batteryId: string): boolean {
  return world.faults.some((fault) => fault.causeId === causeId && fault.batteryId === batteryId);
}

function placeBattery(world: World, slot: SlotNumber, placed: SlotBattery, simTime: SimTime): void {
  for (const other of SLOT_NUMBERS) {
    if (world.slots[other] === placed.id) {
      world.slots[other] = null;
    }
  }
  const known = world.batteries.get(placed.id);
  // The event's charge wins; if it is unknown, use what the simulator last knew.
  let soc = placed.soc === null ? (known?.soc ?? null) : clampSoc(placed.soc);
  if (soc !== null && hasFault(world, "C8", placed.id)) {
    soc = Math.min(soc, DEEP_DISCHARGE_MAX_SOC);
  }
  world.batteries.set(placed.id, {
    id: placed.id,
    soc,
    inTest: placed.inTest,
    heat: known?.heat ?? coldHeat(simTime),
  });
  world.slots[slot] = placed.id;
}

function injectFault(
  world: World,
  event: Extract<StationEvent, { type: "fault_injected" }>,
): void {
  const { causeId, faultId } = event;
  let slot: SlotNumber | null = null;
  let batteryId: string | null = null;

  if (causeId === "C0" || causeId === "C4" || causeId === "C5" || causeId === "C6") {
    if (event.slot === null) {
      throw new Error(`Fault ${faultId}: ${causeId} needs a slot`);
    }
    slot = event.slot;
  } else if (causeId === "C7" || causeId === "C8" || causeId === "C9") {
    const battery = event.slot === null ? null : batteryIn(world, event.slot);
    if (battery === null) {
      throw new Error(`Fault ${faultId}: ${causeId} needs a slot that holds a battery`);
    }
    batteryId = battery.id;
    if (causeId === "C8") {
      battery.soc = Math.min(battery.soc ?? DEEP_DISCHARGE_MAX_SOC, DEEP_DISCHARGE_MAX_SOC);
    }
  } else if (causeId === "C10" && world.offline === null) {
    world.offline = {
      since: event.simTime,
      batteries: slotRecord((each) => {
        const battery = batteryIn(world, each);
        return battery === null ? null : { id: battery.id, soc: null, inTest: battery.inTest };
      }),
    };
  }
  world.faults.push({
    faultId,
    causeId,
    slot,
    batteryId,
    injectedAt: event.simTime,
    cleared: false,
  });
}

function clearFaults(world: World, causeId: CauseId, slot: SlotNumber): void {
  for (const fault of world.faults) {
    if (fault.causeId === causeId && fault.slot === slot) {
      fault.cleared = true;
    }
  }
}

function applyEvent(world: World, event: StationEvent): void {
  switch (event.type) {
    case "fault_injected":
      injectFault(world, event);
      break;
    case "fault_repaired":
      world.faults = world.faults.filter((fault) => fault.faultId !== event.faultId);
      if (!world.faults.some((fault) => fault.causeId === "C10")) {
        world.offline = null;
      }
      break;
    case "battery_placed":
      placeBattery(world, event.slot, event.battery, event.simTime);
      break;
    case "battery_removed":
      if (world.slots[event.slot] === event.batteryId) {
        world.slots[event.slot] = null;
      }
      break;
    case "battery_taken_out_of_service":
      for (const slot of SLOT_NUMBERS) {
        if (world.slots[slot] === event.batteryId) {
          world.slots[slot] = null;
        }
      }
      break;
    case "connector_reseated":
      clearFaults(world, "C6", event.slot);
      break;
    case "vents_cleared":
      clearFaults(world, "C5", event.slot);
      break;
  }
}

/**
 * Replay the station up to simTime. Only events with simTime <= the asked time
 * count, whatever order they are passed in.
 *
 * Throws if the session has not started, or if a fault names a slot or battery
 * that is not there: callers must validate faults before logging them.
 */
export function buildWorld(
  events: readonly StationEvent[],
  stationId: string,
  simTime: SimTime,
): World {
  const start = sessionStart(events, simTime);
  if (start === null) {
    throw new RangeError(`No session_started event at or before simulated time ${String(simTime)}`);
  }

  const initial = initialStation();
  const world: World = {
    seed: start.seed,
    stationId,
    startedAt: start.simTime,
    slots: slotRecord((slot) => initial.slots[slot].id),
    batteries: new Map(
      [...Object.values(initial.slots), initial.spareBattery].map((battery) => [
        battery.id,
        { ...battery, heat: coldHeat(start.simTime) },
      ]),
    ),
    chargerHeat: slotRecord(() => coldHeat(start.simTime)),
    faults: [],
    offline: null,
  };

  const due = events
    .filter(
      (event) => "stationId" in event && event.stationId === stationId && event.simTime <= simTime,
    )
    .sort((left, right) => left.simTime - right.simTime || left.seq - right.seq);

  let now = start.simTime;
  for (const event of due) {
    const at = Math.max(now, event.simTime);
    charge(world, now, at);
    now = at;
    applyEvent(world, event);
    retargetHeat(world, now);
  }
  charge(world, now, simTime);
  return world;
}
