/**
 * Who may be asked to handle a battery. A partner only while no hazard is open
 * or asked about at the station, and only at a slot whose temperatures are
 * known and normal. Every text that leaves the server goes through here.
 */
import { THRESHOLDS, type SlotNumber, type StationReading } from "../../core/types";
import { gateActionText, type BilingualText } from "../../core/safety";
import type { GateAction } from "../../core/verify";
import { stationPaused } from "./diagnosis";
import { activeJobs } from "./facts";
import { readAsEmpty } from "./sensors";
import type { World } from "./world";

/** `wait` replaces a request that is not safe to make now. */
export type ShownAction = Omit<GateAction, "action"> & {
  readonly action: GateAction["action"] | "wait";
  /** The stored text in both languages. `message` is its English half. */
  readonly text: BilingualText;
};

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
  return chargerTemp === null || (batteryTemp === null && !readAsEmpty(slot)) ? "unknown" : "safe";
}

export function technicianIsHere(world: World): boolean {
  return activeJobs(world).some((job) => job.status === "on_site");
}

/** Shown instead of a request that is not safe to make now. Our own wording, stored like the others. */
function waitText(slot: SlotNumber | null): BilingualText {
  return slot === null
    ? { hi: "कृपया इंतज़ार करें और अभी किसी बैटरी को हाथ न लगाएं।", en: "Please wait, and do not touch any battery for now." }
    : { hi: `कृपया इंतज़ार करें और अभी स्लॉट ${slot} को हाथ न लगाएं।`, en: `Please wait, and do not touch slot ${slot} for now.` };
}

/** The stored text for an action. An empty battery id says as little as none. */
export function withText(action: GateAction): ShownAction {
  const known = { ...action, batteryId: action.batteryId || null };
  const text = gateActionText(known);
  return { ...known, message: text.en, text };
}

const HAZARD_LINES: readonly GateAction["action"][] = ["make_safe", "sign_off_hazard"];

/** The actions as a partner may see them. A hazard line always stands alone. */
export async function actionsForPartner(world: World, actions: readonly GateAction[]): Promise<ShownAction[]> {
  const paused = stationPaused(world);
  const hazards = actions.filter((each) => HAZARD_LINES.includes(each.action));
  if (hazards.length > 0 || paused) {
    const open: GateAction = { slot: null, action: "sign_off_hazard", batteryId: null, message: "" };
    const lines = (hazards.length > 0 ? hazards : [open]).map(withText);
    // Two cases with an open hazard give the same line twice.
    return lines.filter((line, index) => lines.findIndex((each) => each.message === line.message) === index);
  }

  const reading = await world.reading();
  const shown: ShownAction[] = [];
  const waiting = new Set<SlotNumber | null>();
  for (const action of actions) {
    const { slot } = action;
    if (!HANDLES_A_BATTERY.includes(action.action) || (slot !== null && slotTouch(reading, slot) === "safe")) {
      shown.push(withText(action));
      continue;
    }
    if (waiting.has(slot)) continue;
    waiting.add(slot);
    const text = waitText(slot);
    shown.push({ slot, action: "wait", batteryId: null, message: text.en, text });
  }
  return shown;
}
