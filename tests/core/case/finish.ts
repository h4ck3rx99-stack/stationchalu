import { CAUSE_IDS, SLOT_NUMBERS, type SlotNumber } from "../../../core/types";
import { caseIds } from "../../../core/case";
import type { GateAction } from "../../../core/verify";
import { buildWorld } from "../../../core/sim/world";
import { MINUTE, SECOND, STATION, type Session } from "./helpers";

const LIMIT_MS = 10 * MINUTE;

export interface Finish {
  /** Why a case is still open after 10 simulated minutes, or null if all closed. */
  readonly stuck: string | null;
  readonly closed: number;
  readonly actions: readonly GateAction["action"][];
}

/** Takes a case to VERIFYING the way people would: answer, sign off, act, say it is fixed. */
function toVerifying(s: Session, id: string, next: () => number): void {
  for (let guard = 0; guard < 12; guard += 1) {
    const view = s.view(id);
    if (view.hazardStatus === "asking") {
      s.do({ type: "answer_hazard_question", answer: "no" }, id);
      continue;
    }
    switch (view.state) {
      case "REPORTED":
      case "REOPENED":
        s.do({ type: "start_diagnosis" }, id);
        break;
      case "DIAGNOSING": {
        const causeId = next() < 0.5 ? null : CAUSE_IDS[Math.floor(next() * CAUSE_IDS.length)];
        s.do({ type: "act", causeId, route: "PARTNER_FIX" }, id);
        break;
      }
      case "PARTNER_FIX":
      case "WAITING_POWER":
      case "TECHNICIAN":
        s.do({ type: "partner_says_fixed", slot: null, note: null }, id);
        break;
      case "HAZARD":
        s.do({ type: "assign_technician", technicianId: "t", jobCardId: "j" }, id);
        s.do({ type: "technician_sign_off", technicianId: "t", note: null }, id);
        break;
      default:
        return;
    }
  }
}

/** Does exactly what the action on the screen says, and nothing else. */
function follow(s: Session, action: GateAction): void {
  const world = buildWorld(s.events, STATION, s.now);
  const { slot, batteryId } = action;
  switch (action.action) {
    case "insert_battery":
    case "replace_full_battery":
    case "replace_unreadable_battery":
      if (slot !== null) s.place(slot, `good-${s.events.length}`, 30);
      break;
    case "remove_retired_battery":
      if (slot !== null && batteryId !== null) s.remove(slot, batteryId);
      break;
    case "retire_bad_battery": {
      const from: SlotNumber | undefined = slot ?? SLOT_NUMBERS.find((each) => world.slots[each] !== null);
      // An empty slot: the bad battery was already lifted out, so only the record is missing.
      s.retire(from ?? null, (from === undefined ? null : world.slots[from]) ?? "lifted-out-earlier");
      break;
    }
    case "make_safe":
    case "sign_off_hazard":
      break;
  }
}

/**
 * LIVE: on a copy of this session, repair everything, sign off every hazard and
 * follow the shown actions. Every open case must then close within 10
 * simulated minutes.
 */
export function finishEveryCase(original: Session, next: () => number): Finish {
  const s = original.copy();
  for (const fault of buildWorld(s.events, STATION, s.now).faults) s.repair(fault.causeId, fault.slot, fault.faultId);
  const open = caseIds(s.events).filter((id) => s.view(id).state !== "CLOSED");
  const actions: GateAction["action"][] = [];
  const end = s.now + LIMIT_MS;
  let pause = 5 * SECOND;
  let last = "";

  for (;;) {
    const waiting = open.filter((id) => s.view(id).state !== "CLOSED");
    if (waiting.length === 0) return { stuck: null, closed: open.length, actions };
    if (s.now >= end) {
      return { stuck: `${waiting.map((id) => `${id} is ${s.view(id).state}`).join()}; ${last}`, closed: 0, actions };
    }
    for (const id of waiting) toVerifying(s, id, next);
    s.wait(Math.min(pause, end - s.now));

    const done = new Set<string>();
    for (const id of waiting) {
      const result = s.gate(id);
      last = result.ok ? JSON.stringify(result.gate?.failures.slice(0, 2)) : result.reason;
      if (!result.ok) continue;
      for (const action of result.gate?.actions ?? []) {
        const key = `${action.action} ${action.slot}`;
        if (done.has(key)) continue;
        done.add(key);
        actions.push(action.action);
        follow(s, action);
      }
    }
    // After a change look again at once; otherwise the 3 minutes have to pass.
    pause = done.size > 0 ? 5 * SECOND : pause === 5 * SECOND ? 3 * MINUTE + 5 * SECOND : 30 * SECOND;
  }
}
