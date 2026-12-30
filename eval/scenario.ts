/**
 * The contract between the evaluation harness (eval/run.ts) and a scenario
 * source. This file is meant to be enough on its own to write a source.
 *
 * A source owns the TRUTH and everything that follows from it: what is broken,
 * what the sensors show, how the station reacts to what people do, what the
 * partner answers (rightly or wrongly), and where drivers, stations and
 * technicians are. The harness owns the system under test and never looks at
 * the truth except to score. A source needs nothing from core/ but the types
 * imported below, and must not use core/sim.
 *
 * HOW TO PACKAGE A SOURCE
 * - One TypeScript file (the report prints the SHA-256 of that one file, so do
 *   not spread the logic over several).
 * - `export default` a `ScenarioSource`.
 * - Use `import type` for everything from this repo, by absolute path or a path
 *   relative to the file, so the file may live outside the repo.
 * - No clock, no network, no Math.random: everything comes from the seed. The
 *   same seed must give the same scenario and the same behaviour, so the same
 *   input gives the same report.
 * - Run it: npm run eval -- --source <file> --seeds 300
 *
 * TIME
 * Simulated milliseconds. The harness starts reading 180 s before `reportAt`
 * and time only moves forward: `read(at)` is called with non-decreasing `at`,
 * and every action is applied at a time no earlier than the last read. So a
 * source may simply keep mutable state and advance it inside `read`/`apply`.
 * The harness reads every 5 s while someone is working on the station, less
 * often while waiting, and may jump forward by many minutes or hours.
 *
 * WHAT THE HARNESS DOES, IN ORDER
 * 1. Classifies `reportText` for hazard words. Ambiguous text makes it ask the
 *    hazard question, answered by `hazardAnswer`. A clear hazard, or any
 *    reading over a hazard limit at any time, sends a technician at once.
 * 2. Otherwise diagnoses: it picks partner checks. For each it first does the
 *    physical part with `apply` (see WorldAction), waits the check's time, then
 *    calls `answer`.
 * 3. Acts: partner fix (`clear_vents`, `reseat_connector`, or retiring a
 *    battery), waiting for power, or a technician visit (`technician_repair`).
 * 4. After each fix attempt it asks `claimsFixed`, then runs the verification
 *    gate on your readings. The gate may ask for a battery that is not full;
 *    the harness then places a spare.
 *
 * READINGS (`read`)
 * Return a `StationReading` for `stationId` with `readAt === at`. The type is
 * in core/types.ts. Rules the system relies on:
 * - `lastSeen` (station and each slot) is when the values were observed. It
 *   equals `at` for fresh data, is older for stale data, and is null if never
 *   seen. Data older than 30 s counts as stale.
 * - A value you do not know is `null`, never 0 and never a healthy default.
 * - `errorCode` is the string "none" for a fresh reading with no error.
 * - `status` is "idle" | "charging" | "full" | "fault" | "offline".
 * - `battery` is `{ id, soc, inTest }` or null for an empty slot. Battery ids
 *   must stay with the battery when it moves.
 * The gate passes a slot only if, for 3 simulated minutes: readings are fresh,
 * supply is 207-253 V, current is above 0.5 A, charge rises by at least 0.2
 * points (reported in 0.1 steps), charger <= 55 C, battery <= 45 C, and no error code. A working slot
 * in your world must therefore be able to do all of that (for example current
 * about 8 A and at least 0.1% charge per minute, without
 * becoming full during a case unless you mean it to). Hazard limits: battery 60 C,
 * charger 85 C.
 *
 * ANSWERS (`answer`), by check id
 *   look_slot_light               green | red | off
 *   check_neighbour_power         yes | no
 *   read_display_code             code_shown | no_code | blank
 *   move_battery_to_good_slot     charges | does_not_charge
 *   put_good_battery_in_bad_slot  charges | does_not_charge
 *   reseat_connector              charges | does_not_charge
 *   clear_vents                   were_blocked | were_clear
 *   check_router_light            on | off
 * Every check also accepts "not_sure". A wrong answer is simply another id.
 */
import type {
  CauseId,
  CheckAnswerId,
  CheckId,
  Driver,
  SimTime,
  SlotNumber,
  Station,
  StationReading,
  Technician,
} from "../core/types";

