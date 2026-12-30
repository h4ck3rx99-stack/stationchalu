import { SLOT_NUMBERS, type CauseId, type SlotNumber } from "../types";

/** Causes that hit the whole station, so every in-service slot is tested. */
const STATION_WIDE: readonly CauseId[] = ["C1", "C2", "C3", "C10"];
/** Causes that live in the battery, so the battery itself must leave service. */
const BAD_BATTERY: readonly CauseId[] = ["C7", "C8"];

export interface SlotsToVerifyInput {
  /** The cause that was acted on, or null if none was named. */
  readonly causeId: CauseId | null;
  /** Slots reported as failing. */
  readonly affectedSlots: readonly SlotNumber[];
  /** Slots that received a battery during the case and still hold it. */
  readonly refilledSlots?: readonly SlotNumber[];
  /** Defaults to all slots: no event can take a slot out of service yet. */
  readonly inServiceSlots?: readonly SlotNumber[];
}

export interface VerificationPlan {
  readonly slots: readonly SlotNumber[];
  /** Test with a battery known to be good, so a bad one cannot hide the result. */
  readonly useKnownGoodBattery: boolean;
  /** The bad battery must be taken out of service before the case can close. */
  readonly retireBadBattery: boolean;
}

/**
 * Which slots must prove themselves. Slots that were given a battery during
 * the case are included, so a bad battery cannot be moved next door to pass.
 */
export function slotsToVerify(input: SlotsToVerifyInput): VerificationPlan {
  const { causeId, affectedSlots, refilledSlots = [], inServiceSlots = SLOT_NUMBERS } = input;
  const stationWide =
    affectedSlots.length === 0 || (causeId !== null && STATION_WIDE.includes(causeId));
  const wanted = new Set<SlotNumber>([
    ...affectedSlots,
    ...refilledSlots,
    ...(stationWide ? inServiceSlots : []),
  ]);
  return {
    slots: SLOT_NUMBERS.filter((slot) => wanted.has(slot)),
    useKnownGoodBattery: causeId === "C4" || causeId === "C5" || causeId === "C6",
    retireBadBattery: causeId !== null && BAD_BATTERY.includes(causeId),
  };
}
