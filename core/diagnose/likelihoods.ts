/**
 * THESE NUMBERS ARE OUR ASSUMPTIONS. They come from reasoning about how each
 * cause behaves, not from measured data, real Battery Smart records or the
 * simulator. They need review against real cases before real use.
 *
 * How to read a row: "if the cause at the top of the column were true, how
 * often would we see this?" For each cause, the rows of one block add up to 1.
 * No entry is 0, so no single observation can rule a cause out for good.
 */
import { CAUSE_IDS, type CauseId, type CheckId } from "../types";
import type { SwapCheckId } from "./confirm";

export type FeatureId =
  | "link"
  | "supply"
  | "spread"
  | "current"
  | "batteryVoltage"
  | "chargerTemp"
  | "batteryTemp"
  | "error";

export type EvidenceId = FeatureId | CheckId;

export interface LikelihoodRow {
  readonly reason: string;
  readonly p: Readonly<Record<CauseId, number>>;
}

export type LikelihoodBlock = Readonly<Record<string, LikelihoodRow>>;

/** "Something else" never drops below this, so we can always say "not sure". */
export const C0_FLOOR = 0.02;

/**
 * Our assumption: if a fix for a cause fails verification, there is a 1 in 20
 * chance that the cause was right and only the fix was bad.
 */
export const FAILED_FIX_FACTOR = 0.05;

/**
 * Our assumption: 1 in 10 answers to a battery swap or reseat check is the
 * wrong way round. These checks have several steps, and it is easy to pick up
 * the wrong battery, use the wrong slot or look before charging has started.
 */
export const PARTNER_MISTAKE_RATE = 0.1;
/**
 * Our assumption: 1 in 20 when the readings agree with a swap answer. They
 * rule out a misread light, but not that the "good" slot or battery was itself bad.
 */
export const CONFIRMED_MISTAKE_RATE = 0.05;
/**
 * Our assumption: 1 in 5, twice the usual rate, when the readings cannot back
 * up a swap answer. Often that means the battery never moved as asked.
 */
export const UNCONFIRMED_MISTAKE_RATE = 0.2;

/** How common each cause is before we know anything. Adds up to 1. */
export const PRIORS: Readonly<Record<CauseId, { readonly p: number; readonly reason: string }>> = {
  C0: { p: 0.05, reason: "Our list is not complete." },
  C1: { p: 0.12, reason: "Area power cuts are common." },
  C2: { p: 0.08, reason: "A trip at one station is less common than an area cut." },
  C3: { p: 0.08, reason: "Low voltage happens on weak feeders at busy hours." },
  C4: { p: 0.17, reason: "Eight chargers work hard all day, so one failing is common." },
  C5: { p: 0.1, reason: "Dust and blocked vents are common in small shops." },
  C6: { p: 0.16, reason: "Connectors are plugged in and out many times a day." },
  C7: { p: 0.08, reason: "Battery protection trips now and then." },
  C8: { p: 0.08, reason: "Some batteries come back run right down." },
  C9: { p: 0.02, reason: "Rare, and handled by the hazard path." },
  C10: { p: 0.06, reason: "Network drops happen, but few of them become a report." },
};

type ElevenNumbers = readonly [
  number, number, number, number, number, number, number, number, number, number, number,
];

/** Numbers are in the order C0, C1, C2, C3, C4, C5, C6, C7, C8, C9, C10. */
function row(numbers: ElevenNumbers, reason: string): LikelihoodRow {
  const p = Object.fromEntries(CAUSE_IDS.map((id, i) => [id, numbers[i]])) as Record<CauseId, number>;
  return { reason, p };
}

/**
 * Allows for a partner's mistake in a check with two answers. The rows are
 * written for a check done correctly; this mixes in the opposite answer:
 * P(answer) = P(correct) x (1 - rate) + P(opposite) x rate.
 */
