/** The technician's screen in Hindi and English. */
import type { CauseId, CheckId, PartId } from "../../core/types";
import { CAUSE_NAMES } from "./names";
import type { Words } from "./reasons";

const CAUSES_HI: Readonly<Record<CauseId, string>> = {
  C0: "कुछ और",
  C1: "इलाके में बिजली कटौती",
  C2: "स्टेशन की सप्लाई ट्रिप",
  C3: "वोल्टेज कम या अस्थिर",
  C4: "चार्जर खराब",
  C5: "चार्जर ज़्यादा गर्म",
  C6: "कनेक्टर ढीला या गंदा",
  C7: "बैटरी प्रोटेक्शन की खराबी",
  C8: "बैटरी बहुत ज़्यादा डिस्चार्ज",
  C9: "बैटरी ज़्यादा गर्म",
  C10: "सिर्फ़ स्टेशन ऑफ़लाइन",
};
export const causeWords = (id: CauseId): Words => ({ hi: CAUSES_HI[id], en: CAUSE_NAMES[id] });

export const PARTS: Readonly<Record<PartId, Words>> = {
  charger_module: { hi: "चार्जर मॉड्यूल", en: "Charger module" },
  connector: { hi: "कनेक्टर", en: "Connector" },
  battery: { hi: "बैटरी", en: "Battery" },
  router: { hi: "राउटर", en: "Router" },
  supply_unit: { hi: "सप्लाई यूनिट", en: "Supply unit" },
  none: { hi: "किसी पुर्ज़े की ज़रूरत नहीं", en: "No part needed" },
};

export const CHECKS_DONE: Readonly<Record<CheckId, Words>> = {
  look_slot_light: { hi: "स्लॉट की लाइट", en: "Slot light" },
  check_neighbour_power: { hi: "आस-पास बिजली", en: "Power at the neighbours" },
  read_display_code: { hi: "स्क्रीन का कोड", en: "Display code" },
  move_battery_to_good_slot: { hi: "यह बैटरी, चालू स्लॉट में", en: "This battery in a good slot" },
  put_good_battery_in_bad_slot: { hi: "चालू बैटरी, इस स्लॉट में", en: "Good battery in this slot" },
  reseat_connector: { hi: "कनेक्टर दोबारा लगाया", en: "Connector reseated" },
  clear_vents: { hi: "हवा की जाली", en: "Vents" },
  check_router_light: { hi: "राउटर की लाइट", en: "Router light" },
};

/** By answer id. The ids are shared by the checks, and mean the same in each. */
export const ANSWERS: Readonly<Record<string, Words>> = {
  charges: { hi: "चार्ज हुई", en: "Charges" },
  does_not_charge: { hi: "चार्ज नहीं हुई", en: "Does not charge" },
  green: { hi: "हरी", en: "Green" },
  red: { hi: "लाल", en: "Red" },
  off: { hi: "बंद", en: "Off" },
  on: { hi: "चालू", en: "On" },
  yes: { hi: "हां", en: "Yes" },
  no: { hi: "नहीं", en: "No" },
  code_shown: { hi: "कोड दिखा", en: "A code is shown" },
  no_code: { hi: "कोई कोड नहीं", en: "No code" },
  blank: { hi: "स्क्रीन खाली", en: "Blank" },
  were_blocked: { hi: "ढकी हुई थी", en: "Were blocked" },
  were_clear: { hi: "खुली थी", en: "Were clear" },
  not_sure: { hi: "पक्का नहीं पता", en: "Not sure" },
};
const NO_ANSWER: Words = { hi: "जवाब नहीं", en: "No answer" };
export const answerWords = (id: string | null): Words => (id !== null && Object.hasOwn(ANSWERS, id) ? ANSWERS[id] : NO_ANSWER);

export const OUTCOMES = {
  confirmed: { hi: "रीडिंग से पक्का", en: "Confirmed by the readings" },
  unconfirmed: { hi: "सिर्फ़ साथी ने बताया, पक्का नहीं", en: "Partner-reported, not confirmed" },
  conflict: { hi: "गिना नहीं गया: रीडिंग उलटी है", en: "Not counted: the readings show the opposite" },
  battery_full: { hi: "गिना नहीं गया: बैटरी पूरी चार्ज थी", en: "Not counted: the battery was full" },
} as const satisfies Record<string, Words>;

