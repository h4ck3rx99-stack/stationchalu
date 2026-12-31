import {
  CHECK_IDS,
  NOT_SURE_ANSWER,
  THRESHOLDS,
  type CheckAnswerOption,
  type CheckDefinition,
  type CheckId,
  type HazardStatus,
  type NotAllowedCondition,
  type NotAllowedConditionType,
} from "../types";
import { hazardFromReading, type TemperatureReading } from "./hazard";

/** Why a check is not allowed, in the order the reasons are reported. */
const CONDITIONS = {
  hazard_active: {
    type: "hazard_active",
    reasonHi: "खतरे की आशंका है, इसलिए सभी जांच रुकी हुई हैं।",
    reasonEn: "There may be a hazard, so all checks are stopped.",
  },
  battery_unfit_to_handle: {
    type: "battery_unfit_to_handle",
    reasonHi: "बैटरी या चार्जर का तापमान सामान्य से ज़्यादा है।",
    reasonEn: "The battery or charger temperature is above normal.",
  },
  reading_unknown: {
    type: "reading_unknown",
    reasonHi: "बैटरी या चार्जर का तापमान अभी पता नहीं है।",
    reasonEn: "The battery or charger temperature is not known right now.",
  },
  power_absent: {
    type: "power_absent",
    reasonHi: "स्टेशन में अभी बिजली नहीं है।",
    reasonEn: "The station has no power right now.",
  },
  slot_unavailable: {
    type: "slot_unavailable",
    reasonHi: "यह स्लॉट अभी उपलब्ध नहीं है।",
    reasonEn: "This slot is not available right now.",
  },
  no_other_slot: {
    type: "no_other_slot",
    reasonHi: "कोई दूसरा चालू स्लॉट खाली नहीं है।",
    reasonEn: "No other working slot is free.",
  },
  no_known_good_battery: {
    type: "no_known_good_battery",
    reasonHi: "जांच के लिए कोई चालू बैटरी नहीं है।",
    reasonEn: "There is no working battery to test with.",
  },
} as const satisfies Record<NotAllowedConditionType, NotAllowedCondition>;

const when = (...types: readonly NotAllowedConditionType[]): readonly NotAllowedCondition[] =>
  types.map((type) => CONDITIONS[type]);

const answers = (...options: readonly (readonly [string, string, string])[]): readonly CheckAnswerOption[] => [
  ...options.map(([id, labelHi, labelEn]) => ({ id, labelHi, labelEn })),
  { id: NOT_SURE_ANSWER, labelHi: "पक्का नहीं पता", labelEn: "Not sure" },
];

const chargesAnswers = answers(
  ["charges", "चार्ज हो रही है", "It charges"],
  ["does_not_charge", "चार्ज नहीं हो रही", "It does not charge"],
);

/**
 * The 8 approved partner checks (SPEC.md section 4). The answer ids are scored
 * by diagnosis, so renaming one is a contract change. Seconds are our own
 * assumptions.
 */
export const CHECKS: Readonly<Record<CheckId, CheckDefinition>> = {
  look_slot_light: {
    id: "look_slot_light",
    textHi: "कृपया देखकर बताइए, स्लॉट की लाइट किस रंग की है?",
    textEn: "Please look at the slot light. What colour is it?",
    picture: "checks/look_slot_light",
    answers: answers(["green", "हरी", "Green"], ["red", "लाल", "Red"], ["off", "लाइट नहीं जल रही", "Off"]),
    seconds: 10,
    notAllowedWhen: when("hazard_active"),
  },
  check_neighbour_power: {
    id: "check_neighbour_power",
    textHi: "कृपया देखिए, क्या आस-पास की दुकानों में बिजली आ रही है?",
    textEn: "Please look around. Do the neighbouring shops have power?",
    picture: "checks/check_neighbour_power",
    answers: answers(["yes", "हां, बिजली है", "Yes, they have power"], ["no", "नहीं, बिजली नहीं है", "No, they have no power"]),
    seconds: 20,
    notAllowedWhen: when("hazard_active"),
  },
  read_display_code: {
    id: "read_display_code",
    textHi: "कृपया स्क्रीन पर लिखा कोड पढ़कर बताइए या उसकी फोटो भेजिए।",
    textEn: "Please read the code on the display, or send a photo of it.",
    picture: "checks/read_display_code",
    answers: answers(
      ["code_shown", "कोड दिख रहा है", "A code is shown"],
      ["no_code", "कोई कोड नहीं है", "No code is shown"],
      ["blank", "स्क्रीन खाली है", "The display is blank"],
    ),
    seconds: 20,
    notAllowedWhen: when("hazard_active"),
  },
  move_battery_to_good_slot: {
    id: "move_battery_to_good_slot",
    textHi: "कृपया यह बैटरी किसी चालू स्लॉट में लगाकर देखिए। क्या यह वहां चार्ज होती है?",
    textEn: "Please move this battery to a slot that works. Does it charge there?",
    picture: "checks/move_battery_to_good_slot",
    answers: chargesAnswers,
    seconds: 60,
    notAllowedWhen: when("hazard_active", "battery_unfit_to_handle", "reading_unknown", "power_absent", "no_other_slot"),
  },
  put_good_battery_in_bad_slot: {
    id: "put_good_battery_in_bad_slot",
    textHi: "कृपया एक चालू बैटरी इस खराब स्लॉट में लगाकर देखिए। क्या वह चार्ज होती है?",
    textEn: "Please put a battery that works in this faulty slot. Does it charge?",
    picture: "checks/put_good_battery_in_bad_slot",
    answers: chargesAnswers,
    seconds: 60,
    notAllowedWhen: when(
      "hazard_active",
      "battery_unfit_to_handle",
      "reading_unknown",
      "power_absent",
      "slot_unavailable",
      "no_known_good_battery",
    ),
  },
  reseat_connector: {
    id: "reseat_connector",
    textHi: "कृपया स्लॉट का स्विच ऑफ करके कनेक्टर दोबारा लगाइए, फिर स्विच ऑन कीजिए। क्या अब बैटरी चार्ज होती है?",
    textEn: "Please switch the slot off, reseat the connector and switch it on. Does the battery charge?",
    picture: "checks/reseat_connector",
    answers: chargesAnswers,
    seconds: 45,
    notAllowedWhen: when("hazard_active", "battery_unfit_to_handle", "reading_unknown", "power_absent", "slot_unavailable"),
  },
  clear_vents: {
    id: "clear_vents",
    textHi: "कृपया हवा की जाली के आस-पास रखा सामान हटा दीजिए। क्या जाली ढकी हुई थी?",
    textEn: "Please clear any objects from around the vents. Were the vents blocked?",
    picture: "checks/clear_vents",
    answers: answers(["were_blocked", "हां, ढकी हुई थी", "Yes, they were blocked"], ["were_clear", "नहीं, खुली थी", "No, they were clear"]),
    seconds: 30,
    notAllowedWhen: when("hazard_active"),
  },
  check_router_light: {
    id: "check_router_light",
    textHi: "कृपया देखिए, क्या राउटर की लाइट जल रही है?",
    textEn: "Please look at the router. Is its light on?",
    picture: "checks/check_router_light",
    answers: answers(["on", "हां, जल रही है", "Yes, it is on"], ["off", "नहीं, बंद है", "No, it is off"]),
    seconds: 10,
    notAllowedWhen: when("hazard_active"),
  },
};