function withMistakes<Id extends string>(
  block: Readonly<Record<Id, LikelihoodRow>>,
  rate: number,
): Readonly<Record<Id, LikelihoodRow>> {
  const mixed = (p: number): number => p * (1 - rate) + (1 - p) * rate;
  return Object.fromEntries(
    Object.entries<LikelihoodRow>(block).map(([id, { reason, p }]) => [
      id,
      {
        reason,
        p: Object.fromEntries(CAUSE_IDS.map((cause) => [cause, mixed(p[cause])])),
      },
    ]),
  ) as Record<Id, LikelihoodRow>;
}

/** The two battery swaps, as if every answer were right. */
const SWAP_ROWS = {
  move_battery_to_good_slot: {
    charges: row([0.6, 0.03, 0.03, 0.35, 0.95, 0.93, 0.93, 0.05, 0.15, 0.45, 0.93],
      "The battery works elsewhere, so the fault stays with the slot."),
    does_not_charge: row([0.4, 0.97, 0.97, 0.65, 0.05, 0.07, 0.07, 0.95, 0.85, 0.55, 0.07],
      "The same battery fails in a good slot, so the battery is at fault."),
  },
  put_good_battery_in_bad_slot: {
    charges: row([0.5, 0.03, 0.03, 0.35, 0.04, 0.2, 0.3, 0.95, 0.94, 0.85, 0.95],
      "The slot can charge a good battery, so the first battery was at fault."),
    does_not_charge: row([0.5, 0.97, 0.97, 0.65, 0.96, 0.8, 0.7, 0.05, 0.06, 0.15, 0.05],
      "The slot fails with any battery: the definition of a failed charger."),
  },
} as const satisfies Record<string, LikelihoodBlock>;

/**
 * The swap rows once we have compared the answer with the readings. A conflict
 * has no rows: that answer is not counted.
 */
const SWAP_LIKELIHOODS = {
  confirmed: {
    move_battery_to_good_slot: withMistakes(SWAP_ROWS.move_battery_to_good_slot, CONFIRMED_MISTAKE_RATE),
    put_good_battery_in_bad_slot: withMistakes(SWAP_ROWS.put_good_battery_in_bad_slot, CONFIRMED_MISTAKE_RATE),
  },
  unconfirmed: {
    move_battery_to_good_slot: withMistakes(SWAP_ROWS.move_battery_to_good_slot, UNCONFIRMED_MISTAKE_RATE),
    put_good_battery_in_bad_slot: withMistakes(SWAP_ROWS.put_good_battery_in_bad_slot, UNCONFIRMED_MISTAKE_RATE),
  },
} as const;

