/**
 * The wording for every reason and refusal the server can give, by code. The
 * partner screen shows only these, never the server's English message.
 */
import { LATE_DANGER_ANSWER, MESSAGE_NOT_SENT } from "../../core/safety/templates";
import type { Reason } from "../engine";

export type Lang = "hi" | "en";
export interface Words {
  readonly hi: string;
  readonly en: string;
}

type Facts = Pick<Reason, "slot" | "measured" | "unit">;
type Wording = Words | ((facts: Facts) => Words);

const inSlot = ({ slot }: Facts): Words =>
  slot === null ? { hi: "स्टेशन में", en: "The station" } : { hi: `स्लॉट ${slot} में`, en: `Slot ${slot}` };
const ofSlot = ({ slot }: Facts): Words =>
  slot === null ? { hi: "स्टेशन का", en: "the station" } : { hi: `स्लॉट ${slot} का`, en: `slot ${slot}` };
/** "0 A", or nothing when it was not measured. The space never breaks: "0" and "A" stay on one line. */
const value = ({ measured, unit }: Facts): string =>
  typeof measured === "number" ? `${Math.round(measured * 10) / 10}${unit === "%" ? "" : "\u00a0"}${unit ?? ""}` : "";
const withValue = (text: string, facts: Facts): string => (value(facts) === "" ? text : `${text}: ${value(facts)}`);

const NOT_POSSIBLE: Words = { hi: "यह अभी नहीं हो सकता। थोड़ी देर बाद फिर कोशिश करें।", en: "This is not possible right now. Try again in a moment." };
const HAZARD_FIRST: Words = { hi: "पहले खतरे वाली बात पूरी होनी चाहिए। किसी भी चीज़ को हाथ न लगाएं।", en: "The danger has to be dealt with first. Do not touch anything." };

