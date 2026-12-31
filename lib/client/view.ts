/** Which case and which one instruction a screen shows. Pure, so that it can be tested without a browser. */
import { NO_ERROR_CODE, SOC_FULL_PERCENT, THRESHOLDS, type CheckId, type SlotNumber, type StationReading } from "../../core/types";
import type { AppState, CaseStateView, Reason } from "../engine";
import type { Command } from "./store";

/** A danger comes first, then the newest open case, then the last closed one. */
export function currentCase(state: AppState): CaseStateView | null {
  const { cases } = state;
  return (
    cases.find((view) => view.hazard.status === "asking") ??
    cases.find((view) => view.state === "HAZARD") ??
    cases.find((view) => view.state !== "CLOSED") ??
    cases[0] ??
    null
  );
}

export type PhoneScreen =
  | "home"
  | "hazard_question"
  | "hazard"
  | "check"
  | "fix"
  | "please_wait"
  | "power_question"
  | "waiting_power"
  | "technician"
  | "verifying"
  | "closed";

export function phoneScreen(view: CaseStateView | null): PhoneScreen {
  if (view === null) return "home";
  if (view.hazard.status === "asking") return "hazard_question";
  if (view.state === "HAZARD") return "hazard";
  if (view.state === "CLOSED") return "closed";
  if (view.state === "VERIFYING") return "verifying";
  // A hazard in another case stops everything here too.
  if (view.paused) return "hazard";
  if (view.currentCheck !== null) return "check";
  if (view.partnerFix !== null) return "fix";
  if (view.state === "TECHNICIAN") return "technician";
  if (view.state === "WAITING_POWER") return view.power?.question ? "power_question" : "waiting_power";
  return "please_wait";
}

/** The one thing the phone is about now. A notice from an earlier moment no longer applies. */
export function momentKey(view: CaseStateView | null): string {
  return [view?.id, phoneScreen(view), view?.round, view?.checksThisCase, view?.checksDone.length, view?.jobCardId, view?.power?.question?.questionId].join(" ");
}

/**
 * True while the newest reading still shows the fault behind a refusal. A
 * reading that is missing shows nothing, so it does not count.
 */
export function stillShows({ code, conditionId, slot }: Reason, readings: StationReading): boolean {
  if (conditionId === "supply_voltage_in_range") {
    const { supplyPresent, supplyVoltage: volts } = readings;
    return supplyPresent === false || (volts !== null && (volts < THRESHOLDS.supplyVoltageMinV || volts > THRESHOLDS.supplyVoltageMaxV));
  }
  if (slot === null) return false;
  const now = readings.slots[slot];
  switch (conditionId) {
    case "charging_current_above_threshold":
      return now.current !== null && now.current <= THRESHOLDS.minChargingCurrentA;
    case "temperatures_normal":
      return code === "over_hazard_limit"
        ? (now.batteryTemp ?? 0) >= THRESHOLDS.batteryHazardTempC || (now.chargerTemp ?? 0) >= THRESHOLDS.chargerCriticalTempC
        : (now.batteryTemp ?? 0) > THRESHOLDS.batteryNormalMaxTempC || (now.chargerTemp ?? 0) > THRESHOLDS.chargerNormalMaxTempC;
    case "no_active_error_code":
      return (now.errorCode !== null && now.errorCode !== NO_ERROR_CODE) || now.status === "fault";
    case "soc_rising":
      // One reading cannot show a falling charge, only a full battery.
      return code === "battery_full" && (now.soc ?? 0) >= SOC_FULL_PERCENT;
    default:
      return false;
  }
}

/** True when no value at all arrives. The server turns readings that are too old into null. */
export function isSilent({ supplyVoltage, supplyPresent, networkUp, slots }: StationReading): boolean {
  return [supplyVoltage, supplyPresent, networkUp].every((value) => value === null) &&
    Object.values(slots).every((slot) => [slot.status, slot.current, slot.voltage, slot.soc, slot.errorCode, slot.batteryTemp, slot.chargerTemp].every((value) => value === null));
}