export const JOB = {
  title: { hi: "जॉब कार्ड", en: "Job card" },
  noJob: { hi: "अभी कोई काम नहीं है।", en: "No job right now." },
  noJobWhy: { hi: "जब किसी स्टेशन को टेक्नीशियन चाहिए होगा, काम यहां अपने आप दिखेगा।", en: "When a station needs a technician, the job appears here by itself." },
  station: { hi: "स्टेशन", en: "Station" },
  slot: { hi: "स्लॉट", en: "slot" },
  wholeStation: { hi: "पूरा स्टेशन", en: "whole station" },
  assigned: { hi: "नया काम", en: "New job" },
  en_route: { hi: "रास्ते में", en: "On the way" },
  on_site: { hi: "स्टेशन पर", en: "At the station" },
  done: { hi: "दौरा हो गया", en: "Visit done" },
  cancelled: { hi: "काम रद्द हुआ", en: "Called off" },
  danger: { hi: "खतरा: पहले जगह सुरक्षित करें", en: "Danger: make the place safe first" },
  otherJobs: { hi: "काम चुनिए", en: "Choose a job" },
  bring: { hi: "साथ ले जाएं", en: "Bring" },
  partUnknown: { hi: "पुर्ज़ा अभी पता नहीं", en: "Part not known yet" },
  causes: { hi: "संभावित कारण", en: "Likely causes" },
  assumptions: { hi: "ये हमारे अनुमान हैं।", en: "These are our assumptions." },
  checks: { hi: "साथी ने ये जांचें कीं", en: "Checks the partner did" },
  noChecks: { hi: "कोई जांच नहीं हुई।", en: "No checks were done." },
  readings: { hi: "अभी की रीडिंग", en: "Live readings" },
  supply: { hi: "सप्लाई", en: "Supply" },
  current: { hi: "करंट", en: "Current" },
  charge: { hi: "चार्ज", en: "Charge" },
  batteryTemp: { hi: "बैटरी", en: "Battery" },
  chargerTemp: { hi: "चार्जर", en: "Charger" },
  code: { hi: "कोड", en: "Code" },
  noReading: { hi: "पता नहीं", en: "No reading" },
  none: { hi: "नहीं", en: "None" },
  toDo: { hi: "अब यह करना है", en: "To do now" },
  arrived: { hi: "स्टेशन पहुंच गए", en: "I have arrived" },
  signOff: { hi: "काम पूरा, जांच शुरू करें", en: "Sign off and start the check" },
  note: { hi: "नोट लिखिए (ज़रूरी नहीं)", en: "Note (optional)" },
  arrivedFirst: { hi: "स्टेशन पहुंचकर दबाइए।", en: "Tap this at the station." },
  signOffWhy: { hi: "मरम्मत के बाद दबाइए। स्टेशन तभी चालू माना जाएगा जब रीडिंग 3 मिनट ठीक रहेगी।", en: "Tap after the repair. The case closes only when the readings stay good for 3 minutes." },
  stepFirst: { hi: "पहले ऊपर लिखा काम कीजिए। उसके बाद रीडिंग की जांच होगी।", en: "First do the step above. The readings are checked after that." },
  stepLeft: { hi: "स्टेशन पर एक काम बाकी है। उसके बिना जांच पूरी नहीं होगी।", en: "One step at the station is still open. The check cannot finish without it." },
  arrivedWhileChecking: { hi: "रीडिंग की जांच चल रही है। स्टेशन पहुंचकर दबाइए।", en: "The readings are being checked. Tap this when you reach the station." },
  swapInDemo: { hi: "इस डेमो में बैटरी “Station” स्क्रीन पर बदली जाती है।", en: "In this demo, the battery is swapped on the Station screen." },
  openStation: { hi: "Station स्क्रीन खोलिए", en: "Open the Station screen" },
  breakFirst: { hi: "Station स्क्रीन पर कुछ खराब कीजिए", en: "Break something on the Station screen" },
  asking: { hi: "साथी से खतरे के बारे में पूछा जा रहा है। अभी हाथ न लगाएं।", en: "The partner is being asked about a danger. Do not touch anything yet." },
  openedAgain: { hi: "यह केस बंद हो गया था, पर फिर से खुला है।", en: "This case was closed, but has been opened again." },
  confirmSafe: { hi: "आपने खतरे के बारे में लिखा था। क्या जगह अब सुरक्षित है?", en: "You wrote about a danger. Is the place safe now?" },
  notYet: { hi: "अभी नहीं", en: "Not yet" },
  yesSafe: { hi: "हां, सुरक्षित है", en: "Yes, it is safe" },
  confirmHint: { hi: "“हां” से साइन ऑफ़ भेजा जाएगा। नोट में खतरा लिखा रहा तो वह फिर रुक जाएगा।", en: "“Yes” sends the sign-off. If the note still describes a danger, it is refused again." },
  checking: { hi: "रीडिंग की जांच चल रही है। अभी आपके लिए कोई काम नहीं है।", en: "The readings are being checked. Nothing for you to do." },
  doneWhy: { hi: "यह काम पूरा हो गया है।", en: "This job is finished." },
  notProven: { hi: "रीडिंग से मरम्मत पक्की नहीं हुई। केस अभी खुला है।", en: "The readings did not prove the repair. The case is still open." },
  cancelledWhy: { hi: "आपके पहुंचने से पहले ही रीडिंग से केस बंद हो गया था।", en: "The readings closed the case before you arrived." },
  demoRepair: { hi: "इस डेमो में मरम्मत “Station” स्क्रीन पर होती है।", en: "In this demo, the repair itself is done on the Station screen." },
  refused: { hi: "अभी साइन ऑफ़ नहीं हो सकता", en: "Cannot sign off yet" },
} as const satisfies Record<string, Words>;
