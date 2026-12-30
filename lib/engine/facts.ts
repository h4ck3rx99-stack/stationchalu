import type { CauseId, SlotNumber } from "../../core/types";
import { isActive, jobs, type Job } from "./jobs";
import type { World } from "./world";

export interface FaultInPlace {
  readonly faultId: string;
  readonly causeId: CauseId;
  readonly slot: SlotNumber | null;
  readonly since: number;
}

/**
 * Faults that were injected and not yet repaired. This is the simulator's own
 * truth, for its panel only: diagnosis and the gate never see it.
 */
export function faultsInPlace(world: World): readonly FaultInPlace[] {
  return world.once("faults", () => {
    let faults: FaultInPlace[] = [];
    for (const event of world.events) {
      if (event.type === "fault_injected") {
        const { faultId, causeId, slot, simTime } = event;
        faults.push({ faultId, causeId, slot, since: simTime });
      } else if (event.type === "fault_repaired") {
        faults = faults.filter((fault) => fault.faultId !== event.faultId);
      } else if (event.type === "connector_reseated") {
        faults = faults.filter((fault) => fault.causeId !== "C6" || fault.slot !== event.slot);
      } else if (event.type === "vents_cleared") {
        faults = faults.filter((fault) => fault.causeId !== "C5" || fault.slot !== event.slot);
      }
    }
    return faults;
  });
}

export function activeJobs(world: World): readonly Job[] {
  return jobs(world).filter(isActive);
}