/** True only while the newest fresh reading itself shows a fault. A value that is missing shows nothing. */
export function showsFault(readings: StationReading): boolean {
  const { supplyPresent, supplyVoltage: volts, slots } = readings;
  if (supplyPresent === false || (volts !== null && (volts < THRESHOLDS.supplyVoltageMinV || volts > THRESHOLDS.supplyVoltageMaxV))) return true;
  return Object.values(slots).some(({ status, errorCode, batteryTemp, chargerTemp, current, soc }) =>
    status === "fault" ||
    (errorCode !== null && errorCode !== NO_ERROR_CODE) ||
    (batteryTemp ?? 0) > THRESHOLDS.batteryNormalMaxTempC ||
    (chargerTemp ?? 0) > THRESHOLDS.chargerNormalMaxTempC ||
    // Meant to charge, with room for it, and does not.
    (status === "charging" && current !== null && current <= THRESHOLDS.minChargingCurrentA && soc !== null && soc < SOC_FULL_PERCENT));
}

/** True when diagnosis has seen the current come and go. It looks at every reading, the screen only at some. */
export function flickers(view: CaseStateView): boolean {
  return view.ranking.some((cause) => cause.evidence.some((item) => item.summary.includes("drops in and out")));
}

/** The answer to the check or step on the screen. It names that question, in case another one has taken its place. */
export function answerCheck(view: CaseStateView, checkId: CheckId, answer: string): Command {
  return { type: "answer_check", caseId: view.id, questionId: view.questionId, checkId, answer };
}

/** The answer to the danger question on the screen. */
export function answerDanger(view: CaseStateView, answer: string): Command {
  return { type: "answer_hazard_question", caseId: view.id, questionId: view.hazard.questionId, answer };
}

/** The answer to the question about the power on the screen. */
export function answerPower(view: CaseStateView, answer: string): Command {
  return { type: "answer_power_question", caseId: view.id, questionId: view.power?.question?.questionId ?? null, answer };
}

/** Changes when a new danger begins, so that the phone comes to the front once for each. */
export function dangerKey(view: CaseStateView | null): string | null {
  const screen = phoneScreen(view);
  return screen === "hazard_question" || screen === "hazard" ? `${view?.id} ${screen}` : null;
}

/** The slot a check is about: the reported one, or else the first that shows a fault. */
export function focusSlot(state: AppState, view: CaseStateView): SlotNumber | null {
  const faulty = Object.values(state.readings.slots).find((slot) => slot.status === "fault");
  return view.affectedSlots[0] ?? faulty?.slot ?? null;
}

/** What someone at the station does by hand for the phone's instruction. */
export interface HandsTask {
  /** Changes with every new instruction, also when the same check is asked again. */
  readonly key: string;
  readonly title: string;
  /** What a person standing there would see, or what to know. */
  readonly sees: string | null;
  /** Does it in the simulator. Null when there is nothing to do, or the simulator cannot. */
  readonly command: Command | null;
  readonly slot: SlotNumber | null;
}

const LIGHT = { charging: "green", full: "green", fault: "red", idle: "off", off: "off" } as const;

/** A slot that charges now, with a charge that can still rise. */
function goodSlot(state: AppState, view: CaseStateView): SlotNumber | null {
  const found = Object.values(state.readings.slots).find(
    (slot) => slot.status === "charging" && !view.affectedSlots.includes(slot.slot) && (slot.soc ?? 100) < 90,
  );
  return found?.slot ?? null;
}