/** The five groups the report is split by. */
export const CATEGORIES = [
  "one_known_cause",
  "two_faults",
  "unknown_cause",
  "wrong_answers",
  "stale_data",
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * Something a person physically does. `at` is when it takes effect.
 *
 * Batteries: the harness moves them with `remove_battery` then `place_battery`.
 * The harness removes a battery from the destination slot before placing one
 * there, and later puts moved batteries back. A battery id starting with
 * "spare-" is new to you: it is a spare the partner had lying around. Normally
 * treat it as a healthy, part-charged battery; a source may make some spares
 * full, which the system has to cope with.
 */
export type WorldAction =
  | { readonly type: "remove_battery"; readonly at: SimTime; readonly slot: SlotNumber; readonly batteryId: string }
  | { readonly type: "place_battery"; readonly at: SimTime; readonly slot: SlotNumber; readonly batteryId: string }
  /** The battery leaves the station for good. Remove it if it is still in a slot. */
  | { readonly type: "retire_battery"; readonly at: SimTime; readonly slot: SlotNumber | null; readonly batteryId: string }
  | { readonly type: "reseat_connector"; readonly at: SimTime; readonly slot: SlotNumber }
  | { readonly type: "clear_vents"; readonly at: SimTime; readonly slot: SlotNumber }
  /**
   * A technician finishes a visit. `suspectedCause` is what the system told
   * them; you decide what they really find and fix (for example everything
   * physical, or nothing for an outside power cut). Making a hazard safe is
   * part of the visit.
   */
  | {
      readonly type: "technician_repair";
      readonly at: SimTime;
      readonly suspectedCause: CauseId;
      readonly slots: readonly SlotNumber[];
    };

export interface Truth {
  /** True while anything you broke is still broken. Used to score closing. */
  readonly broken: boolean;
  /** True while something dangerous is really there. */
  readonly hazard: boolean;
}

/** One run of one scenario. Must be independent of other worlds. */
export interface World {
  read(at: SimTime): StationReading;
  apply(action: WorldAction): void;
  /** What the partner answers. `slot` is the slot the check is about, if any. */
  answer(
    checkId: CheckId,
    context: { readonly at: SimTime; readonly slot: SlotNumber | null },
  ): { readonly answer: CheckAnswerId; readonly detail?: string | null };
  /** Reply to "has any of this happened?"; null means no reply in time. */
  hazardAnswer(at: SimTime): "yes" | "no" | "not_sure" | null;
  /**
   * Would the partner tap "fixed" now? Asked after each fix attempt. It may be
   * wrong: this is what the "trust the tap" baseline closes on.
   */
  claimsFixed(at: SimTime): boolean;
  truth(at: SimTime): Truth;
}

export interface Scenario {
  readonly category: Category;
  /** A short description for the failure list, e.g. "C4 slot 3, spare full". */
  readonly label: string;
  /**
   * The causes really present, "C0" for a fault outside C1-C10. The top ranked
   * cause counts as correct if it is any of these.
   */
  readonly causes: readonly CauseId[];
  /**
   * False if the partner (with the approved checks) or waiting can fix it, so a
   * technician visit would be unnecessary.
   */
  readonly needsTechnician: boolean;
  readonly stationId: string;
  readonly reportAt: SimTime;
  /** The partner's words, in English, Hindi or Hinglish. May be empty. */
  readonly reportText: string;
  /** Slots the partner names; empty for the whole station or not known. */
  readonly reportedSlots: readonly SlotNumber[];
  /**
   * The area around the faulty station. `stations` includes the faulty one.
   * `stationClosed` lists stations that really cannot serve anyone (the faulty
   * one if it is wholly down).
   */
  readonly city: {
    readonly stations: readonly Station[];
    readonly drivers: readonly Driver[];
    readonly technicians: readonly Technician[];
    readonly stationClosed: readonly string[];
  };
  /** A fresh world in its starting state. Called once per strategy. */
  createWorld(): World;
}

export interface ScenarioSource {
  readonly name: string;
  /** "development" sources are for building the harness; their numbers prove nothing. */
  readonly kind: "development" | "held-out";
  /** `seed` runs from 1. Spread the categories roughly evenly. */
  scenario(seed: number): Scenario;
}
