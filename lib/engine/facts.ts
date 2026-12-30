import { buildWorld } from "../../core/sim/world";
import { SLOT_NUMBERS, type CauseId, type SlotNumber } from "../../core/types";
import { isActive, jobs, type Job } from "./jobs";
import { HOME_STATION_ID } from "./scenario";
import type { World } from "./world";

export interface FaultInPlace {
  readonly faultId: string;
  readonly causeId: CauseId;
  readonly slot: SlotNumber | null;
  readonly since: number;
}

/**
 * Faults that act on the station now: injected, and neither repaired nor cured
 * by the partner's own step. A battery fault is listed where its battery is,
 * and not at all once that battery is out of the station. This is the
 * simulator's own truth, for its panel only: diagnosis and the gate never see it.
 */
export function faultsInPlace(world: World): readonly FaultInPlace[] {
  return world.once("faults", () => {
    const { faults, slots } = buildWorld(world.coreEvents, HOME_STATION_ID, world.now);
    return faults.flatMap(({ faultId, causeId, slot, batteryId, injectedAt, cleared }): FaultInPlace[] => {
      if (cleared) return [];
      const at = batteryId === null ? slot : (SLOT_NUMBERS.find((each) => slots[each] === batteryId) ?? null);
      return batteryId !== null && at === null ? [] : [{ faultId, causeId, slot: at, since: injectedAt }];
    });
  });
}

export function activeJobs(world: World): readonly Job[] {
  return jobs(world).filter(isActive);
}
