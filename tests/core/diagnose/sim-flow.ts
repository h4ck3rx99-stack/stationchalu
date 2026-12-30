import {
  CHECK_IDS,
  type CauseId,
  type CheckAnswerId,
  type CheckDefinition,
  type CheckId,
  type RankedCause,
  type SlotNumber,
} from "../../../core/types";
import { CHECKS } from "../../../core/safety/checks";
import {
  confirmInCase,
  isSwapCheck,
  nextCheck,
  rank,
  shouldStop,
  type AnswerObservation,
  type AskedCheck,
} from "../../../core/diagnose";
import { initialStation, physicalView, readHistory, readStation } from "../../../core/sim";
import { inject, log, MINUTE, SECOND, started, STATION } from "../sim/helpers";
import { answer } from "./helpers";

/** The slot with the fault, and a slot known to work. */
export const BAD_SLOT: SlotNumber = 3;
const GOOD_SLOT: SlotNumber = 1;
const FAULT_AT = 5 * MINUTE;

/** The approved checks, with their real times. */
export const TIMED_CHECKS: readonly CheckDefinition[] = CHECK_IDS.map((id) => CHECKS[id]);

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

/** One diagnosis round without ask times, so swap answers stay unconfirmed: rank, ask, answer, until `shouldStop` says so. */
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

export interface LiveOptions {
  readonly seed?: string;
  /** Checks answered the wrong way round, every time they are asked. */
  readonly wrong?: readonly CheckId[];
  /** False: the partner answers swap checks without moving any battery. */
  readonly moves?: boolean;
  /** Put the batteries back after each swap check. */
  readonly restore?: boolean;
  /** Charge of each battery when it is put in a slot. Default: what it really has. */
  readonly spareSoc?: number;
  readonly suspectSoc?: number;
  /** The power goes 10 s after the first swap check is answered. */
  readonly powerCut?: "C1" | "C2";
}

export interface LiveResult {
  readonly ranking: ReturnType<typeof rank>;
  readonly asked: readonly AskedCheck[];
}

/**
 * One round in which the batteries really move and the readings show it. Each
 * check: asked, done 15 s later, answered 75 s after it was asked. Always ranks
 * on the live reading, as the app will.
 */
export function runLiveFlow(causeId: CauseId, options: LiveOptions = {}): LiveResult {
  const { seed = "seed-a", wrong = [], moves = true, restore = false, spareSoc, suspectSoc, powerCut } = options;
  const events = drafts(causeId, seed);
  const batteries = initialStation();
  const answers: AnswerObservation[] = [];
  const asked: AskedCheck[] = [];
  const firstAsk = FAULT_AT + 3 * MINUTE;
  let now = firstAsk;
  let cut = false;
  const place = (slot: SlotNumber, battery: typeof batteries.spareBattery, simTime: number, soc?: number): void => {
    events.push({ type: "battery_placed", stationId: STATION, simTime, slot, battery: { ...battery, soc: soc ?? null } });
  };

  for (;;) {
    const ranking = rank({
      reading: readStation(log(...events), STATION, now),
      history: readHistory(log(...events), STATION, firstAsk - MINUTE, now),
      affectedSlots: [BAD_SLOT],
      answers,
    });
    const history = { currentRound: 1, asked };
    const next = shouldStop(ranking, TIMED_CHECKS, history).stop ? null : nextCheck(ranking, TIMED_CHECKS, history);
    if (next === null) return { ranking, asked };

    const askedAtSimTime = now;
    const doneAt = now + 15 * SECOND;
    now += 75 * SECOND;
    const swap = isSwapCheck(next.id);
    let truth = truthfulAnswer(cut && powerCut !== undefined ? powerCut : causeId, next.id, askedAtSimTime - FAULT_AT, seed);
    if (swap && moves) {
      const target = next.id === "move_battery_to_good_slot" ? GOOD_SLOT : BAD_SLOT;
      if (target === GOOD_SLOT) place(target, batteries.slots[BAD_SLOT], doneAt, suspectSoc);
      else place(target, batteries.spareBattery, doneAt, spareSoc);
      const { light } = physicalView(log(...events), STATION, now).slots[target];
      truth = light === "charging" ? "charges" : "does_not_charge";
    }
    const value = wrong.includes(next.id) ? (OPPOSITE[truth] ?? truth) : truth;
    const given = answer(next.id, value, { askedAtSimTime, observedAtSimTime: now });
    answers.push(given);
    const outcome = isSwapCheck(next.id)
      ? confirmInCase({ ...given, checkId: next.id }, answers, readHistory(log(...events), STATION, firstAsk - MINUTE, now), [BAD_SLOT]).outcome
      : undefined;
    asked.push({ checkId: next.id, round: 1, answer: value, ...(outcome === undefined ? {} : { outcome }) });
    if (swap && moves && restore) {
      place(BAD_SLOT, batteries.slots[BAD_SLOT], now + SECOND);
      place(GOOD_SLOT, batteries.slots[GOOD_SLOT], now + SECOND);
      now += 40 * SECOND;
    }
    if (swap && powerCut !== undefined && !cut) {
      cut = true;
      events.push(inject(powerCut, null, now + 10 * SECOND));
      now += 20 * SECOND;
    }
  }
}
