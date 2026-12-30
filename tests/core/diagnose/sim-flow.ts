import type { CauseId, CheckAnswerId, CheckDefinition, CheckId, RankedCause, SlotNumber } from "../../../core/types";
import { nextCheck, rank, shouldStop, type AskedCheck } from "../../../core/diagnose";
import { initialStation, physicalView, readHistory, readStation } from "../../../core/sim";
import { inject, log, MINUTE, SECOND, started, STATION } from "../sim/helpers";
import { answer, check } from "./helpers";

/** The slot with the fault, and a slot known to work. */
export const BAD_SLOT: SlotNumber = 3;
const GOOD_SLOT: SlotNumber = 1;
const FAULT_AT = 5 * MINUTE;

/** Times from the approved checks in core/safety, copied because that branch is not merged yet. */
export const TIMED_CHECKS: readonly CheckDefinition[] = [
  check("look_slot_light", 10), check("check_neighbour_power", 20), check("read_display_code", 20),
  check("move_battery_to_good_slot", 60), check("put_good_battery_in_bad_slot", 60),
  check("reseat_connector", 45), check("clear_vents", 30), check("check_router_light", 10),
];

const drafts = (causeId: CauseId, seed: string) => [started(seed), inject(causeId, BAD_SLOT, FAULT_AT)];

export function simReading(causeId: CauseId, afterMs: number, seed = "seed-a") {
  const events = log(...drafts(causeId, seed));
  const now = FAULT_AT + afterMs;
  return {
    reading: readStation(events, STATION, now),
    history: readHistory(events, STATION, now - MINUTE, now),
    affectedSlots: [BAD_SLOT],
  };
}

/** What an honest partner would answer: do the check in the simulator and look at the station. */
export function truthfulAnswer(causeId: CauseId, checkId: CheckId, afterMs: number, seed = "seed-a"): CheckAnswerId {
  const at = FAULT_AT + afterMs;
  const base = drafts(causeId, seed);
  const view = physicalView(log(...base), STATION, at);
  const bad = view.slots[BAD_SLOT];
  const batteries = initialStation();
  type Draft = Parameters<typeof log>[number];
  const chargesAfter = (action: Draft, slot: SlotNumber): CheckAnswerId => {
    const { light } = physicalView(log(...base, action), STATION, at + 30 * SECOND).slots[slot];
    return light === "charging" ? "charges" : "does_not_charge";
  };
  const put = (slot: SlotNumber, battery: typeof batteries.spareBattery): Draft =>
    ({ type: "battery_placed", stationId: STATION, simTime: at, slot, battery: { ...battery, soc: null } });

  switch (checkId) {
    case "look_slot_light":
      return bad.light === "off" ? "off" : bad.light === "fault" ? "red" : "green";
    case "check_neighbour_power":
      return view.neighboursHavePower ? "yes" : "no";
    case "read_display_code":
      return bad.displayCode === null ? "blank" : bad.displayCode === "none" ? "no_code" : "code_shown";
    case "move_battery_to_good_slot":
      return chargesAfter(put(GOOD_SLOT, batteries.slots[BAD_SLOT]), GOOD_SLOT);
    case "put_good_battery_in_bad_slot":
      return chargesAfter(put(BAD_SLOT, batteries.spareBattery), BAD_SLOT);
    case "reseat_connector":
      return chargesAfter({ type: "connector_reseated", stationId: STATION, simTime: at, slot: BAD_SLOT }, BAD_SLOT);
    case "clear_vents":
      return bad.ventsBlocked ? "were_blocked" : "were_clear";
    case "check_router_light":
      return view.routerLightOn ? "on" : "off";
  }
}

const OPPOSITE: Readonly<Record<string, CheckAnswerId>> = {
  charges: "does_not_charge", does_not_charge: "charges",
};

export interface FlowOptions {
  readonly afterMs?: number;
  readonly seed?: string;
  readonly checks?: readonly CheckDefinition[];
  /** The partner gets this one check the wrong way round. */
  readonly wrong?: CheckId;
}

export interface FlowResult {
  readonly first: readonly RankedCause[];
  readonly ranking: readonly RankedCause[];
  readonly asked: readonly AskedCheck[];
}

/** One diagnosis round: rank, ask, answer, until `shouldStop` says so. */
export function runFlow(causeId: CauseId, options: FlowOptions = {}): FlowResult {
  const { afterMs = 3 * MINUTE, seed = "seed-a", checks = TIMED_CHECKS, wrong } = options;
  const input = simReading(causeId, afterMs, seed);
  const asked: AskedCheck[] = [];
  const first = rank({ ...input, answers: [] });
  let ranking = first;
  for (;;) {
    const history = { currentRound: 1, asked };
    const next = shouldStop(ranking, checks, history).stop ? null : nextCheck(ranking, checks, history);
    if (next === null) return { first, ranking, asked };
    const truth = truthfulAnswer(causeId, next.id, afterMs, seed);
    asked.push({ checkId: next.id, round: 1, answer: next.id === wrong ? (OPPOSITE[truth] ?? truth) : truth });
    ranking = rank({ ...input, answers: asked.map((a) => answer(a.checkId, a.answer ?? "not_sure")) });
  }
}
