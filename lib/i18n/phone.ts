/** Everything the partner's phone says that is not a stored safety text. Hindi first. */
import type { Words } from "./reasons";

export const PHONE = {
  title: { hi: "साथी का फ़ोन", en: "Partner's phone" },
  basicMode: { hi: "सामान्य मोड", en: "Basic mode" },
  basicModeWhy: { hi: "AI जुड़ा नहीं है। सब कुछ पहले से लिखे निर्देशों से चलता है।", en: "No AI is connected. Everything runs on stored instructions." },
  readAloud: { hi: "सुनिए", en: "Listen" },
  stopReading: { hi: "रोकें", en: "Stop" },
  otherLanguage: { hi: "English", en: "हिन्दी" },

  whatIsWrong: { hi: "क्या दिक्कत है?", en: "What is wrong?" },
  tapOrWrite: { hi: "एक चुनिए, या नीचे अपने शब्दों में लिखिए।", en: "Tap one, or write it below in your own words." },
  write: { hi: "दिक्कत लिखिए", en: "Describe the problem" },
  send: { hi: "भेजें", en: "Send" },
  youSaid: { hi: "आपने बताया", en: "You said" },

  checkNow: { hi: "अभी यह कीजिए", en: "Do this now" },
  fixNow: { hi: "इससे ठीक हो सकता है। यह कीजिए", en: "This may fix it. Do this now" },
  askAgain: { hi: "रीडिंग कुछ और दिखा रही है। कृपया एक बार फिर देखिए।", en: "The readings show something else. Please look once more." },
  askAgainNotFull: { hi: "वह बैटरी पूरी चार्ज थी। कृपया दूसरी बैटरी से फिर देखिए।", en: "That battery was full. Please try again with another one." },
  pleaseWait: { hi: "कृपया थोड़ा रुकिए।", en: "Please wait a moment." },
  pleaseWaitWhy: { hi: "हम रीडिंग देख रहे हैं। अभी कुछ करने की ज़रूरत नहीं है।", en: "We are looking at the readings. There is nothing to do for now." },
  waitingPower: { hi: "लगता है इलाके में बिजली नहीं है।", en: "The area seems to have no power." },
  waitingPowerWhy: { hi: "बिजली लौटते ही जांच अपने आप शुरू होगी। कुछ छूने की ज़रूरत नहीं है।", en: "The check starts by itself when the power is back. There is nothing to touch." },
  answerNow: { hi: "कृपया जवाब दीजिए", en: "Please answer" },
  waitingStation: { hi: "स्टेशन के चालू होने का इंतज़ार है।", en: "Waiting for the station to come back on." },
  waitingStationWhy: { hi: "इसमें कुछ मिनट लग सकते हैं। कुछ छूने की ज़रूरत नहीं है।", en: "It can take a few minutes. There is nothing to touch." },
  technicianComing: { hi: "टेक्नीशियन आ रहा है।", en: "A technician is on the way." },
  technicianHere: { hi: "टेक्नीशियन पहुंच गया है।", en: "The technician is here." },
  technicianNeeded: { hi: "टेक्नीशियन की ज़रूरत है।", en: "A technician is needed." },
  technicianNone: { hi: "अभी सभी टेक्नीशियन व्यस्त हैं।", en: "All technicians are busy right now." },
  technicianNoneWhy: { hi: "ऑपरेशंस टीम को बता दिया गया है।", en: "Operations has been told." },
  technicianWhy: { hi: "यह खराबी आपको नहीं छूनी है। काम पूरा होने पर नीचे बताइए।", en: "Please do not touch this fault. Tell us below when it is repaired." },
  checking: { hi: "हम रीडिंग से जांच रहे हैं।", en: "We are checking the readings." },
  checkingWhy: { hi: "3 मिनट तक लगातार चार्ज होना चाहिए। उसके बाद शिकायत अपने आप बंद होगी।", en: "It has to charge for 3 minutes without a break. Then the case closes by itself." },
  held: { hi: "3:00 में से", en: "of 3:00" },
  closed: { hi: "यह दिक्कत ठीक हो गई है!", en: "This problem is fixed!" },
  closedWhy: { hi: "3 मिनट की रीडिंग से पक्का हुआ है। धन्यवाद।", en: "3 minutes of readings proved it. Thank you." },
  newProblem: { hi: "फिर कोई दिक्कत है? नीचे लिखिए।", en: "Another problem? Write it below." },

  fixed: { hi: "ठीक हो गया", en: "Fixed" },
  callTechnician: { hi: "टेक्नीशियन बुलाइए", en: "Ask for a technician" },
  technicianAsked: { hi: "ठीक है, टेक्नीशियन को बता दिया है।", en: "Okay, a technician has been asked for." },

  notFixed: { hi: "अभी ठीक नहीं हुआ है", en: "It is not fixed yet" },
  wasNotFixed: { hi: "उस समय ठीक नहीं हुआ था", en: "It was not fixed then" },
  notFixedWhy: { hi: "शिकायत खुली रहेगी। यह तभी बंद होगी जब रीडिंग में चार्जिंग दिखेगी।", en: "The case stays open. It closes only when the readings show charging." },
  needsCurrent: { hi: "0.5 A से ज़्यादा चाहिए", en: "needs more than 0.5 A" },
  understood: { hi: "ठीक है", en: "Okay" },

  answerWithin: { hi: "जवाब दीजिए", en: "Time to answer" },
  seconds: { hi: "सेकंड", en: "seconds" },
  reportDanger: { hi: "खतरा बताएँ", en: "Report danger" },
  back: { hi: "वापस", en: "Back" },
  tapWhatHappened: { hi: "जो हुआ है उसे दबाइए।", en: "Tap anything that happened." },
  seeAllFirst: { hi: "“नहीं” से पहले पूरी सूची देखिए।", en: "See the whole list before “No”." },
  danger: { hi: "खतरा", en: "Danger" },
  moveAway: { hi: "सभी लोग स्टेशन से दूर जाएं", en: "Move everyone away from the station" },
  touchNothing: { hi: "किसी भी चीज़ को हाथ न लगाएं", en: "Do not touch anything" },
  call: { hi: "112 पर कॉल करें", en: "Call 112" },
} as const satisfies Record<string, Words>;

/** Reports for one tap, for a partner who does not want to type. The last one is a danger, on purpose. */
export const QUICK_REPORTS: readonly Words[] = [
  { hi: "बैटरी चार्ज नहीं हो रही है", en: "The battery is not charging" },
  { hi: "स्टेशन बंद है, कोई लाइट नहीं जल रही", en: "The station is off, no lights are on" },
  { hi: "जलने की गंध आ रही है", en: "There is a burning smell" },
];