export function handsTask(state: AppState, view: CaseStateView): HandsTask | null {
  if (view.paused || view.hazard.status === "asking") return null;
  if (view.state === "VERIFYING") {
    const needed = view.checklist?.actions.find((each) => each.action !== "wait" && each.action !== "make_safe" && each.action !== "sign_off_hazard");
    if (needed === undefined) return null;
    const { slot } = needed;
    return {
      key: `${view.id} ${needed.action} ${slot} ${needed.batteryId}`,
      title: slot === null ? "Swap the battery the phone asks for" : `Put a part-charged battery in slot ${slot}`,
      sees: null,
      command: slot === null ? null : { type: "place_battery", slot, battery: "partly_charged" },
      slot,
    };
  }

  if (view.power?.question?.about === "neighbours") {
    return {
      key: `${view.id} power ${view.power.question.questionId}`,
      title: "Look at the shops nearby",
      sees: state.physical.neighboursHavePower ? "Their lights are on." : "They are dark too.",
      command: null, slot: null,
    };
  }
  if (view.power?.question) {
    return {
      key: `${view.id} power ${view.power.question.questionId}`,
      title: "See whether the power is back",
      sees: state.physical.neighboursHavePower ? "The lights in the area are on." : "The whole area is still dark.",
      command: null, slot: null,
    };
  }

  const check = view.currentCheck ?? view.partnerFix;
  if (check === null) return null;
  const slot = focusSlot(state, view);
  const key = `${view.id} ${check.id} ${view.round} ${view.checksThisCase} ${view.state}`;
  const there = slot === null ? null : state.physical.slots[slot];
  const place = slot === null ? "the slot" : `slot ${slot}`;
  const task = (title: string, sees: string | null, command: Command | null = null): HandsTask => ({ key, title, sees, command, slot });

  switch (check.id) {
    case "put_good_battery_in_bad_slot":
      return task(
        `Put a good battery in ${place}`, null,
        slot === null ? null : { type: "place_battery", slot, battery: "partly_charged" },
      );
    case "move_battery_to_good_slot": {
      const target = goodSlot(state, view);
      // Once swapped out, the suspect battery is in no slot, and only a battery in a slot can be moved.
      const swappedOut = there === null || there.batteryId === null || there.batteryId.startsWith("sim-battery-new-");
      if (swappedOut || target === null || slot === null) {
        return task(
          "Move the first battery to a working slot",
          swappedOut
            ? "The simulator cannot bring back a battery that was swapped out. Answer “Not sure”."
            : "No working slot is free for it. Answer “Not sure”.",
        );
      }
      return task(`Move the battery from slot ${slot} to slot ${target}`, null, { type: "place_battery", slot: target, fromSlot: slot });
    }
    case "reseat_connector": {
      // The server reseats it when the answer arrives, so say here what would be seen.
      const here = state.simulator.faults.filter((fault) => fault.slot === null || fault.slot === slot);
      const cures = here.length > 0 && here.every((fault) => fault.causeId === "C6");
      return task(`Reseat the connector of ${place}`, cures ? "The battery starts to charge." : "The battery still does not charge.");
    }
    case "clear_vents":
      return task(`Clear the vents of ${place}`, there?.ventsBlocked ? "The vents are covered by objects." : "The vents are already clear.");
    case "look_slot_light":
      return task(`Look at the light of ${place}`, there === null ? null : `The light is ${LIGHT[there.light]}.`);
    case "read_display_code": {
      const code = there?.displayCode ?? null;
      return task(`Read the display of ${place}`, code === null ? "The display is blank." : code === "none" ? "No code is shown." : `The display shows ${code}.`);
    }
    case "check_neighbour_power":
      return task("Look at the shops nearby", state.physical.neighboursHavePower ? "Their lights are on." : "They are dark too.");
    case "check_router_light":
      return task("Look at the router", state.physical.routerLightOn ? "Its light is on." : "Its light is off.");
  }
}

/** Simulated time as h:mm:ss, or m:ss when `short`. */
export function clockText(ms: number, short = false): string {
  const all = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number): string => String(value).padStart(2, "0");
  const seconds = two(all % 60);
  return short ? `${Math.floor(all / 60)}:${seconds}` : `${Math.floor(all / 3600)}:${two(Math.floor(all / 60) % 60)}:${seconds}`;
}