export interface CheckContext {
  readonly hazardStatus: HazardStatus;
  /** The slot being checked. Null temperatures mean unknown. */
  readonly slot: TemperatureReading;
  /** False only when a fresh reading says the slot cannot be used. */
  readonly slotAvailable: boolean;
  /** Null means unknown, which does not by itself mean the power is gone. */
  readonly supplyPresent: boolean | null;
  /** A free slot known to work, or null if there is none. */
  readonly otherGoodSlot: TemperatureReading | null;
  /** The slot holding a battery known to be good, or null if there is none. */
  readonly knownGoodBattery: TemperatureReading | null;
}

export type CheckPermission =
  | { readonly check: CheckDefinition; readonly allowed: true; readonly reason: null }
  | { readonly check: CheckDefinition; readonly allowed: false; readonly reason: NotAllowedCondition };

const isAbove = (value: number | null, limit: number): boolean => value !== null && value > limit;
const isUnknown = (value: number | null): boolean => value === null || Number.isNaN(value);

/** Every temperature the partner's hands would be near for this check. */
function temperatures(id: CheckId, context: CheckContext): { battery: (number | null)[]; charger: (number | null)[] } {
  const battery = [context.slot.batteryTemp];
  const charger = [context.slot.chargerTemp];
  if (id === "move_battery_to_good_slot" && context.otherGoodSlot) {
    charger.push(context.otherGoodSlot.chargerTemp);
  }
  if (id === "put_good_battery_in_bad_slot" && context.knownGoodBattery) {
    battery.push(context.knownGoodBattery.batteryTemp);
    charger.push(context.knownGoodBattery.chargerTemp);
  }
  return { battery, charger };
}

function applies(type: NotAllowedConditionType, id: CheckId, context: CheckContext): boolean {
  switch (type) {
    case "hazard_active": {
      const quiet = context.hazardStatus === "none" || context.hazardStatus === "signed_off";
      const nearby = [context.slot, context.otherGoodSlot, context.knownGoodBattery];
      return !quiet || nearby.some((reading) => reading !== null && hazardFromReading(reading).level === "hazard");
    }
    case "battery_unfit_to_handle": {
      const { battery, charger } = temperatures(id, context);
      return (
        battery.some((value) => isAbove(value, THRESHOLDS.batteryNormalMaxTempC)) ||
        charger.some((value) => isAbove(value, THRESHOLDS.chargerNormalMaxTempC))
      );
    }
    case "reading_unknown": {
      const { battery, charger } = temperatures(id, context);
      return [...battery, ...charger].some(isUnknown);
    }
    case "power_absent":
      return context.supplyPresent === false;
    case "slot_unavailable":
      return !context.slotAvailable;
    case "no_other_slot":
      return context.otherGoodSlot === null;
    case "no_known_good_battery":
      return context.knownGoodBattery === null;
  }
}

/** All 8 checks in stored order, each allowed or refused with its first reason. */
export function allowedChecks(context: CheckContext): readonly CheckPermission[] {
  return CHECK_IDS.map((id): CheckPermission => {
    const check = CHECKS[id];
    const reason = check.notAllowedWhen.find(({ type }) => applies(type, id, context));
    return reason ? { check, allowed: false, reason } : { check, allowed: true, reason: null };
  });
}