export const REASONS: Readonly<Record<string, Wording>> = {
  // ---- What the gate sees --------------------------------------------------
  ok: { hi: "ठीक है।", en: "Good." },
  good_so_far: { hi: "अभी तक ठीक है।", en: "Good so far." },
  no_readings_yet: { hi: "जांच शुरू होने के बाद से कोई रीडिंग नहीं आई है।", en: "No readings since the check began." },
  still_watching: { hi: "अभी तक ठीक है। पूरे 3 मिनट देखना ज़रूरी है।", en: "Good so far. It has to hold for 3 minutes." },
  waiting_for_readings: { hi: "नई रीडिंग नहीं आ रही है। इंतज़ार है।", en: "New readings have stopped. Waiting for them." },
  still_offline: { hi: "स्टेशन अभी भी ऑफ़लाइन है।", en: "The station is still offline." },
  readings_incomplete: { hi: "कुछ रीडिंग नहीं मिली हैं।", en: "Some readings are missing." },
  no_supply: { hi: "स्टेशन में बिजली नहीं आ रही है।", en: "The station has no power supply." },
  supply_out_of_range: (f) => ({
    hi: `${withValue("वोल्टेज सही सीमा में नहीं है", f)}। 207 से 253 V चाहिए।`,
    en: `${withValue("The supply voltage is out of range", f)}. It needs 207 to 253 V.`,
  }),
  supply_unknown: { hi: "वोल्टेज का पता नहीं चल रहा है।", en: "The supply voltage is unknown." },
  no_current: (f) => ({
    hi: `${inSlot(f).hi} करंट नहीं आ रहा है${value(f) === "" ? "" : `, ${value(f)}`}।`,
    en: `${inSlot(f).en}: no current${value(f) === "" ? "" : `, ${value(f)}`}.`,
  }),
  low_current: (f) => ({
    hi: `${withValue(`${inSlot(f).hi} करंट बहुत कम है`, f)}।`,
    en: `${withValue(`${inSlot(f).en}: the current is too low`, f)}.`,
  }),
  current_unknown: (f) => ({ hi: `${inSlot(f).hi} करंट का पता नहीं चल रहा है।`, en: `${inSlot(f).en}: the current is unknown.` }),
  battery_full: (f) => ({
    hi: `${inSlot(f).hi} लगी बैटरी पूरी चार्ज है, इसलिए जांच नहीं हो सकती।`,
    en: `${inSlot(f).en}: the battery is full, so it cannot show charging.`,
  }),
  charge_fell: (f) => ({ hi: `${inSlot(f).hi} बैटरी का चार्ज घट गया है।`, en: `${inSlot(f).en}: the battery lost charge.` }),
  charge_not_rising: (f) => ({ hi: `${inSlot(f).hi} बैटरी का चार्ज नहीं बढ़ रहा है।`, en: `${inSlot(f).en}: the charge is not rising.` }),
  charge_unknown: (f) => ({ hi: `${inSlot(f).hi} बैटरी के चार्ज का पता नहीं चल रहा है।`, en: `${inSlot(f).en}: the charge is unknown.` }),
  charger_hot: (f) => ({ hi: `${withValue(`${ofSlot(f).hi} चार्जर गर्म है`, f)}।`, en: `${withValue(`The charger of ${ofSlot(f).en} is hot`, f)}.` }),
  battery_hot: (f) => ({ hi: `${withValue(`${inSlot(f).hi} बैटरी गर्म है`, f)}।`, en: `${withValue(`${inSlot(f).en}: the battery is hot`, f)}.` }),
  over_hazard_limit: (f) => ({
    hi: `${withValue(`${inSlot(f).hi} तापमान खतरे की सीमा से ऊपर है`, f)}। दूर रहें।`,
    en: `${withValue(`${inSlot(f).en}: over the danger limit`, f)}. Keep away.`,
  }),
  temperature_unknown: (f) => ({
    hi: `${ofSlot(f).hi} तापमान पता नहीं है। अभी हाथ न लगाएं।`,
    en: `The temperature of ${ofSlot(f).en} is unknown. Do not touch it yet.`,
  }),
  error_code: (f) => ({
    hi: `${inSlot(f).hi} गड़बड़ी का कोड है${f.measured === null ? "" : `: ${f.measured}`}।`,
    en: `${inSlot(f).en} shows an error code${f.measured === null ? "" : `: ${f.measured}`}.`,
  }),
  slot_fault: (f) => ({ hi: `${inSlot(f).hi} गड़बड़ी दिख रही है।`, en: `${inSlot(f).en} reports a fault.` }),
  error_unknown: (f) => ({ hi: `${inSlot(f).hi} गड़बड़ी है या नहीं, पता नहीं चल रहा है।`, en: `${inSlot(f).en}: we cannot see if there is an error.` }),
  cannot_verify: {
    hi: "रीडिंग पूरी नहीं मिलीं, इसलिए पता नहीं चला कि स्टेशन ठीक हुआ या नहीं।",
    en: "Too few readings came, so we cannot tell if it is fixed.",
  },

  // ---- What has to be done first. The phone shows the stored text of these. --
  insert_battery: (f) => ({ hi: `${inSlot(f).hi} बैटरी लगानी है।`, en: `${inSlot(f).en} needs a battery.` }),
  replace_full_battery: (f) => ({ hi: `${inSlot(f).hi} ऐसी बैटरी चाहिए जो पूरी चार्ज न हो।`, en: `${inSlot(f).en} needs a battery that is not full.` }),
  replace_unreadable_battery: (f) => ({ hi: `${inSlot(f).hi} दूसरी बैटरी चाहिए।`, en: `${inSlot(f).en} needs another battery.` }),
  retire_bad_battery: { hi: "खराब बैटरी को अलग रखना है।", en: "The bad battery has to be put aside." },
  remove_retired_battery: { hi: "जो बैटरी इस्तेमाल में नहीं है, उसे निकालना है।", en: "A battery that is out of service has to come out." },
  make_safe: (f) => ({ hi: `${inSlot(f).hi} बहुत गर्मी है। दूर रहें।`, en: `${inSlot(f).en} is very hot. Keep away.` }),
  sign_off_hazard: HAZARD_FIRST,
  wait: { hi: "कृपया इंतज़ार करें और अभी हाथ न लगाएं।", en: "Please wait, and do not touch it for now." },

  // ---- Why something was refused -------------------------------------------
  still_broken: { hi: "रीडिंग में गड़बड़ी अभी भी दिख रही है।", en: "The readings still show the fault." },
  still_checking: { hi: "रीडिंग की जांच अभी चल रही है।", en: "The readings are still being checked." },
  not_done: { hi: "पहले यह काम कर लीजिए, या टेक्नीशियन बुलाइए।", en: "Please do this step first, or ask for a technician." },
  bad_answer: { hi: "कृपया दिए गए जवाबों में से एक चुनें।", en: "Please choose one of the answers shown." },
  no_case: { hi: "अभी कोई खुली शिकायत नहीं है।", en: "There is no open case right now." },
  hazard_open: HAZARD_FIRST,
  question_changed: { hi: "सवाल बदल गया है। कृपया फिर से देखिए।", en: "The question has changed. Please look again." },
  power_question_open: { hi: "पहले बताइए, क्या बिजली वापस आ गई है?", en: "First tell us: is the power back?" },
  neighbour_question_open: { hi: "पहले बताइए, क्या आपके पास वाली दुकानों या घरों में बिजली है?", en: "First tell us: do the shops or houses next to you have power?" },
  power_question_over: { hi: "अब इस सवाल की ज़रूरत नहीं है। कृपया फिर से देखिए।", en: "This question is not needed any more. Please look again." },
  too_soon: { hi: "कृपया पूरी सूची पढ़कर जवाब दीजिए।", en: "Please read the whole list, then answer." },
  not_asked: { hi: "अभी यह सवाल नहीं पूछा गया है।", en: "This question is not open any more." },
  slot_needed: { hi: "पहले स्लॉट चुनिए।", en: "Choose a slot for this fault." },
  no_battery: (f) => ({ hi: `${inSlot(f).hi} कोई बैटरी नहीं है।`, en: "There is no battery in that slot." }),
  already_broken: { hi: "यह खराबी पहले से है।", en: "This fault is already there." },
  no_fault: { hi: "यह खराबी अब नहीं है।", en: "This fault is already repaired." },
  same_slot: { hi: "दो अलग स्लॉट चुनिए।", en: "Choose two different slots." },
  too_hot: (f) => ({ hi: `${withValue(`${inSlot(f).hi} बहुत गर्मी है`, f)}। हाथ न लगाएं।`, en: `${withValue(`${inSlot(f).en} is too hot to touch`, f)}. Keep away.` }),
  no_technician: { hi: "अभी कोई टेक्नीशियन रास्ते में नहीं है।", en: "No technician is on the way." },
  already_here: { hi: "टेक्नीशियन पहुंच चुका है।", en: "The technician is already here." },
  not_here: { hi: "इसके लिए टेक्नीशियन का स्टेशन पर होना ज़रूरी है।", en: "A technician must be at the station for this." },
  already_checking: { hi: "रीडिंग की जांच पहले से चल रही है।", en: "The readings are already being checked." },
  not_cooling: (f) => ({ hi: `${withValue(`${inSlot(f).hi} गर्मी कम नहीं हो रही`, f)}।`, en: `${withValue(`${inSlot(f).en} is hot and not cooling yet`, f)}.` }),
  hot_and_silent: (f) => ({
    hi: `${inSlot(f).hi} आखिरी रीडिंग में बहुत गर्मी थी। रीडिंग लौटने तक इंतज़ार करें।`,
    en: `${inSlot(f).en} was hot when its readings stopped. Wait until they are back.`,
  }),
  hazard_in_note: { hi: "नोट में खतरे की बात है, इसलिए खतरा अभी खुला है।", en: "The note describes a danger, so the danger stays open." },
  technician_already_sent: { hi: "टेक्नीशियन पहले ही भेजा जा चुका है।", en: "A technician has already been sent." },
  session_full: { hi: "यह डेमो भर गया है। आगे बढ़ने के लिए इसे फिर से शुरू करें।", en: "This demo session is full. Reset it to go on." },
  check_limit: { hi: "इस शिकायत में और जांच नहीं हो सकती।", en: "No more checks are possible in this case." },
  too_late: { hi: "यह शिकायत बहुत पुरानी है। नई शिकायत बताइए।", en: "This case is too old. Report a new problem." },
  not_possible: NOT_POSSIBLE,
  not_allowed: NOT_POSSIBLE,
  wrong_state: NOT_POSSIBLE,
  bad_time: NOT_POSSIBLE,

  // ---- The server itself ---------------------------------------------------
  busy: { hi: "सर्वर व्यस्त है। थोड़ी देर बाद फिर कोशिश करें।", en: "The server is busy. Try again in a moment." },
  internal: { hi: "सर्वर में गड़बड़ी है। थोड़ी देर बाद फिर कोशिश करें।", en: "The server has a problem. Try again in a moment." },
  not_sent_yet: MESSAGE_NOT_SENT,
  late_danger_answer: LATE_DANGER_ANSWER,
  data_unreachable: { hi: "अभी स्टेशन का डेटा नहीं मिल रहा है। फिर कोशिश करें।", en: "We cannot reach the station data right now. Try again." },
  too_many_sessions: { hi: "अभी बहुत लोग यह डेमो खोल रहे हैं। एक मिनट बाद फिर कोशिश करें।", en: "Many people are opening this demo. Try again in a minute." },
  too_long: { hi: "संदेश बहुत लंबा है। कृपया छोटा लिखें।", en: "The message is too long. Please shorten it." },
  no_session: { hi: "डेमो फिर से शुरू हो रहा है।", en: "The demo is starting again." },
  bad_command: NOT_POSSIBLE,
  bad_json: NOT_POSSIBLE,
  not_json: NOT_POSSIBLE,
  /** Our own code: the server could not be reached. */
  offline: { hi: "इंटरनेट नहीं है। जुड़ते ही यह स्क्रीन अपने आप चलेगी।", en: "No connection. The screen goes on by itself when it is back." },
};

const NO_FACTS: Facts = { slot: null, measured: null, unit: null };

/** The words for a reason. An unknown code gets a plain line, never the English message. */
export function wordsFor(code: string, facts: Facts = NO_FACTS): Words {
  const wording = Object.hasOwn(REASONS, code) ? REASONS[code] : NOT_POSSIBLE;
  return typeof wording === "function" ? wording(facts) : wording;
}

export function reasonWords(reason: Reason): Words {
  return wordsFor(reason.code, reason);
}

/** What a reply means for the person who tapped: the reason if there is one, else the error's code. */
export function replyWords(reply: { readonly reason: Reason | null; readonly error: { readonly code: string } | null } | null): Words {
  if (reply === null) return wordsFor("offline");
  return reply.reason !== null ? reasonWords(reply.reason) : wordsFor(reply.error?.code ?? "not_possible");
}
