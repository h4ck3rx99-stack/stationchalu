import { DRIVER_RANGE_RESERVE_FRACTION, type Driver } from "../types";

/** Remaining range minus the reserve. An unusable reading gives 0, never a guess. */
export function usableRangeKm(driver: Pick<Driver, "remainingRangeKm">): number {
  const remaining = driver.remainingRangeKm;
  if (!Number.isFinite(remaining) || remaining <= 0) {
    return 0;
  }
  return remaining * (1 - DRIVER_RANGE_RESERVE_FRACTION);
}