export const LIKELIHOODS = {
  // ---- From the readings ---------------------------------------------------
  link: {
    //         C0    C1    C2    C3    C4    C5    C6    C7    C8    C9    C10
    ok: row([0.85, 0.85, 0.85, 0.85, 0.85, 0.85, 0.85, 0.85, 0.85, 0.85, 0.03],
      "Fresh readings mean the station is not offline."),
    down: row([0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.97],
      "Stale means unknown: it points to C10 and is the same for every other cause."),
  },
  supply: {
    absent: row([0.05, 0.97, 0.97, 0.04, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01],
      "Only a power cut or a trip removes the whole supply. It cannot tell C1 from C2."),
    out_of_range: row([0.1, 0.02, 0.02, 0.9, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04],
      "Supply present but outside the range is the definition of C3."),
    in_range: row([0.85, 0.01, 0.01, 0.06, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95],
      "A good supply clears C1 and C2, and nearly clears C3."),
  },
  spread: {
    one: row([0.5, 0.03, 0.03, 0.05, 0.9, 0.8, 0.9, 0.93, 0.9, 0.93, 0.5],
      "Charger, connector and battery faults stay in one slot."),
    few: row([0.25, 0.07, 0.07, 0.2, 0.08, 0.17, 0.08, 0.06, 0.08, 0.06, 0.25],
      "Two or three slots: weak evidence; heat can spread to the next slot."),
    many: row([0.25, 0.9, 0.9, 0.75, 0.02, 0.03, 0.02, 0.01, 0.02, 0.01, 0.25],
      "Half the station or more points to something shared, such as supply."),
  },
  current: {
    none: row([0.4, 0.97, 0.97, 0.45, 0.9, 0.6, 0.35, 0.9, 0.15, 0.35, 0.02],
      "A dead charger or a battery that has cut itself off passes no current."),
    trickle: row([0.15, 0.01, 0.01, 0.2, 0.04, 0.15, 0.05, 0.05, 0.8, 0.1, 0.02],
      "A deeply discharged battery is first fed a tiny current."),
    intermittent: row([0.15, 0.01, 0.01, 0.25, 0.03, 0.15, 0.55, 0.03, 0.02, 0.1, 0.02],
      "Current that drops in and out is the main sign of a loose connector."),
    normal: row([0.3, 0.01, 0.01, 0.1, 0.03, 0.1, 0.05, 0.02, 0.03, 0.45, 0.94],
      "Normal charging fits an offline station, or a hot battery still charging."),
  },
  batteryVoltage: {
    zero: row([0.15, 0.2, 0.2, 0.05, 0.35, 0.05, 0.4, 0.45, 0.05, 0.03, 0.01],
      "Protection can open the battery's output, a loose contact reads nothing, and a dead charger often cannot measure, because the meter is part of it."),
    very_low: row([0.1, 0.05, 0.05, 0.1, 0.03, 0.02, 0.05, 0.1, 0.9, 0.02, 0.01],
      "Very low but not zero is the definition of a deeply discharged battery."),
    normal: row([0.75, 0.75, 0.75, 0.85, 0.62, 0.93, 0.55, 0.45, 0.05, 0.95, 0.98],
      "A normal voltage nearly clears C8. It says less about C7, because some protection trips block only charging and leave the voltage in place."),
  },
  chargerTemp: {
    normal: row([0.85, 0.92, 0.92, 0.85, 0.88, 0.03, 0.92, 0.92, 0.92, 0.6, 0.92],
      "A cool charger is not an overheated one."),
    warm: row([0.1, 0.07, 0.07, 0.12, 0.08, 0.12, 0.07, 0.07, 0.07, 0.3, 0.07],
      "Warm is common in summer, so it says little."),
    overheated: row([0.05, 0.01, 0.01, 0.03, 0.04, 0.85, 0.01, 0.01, 0.01, 0.1, 0.01],
      "Over the overheating limit is the definition of C5."),
  },
  batteryTemp: {
    normal: row([0.9, 0.95, 0.95, 0.95, 0.95, 0.75, 0.95, 0.85, 0.95, 0.02, 0.95],
      "A cool battery is not an overheating one."),
    hot: row([0.08, 0.045, 0.045, 0.045, 0.045, 0.23, 0.045, 0.13, 0.045, 0.08, 0.045],
      "Hot but under the hazard limit: a hot charger next to it can do this."),
    hazard: row([0.02, 0.005, 0.005, 0.005, 0.005, 0.02, 0.005, 0.02, 0.005, 0.9, 0.005],
      "Over the hazard limit is the definition of C9."),
  },
  error: {
    none: row([0.6, 0.85, 0.85, 0.4, 0.25, 0.15, 0.6, 0.3, 0.5, 0.2, 0.97],
      "Loose connectors and weak batteries often give no code."),
    present: row([0.4, 0.15, 0.15, 0.6, 0.75, 0.85, 0.4, 0.7, 0.5, 0.8, 0.03],
      "Chargers usually report their own faults. We use only that a code exists, not its meaning."),
  },

  // ---- From the partner's answers ------------------------------------------
  look_slot_light: {
    //            C0    C1    C2    C3    C4    C5    C6    C7    C8    C9    C10
    green: row([0.35, 0.02, 0.02, 0.25, 0.05, 0.08, 0.3, 0.07, 0.4, 0.15, 0.95],
      "Normal lights while readings are missing mean only the network is down."),
    red: row([0.3, 0.03, 0.03, 0.45, 0.45, 0.77, 0.3, 0.73, 0.35, 0.75, 0.03],
      "The charger has power and has seen a fault."),
    off: row([0.35, 0.95, 0.95, 0.3, 0.5, 0.15, 0.4, 0.2, 0.25, 0.1, 0.02],
      "No light: no power, or a dead charger."),
  },
  check_neighbour_power: {
    yes: row([0.9, 0.04, 0.95, 0.85, 0.93, 0.93, 0.93, 0.93, 0.93, 0.93, 0.93],
      "Neighbours with power rule out an area cut. This is what splits C2 from C1."),
    no: row([0.1, 0.96, 0.05, 0.15, 0.07, 0.07, 0.07, 0.07, 0.07, 0.07, 0.07],
      "Neighbours dark too is the definition of an area cut."),
  },
  read_display_code: {
    code_shown: row([0.3, 0.02, 0.02, 0.5, 0.55, 0.83, 0.35, 0.68, 0.48, 0.8, 0.03],
      "The charger is reporting a fault of its own or of the battery."),
    no_code: row([0.5, 0.03, 0.03, 0.35, 0.15, 0.12, 0.5, 0.27, 0.47, 0.15, 0.95],
      "Display on with no code: the charger sees nothing wrong."),
    blank: row([0.2, 0.95, 0.95, 0.15, 0.3, 0.05, 0.15, 0.05, 0.05, 0.05, 0.02],
      "A blank display means no power, or a dead charger."),
  },
  // The next three allow for partner mistakes: see PARTNER_MISTAKE_RATE. Once a
  // swap answer is in, SWAP_LIKELIHOODS replaces the first two.
  move_battery_to_good_slot: withMistakes(SWAP_ROWS.move_battery_to_good_slot, PARTNER_MISTAKE_RATE),
  put_good_battery_in_bad_slot: withMistakes(SWAP_ROWS.put_good_battery_in_bad_slot, PARTNER_MISTAKE_RATE),
  reseat_connector: withMistakes({
    charges: row([0.15, 0.02, 0.02, 0.15, 0.06, 0.15, 0.8, 0.1, 0.06, 0.1, 0.93],
      "Improving after reseating is a main sign of a loose connector."),
    does_not_charge: row([0.85, 0.98, 0.98, 0.85, 0.94, 0.85, 0.2, 0.9, 0.94, 0.9, 0.07],
      "Reseating fixes most loose connectors, but not a badly worn one."),
  }, PARTNER_MISTAKE_RATE),
  clear_vents: {
    were_blocked: row([0.15, 0.12, 0.12, 0.12, 0.12, 0.8, 0.12, 0.12, 0.12, 0.25, 0.12],
      "Blocked vents are the usual reason for overheating, but some are blocked anyway."),
    were_clear: row([0.85, 0.88, 0.88, 0.88, 0.88, 0.2, 0.88, 0.88, 0.88, 0.75, 0.88],
      "Clear vents make overheating less likely."),
  },
  check_router_light: {
    on: row([0.85, 0.05, 0.05, 0.8, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.45],
      "A lit router shows the station has power."),
    off: row([0.15, 0.95, 0.95, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.55],
      "A dark router: no power at the station, or the router itself has failed."),
  },
} as const satisfies Record<EvidenceId, LikelihoodBlock>;

/** Looks up a block with plain string keys, for values that arrive at run time. */
export function likelihoodBlock(id: EvidenceId): LikelihoodBlock {
  return LIKELIHOODS[id];
}

/**
 * P(any of these values | cause). Normally one value; more than one when a
 * reading narrows a feature down without settling it. Null when a value is
 * not in the table, which callers must treat as no evidence.
 */
export function likelihood(
  id: EvidenceId,
  values: readonly string[],
  causeId: CauseId,
  /** For a swap answer: did the readings back it up? */
  backing?: "confirmed" | "unconfirmed",
): number | null {
  const block: LikelihoodBlock =
    backing !== undefined && Object.hasOwn(SWAP_ROWS, id)
      ? SWAP_LIKELIHOODS[backing][id as SwapCheckId]
      : likelihoodBlock(id);
  let total = 0;
  for (const value of values) {
    if (!Object.hasOwn(block, value)) return null;
    total += block[value].p[causeId];
  }
  return values.length === 0 ? null : total;
}

/** False for "not_sure" and for any answer id the table does not know. */
export function isModelledAnswer(checkId: CheckId, answer: string): boolean {
  return Object.hasOwn(likelihoodBlock(checkId), answer);
}
