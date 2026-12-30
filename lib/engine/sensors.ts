import { hazardFromReading } from "../../core/safety";
import {
  NO_ERROR_CODE,
  SLOT_NUMBERS,
  SOC_FULL_PERCENT,
  THRESHOLDS,
  type HazardTrigger,
  type SlotNumber,
  type SlotReading,
  type StationReading,
} from "../../core/types";

export interface Noticed {
  /** Something is wrong with the whole station: no supply, bad supply or no contact. */
  readonly station: boolean;
  readonly slots: readonly SlotNumber[];
  readonly hazards: readonly { readonly slot: SlotNumber; readonly triggers: readonly HazardTrigger[] }[];
}

function isFresh(lastSeen: number | null, readAt: number): boolean {
  return lastSeen !== null && readAt - lastSeen <= THRESHOLDS.staleAfterMs;
}

/** A fresh reading that says there is no battery. Its missing battery temperature hides nothing. */
export function readAsEmpty(slot: SlotReading): boolean {
  return slot.battery === null && slot.status !== null && slot.errorCode !== null;
}

function slotIsFaulty(slot: SlotReading): boolean {
  if (slot.errorCode !== null && slot.errorCode !== NO_ERROR_CODE) return true;
  if (slot.chargerTemp !== null && slot.chargerTemp >= THRESHOLDS.chargerOverheatTempC) return true;
  // An empty slot or a full battery draws nothing, and that is normal.
  const charging = slot.battery !== null && slot.status !== "full" && (slot.soc === null || slot.soc < SOC_FULL_PERCENT);
  return charging && slot.current !== null && slot.current < THRESHOLDS.minChargingCurrentA;
}

/** What the readings alone show to be wrong. Unknown values show nothing, except long silence. */
export function notice(reading: StationReading): Noticed {
  if (!isFresh(reading.lastSeen, reading.readAt)) return { station: true, slots: [], hazards: [] };
  const fresh = SLOT_NUMBERS.map((slot) => reading.slots[slot]).filter((slot) => isFresh(slot.lastSeen, reading.readAt));
  const volts = reading.supplyVoltage;
  const badSupply =
    reading.supplyPresent === false ||
    (volts !== null && (volts < THRESHOLDS.supplyVoltageMinV || volts > THRESHOLDS.supplyVoltageMaxV));
  return {
    station: badSupply,
    slots: fresh.filter(slotIsFaulty).map((slot) => slot.slot),
    hazards: fresh.flatMap((slot) => {
      const { level, triggers } = hazardFromReading(slot);
      return level === "hazard" ? [{ slot: slot.slot, triggers }] : [];
    }),
  };
}
