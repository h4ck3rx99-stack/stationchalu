import type {
  CheckRecord,
  JobCard,
  RankedCause,
  SimTime,
  SlotNumber,
  StationReading,
} from "../types";
import { dispatchInfo, sortCauses } from "./causes";

export interface BuildJobCardInput {
  readonly id: string;
  readonly caseId: string;
  readonly stationId: string;
  readonly technicianId: string;
  readonly now: SimTime;
  readonly affectedSlots: readonly SlotNumber[];
  readonly causes: readonly RankedCause[];
  readonly checks: readonly CheckRecord[];
  /** null when we have no readings; stale values inside stay null. */
  readonly readings: StationReading | null;
  readonly hazardActive: boolean;
}

/** Collects recorded facts for the technician. Unknown values stay unknown. */
export function buildJobCard(input: BuildJobCardInput): JobCard {
  return {
    id: input.id,
    caseId: input.caseId,
    stationId: input.stationId,
    technicianId: input.technicianId,
    status: "assigned",
    createdAtSimTime: input.now,
    affectedSlots: [...input.affectedSlots],
    rankedCauses: sortCauses(input.causes),
    checksDone: [...input.checks],
    readings: input.readings,
    suggestedPart: dispatchInfo(input.causes).part,
    hazardActive: input.hazardActive,
  };
}
