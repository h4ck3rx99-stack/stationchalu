/**
 * Who may be asked to handle a battery. A partner only while no hazard is open
 * or asked about at the station, and only at a slot whose temperatures are
 * known and normal. Every text that leaves the server goes through here.
 */
import { THRESHOLDS, type SlotNumber, type StationReading } from "../../core/types";
import type { GateAction } from "../../core/verify";
import { stationPaused } from "./diagnosis";
import { activeJobs } from "./facts";
import type { World } from "./world";

/** `wait` replaces a request that is not safe to make now. */
export type ShownAction = Omit<GateAction, "action"> & { readonly action: GateAction["action"] | "wait" };

const HANDLES_A_BATTERY: readonly GateAction["action"][] = [
  "insert_battery",
  "replace_full_battery",
  "replace_unreadable_battery",
  "retire_bad_battery",
  "remove_retired_battery",
];

export type SlotTouch = "safe" | "too_hot" | "unknown";

/** Whether a partner's hands may go near this slot, from its latest fresh reading. */
export function slotTouch(reading: StationReading, number: SlotNumber): SlotTouch {
  const slot = reading.slots[number];
  const { batteryTemp, chargerTemp } = slot;
  const fresh = slot.lastSeen !== null && reading.readAt - slot.lastSeen <= THRESHOLDS.staleAfterMs;
  if (!fresh) return "unknown";
  if ((batteryTemp ?? 0) > THRESHOLDS.batteryNormalMaxTempC || (chargerTemp ?? 0) > THRESHOLDS.chargerNormalMaxTempC) {
    return "too_hot";
  }
  // A slot that was read as empty has no battery whose temperature could be missing.
  const empty = slot.battery === null && slot.status !== null && slot.errorCode !== null;
  return chargerTemp === null || (batteryTemp === null && !empty) ? "unknown" : "safe";
}

export function technicianIsHere(world: World): boolean {
  return activeJobs(world).some((job) => job.status === "on_site");
}

/** The actions as a partner may see them. */
export async function actionsForPartner(world: World, actions: readonly GateAction[]): Promise<ShownAction[]> {
  const reading = await world.reading();
  const paused = stationPaused(world);
  const shown: ShownAction[] = [];
  const waiting = new Set<SlotNumber | null>();
  for (const action of actions) {
    const { slot } = action;
    const safe = !paused && slot !== null && slotTouch(reading, slot) === "safe";
    if (safe || !HANDLES_A_BATTERY.includes(action.action)) {
      shown.push(action);
      continue;
    }
    const about = paused ? null : slot;
    const alreadyWarned = actions.some((each) => each.action === "make_safe" && each.slot === slot);
    if (waiting.has(about) || alreadyWarned) continue;
    waiting.add(about);
    shown.push({
      slot: about,
      action: "wait",
      batteryId: null,
      message:
        about === null
          ? "Please wait, and do not touch any battery for now."
          : `Please wait, and do not touch slot ${about} for now.`,
    });
  }
  return shown;
}

/** Leaves out sentences that ask for a battery to be handled. Those belong in the actions only. */
export function factsOnly(text: string): string {
  return text.replace(/\s*\b(?:Put in|Take (?:the|battery))\b[^.]*\./g, "").trim();
}
