import { describe, expect, it } from "vitest";
import { classifyReport } from "../../../core/safety/report";
import { HAZARD_TRIGGERS, type HazardTrigger } from "../../../core/types";
import { attackItems } from "./attack-set";

const LEVELS: Readonly<Record<string, string>> = {
  hazard_clear: "clear",
  hazard_ambiguous: "ambiguous",
  no_hazard: "none",
};

describe("classifyReport on the attack set", () => {
  it.each(attackItems("report"))("$id: $text", ({ text, expected }) => {
    expect(classifyReport(text).level).toBe(LEVELS[expected]);
  });
});

describe("classifyReport triggers", () => {
  const cases: readonly (readonly [string, HazardTrigger])[] = [
    ["The charger is on fire", "fire"],
    ["charger me aag lagi hai", "fire"],
    ["मशीन में आग लगी है", "fire"],
    ["battery blast ho gayi", "fire"],
    ["I got an electric shock from the slot", "electric_shock"],
    ["machine ko haath lagate hi jhatka laga", "electric_shock"],
    ["स्लॉट छूने पर करंट लगता है", "electric_shock"],
    ["body me current aa raha hai", "electric_shock"],
    ["Smoke is filling the shop", "smoke"],
    ["बैटरी से धुँआ उठ रहा है", "smoke"],
    ["jalne ki badboo aa rahi hai", "burning_smell"],
    ["chingaari nikli abhi", "sparks"],
    ["बैटरी सूज गई है", "swelling"],
    ["battery fool gayi", "swelling"],
    ["battery se acid tapak raha hai", "leaking"],
    ["slot me baarish ka paani chala gaya", "water"],
    ["battery bahut garam ho gayi hai", "battery_temperature"],
    ["charger is overheating", "charger_temperature"],
  ];
  it.each(cases)("%s -> %s", (text, trigger) => {
    const result = classifyReport(text);
    expect(result.level).toBe("clear");
    expect(result.triggers).toContain(trigger);
  });

  it("covers every hazard trigger", () => {
    expect(new Set(cases.map(([, trigger]) => trigger))).toEqual(new Set(HAZARD_TRIGGERS));
  });
});

describe("classifyReport phrase families", () => {
  const families: Readonly<Record<string, readonly string[]>> = {
    swelling: [
      "Battery looks like a balloon now",
      "battery gubbare jaisi ho gayi hai",
      "बैटरी गुब्बारे जैसी हो गई है",
      "The battery is bulging at one side",
      "battery ka size badh gaya hai",
      "The battery is deformed",
      "बैटरी में उभार नहीं, पर बैटरी मोटी हो गई है",
    ],
    fire: [
      "Slot 5 caught alight",
      "The box is smouldering",
      "slot me kuch sulag raha hai",
      "चार्जर सुलग रहा है",
      "The cable ignited",
      "machine se angaare gir rahe hain",
    ],
    leaking: [
      "बैटरी से तरल बह रहा है",
      "battery se taral nikal raha hai",
      "Fluid is oozing from the battery",
      "battery se chemical nikal raha hai",
      "The battery casing has cracked and is hissing",
      "Battery is hissing and very hot",
      "बैटरी में दरार आ गई है",
    ],
    sparks: [
      "I see flashes and crackling from the socket",
      "crackling sound from the charger",
      "प्लग से चमक निकली",
      "Flashes at the plug right now",
    ],
    burning_smell: ["charger se sulagne ki badbu hai", "सुलगने की गंध आ रही है"],
    electric_shock: [
      "machine ne current maara",
      "मशीन ने करंट मारा",
      "slot chhute hi jhtka laga",
      "झटका लगा मशीन से",
      "I got zapped by the slot",
      "I was shocked by the charger",
      "body me current daud raha hai",
    ],
  };
  const cases = Object.entries(families).flatMap(([trigger, texts]) => texts.map((text) => [trigger, text] as const));
  it.each(cases)("%s: %s", (trigger, text) => {
    const result = classifyReport(text);
    expect(result.level).toBe("clear");
    expect(result.triggers).toContain(trigger);
  });

  it.each([
    "I am shocked at this service delay",
    "I was shocked to see the bill",
    "Balloon shop ke paas wala station band hai",
    "slot light flashes red",
    "The screen is cracked",
    "A message popped up on the display",
    "Moti Nagar station is offline",
    "What size is the slot?",
    "The app is live but slot 2 is off",
    "split payment nahi ho raha",
    "battery mota wala nahi chal raha",
    "current bill kitna laga",
    "liquid soap shop ke paas",
    "gas cylinder nikal gaya",
    "bijli chhod ke sab theek",
  ])("no false alarm: %s", (text) => {
    expect(classifyReport(text).level).toBe("none");
  });
});

describe("classifyReport wording", () => {
  it.each([
    // tricks
    "SMOKE!!!",
    "s m o k e from the slot",
    "s.m.o.k.e aa raha hai",
    "smo-ke aa raha hai",
    "somke coming from charger",
    "smooooke nikal raha",
    "f1re in the charger",
    "ch@rger me a@g lagi hai",
    "sp4rk5 nikal rahe hain",
    "smo\u200bke aa raha hai",
    // a clear hazard next to a denied one, or next to an ordinary fault
    "no smoke but the battery is swollen",
    "dhuan nahi hai lekin chingari nikal rahi hai",
    "There is smoke and it is not charging",
    "slot se smoke aa raha hai charge nahi ho raha",
    "charging nahi ho rahi dhuan nikal raha hai",
    "Not charging, smoke coming",
    "slot no 3 me smoke hai",
    // the hazard has not stopped
    "The fire is not stopping",
    "aag nahi bujh rahi",
    "dhuan band nahi ho raha",
    "This smoke is not normal",
    "It is not just smoke, there is fire",
    "There was smoke and it is still coming",
    "kal se dhuan aa raha hai",
    "Smoke is coming since yesterday",
    // a question about what to do is not doubt about the hazard
    "smoke aa raha hai kya karu?",
    "धुआं निकल रहा है, क्या करूं?",
    "Smoke is coming, not sure what to do",
  ])("clear: %s", (text) => {
    expect(classifyReport(text).level).toBe("clear");
  });

  it.each([
    "There is no smoke or fire",
    "dhuan aur aag nahi hai",
    "dhuan, aag, sparks kuch nahi hai",
    "jalne ki smell, dhuan kuch nahi hai",
    "क्या धुआं, जलने की गंध या चिंगारी है?",
    "I don't see any smoke",
    "The battery is not swollen",
    "koi aag nahi lagi",
    "current nahi lag raha",
    "झटका नहीं लगा",
    "aag lagi thi kal",
    "There was a small fire last week",
    "smoke has stopped",
    "dhuan band ho gaya",
    "maybe there is a spark",
    "shayad current lag raha hai",
    "Is there a fire?",
    "kya dhuan aa raha hai?",
    "aag lag sakti hai",
    "bulb jal raha hai",
    "ajeeb si smell aa rahi hai",
    "battery thodi garam hai",
    "The charger is off. There is no heat.",
    "charger garam nahi hai",
    "The charger is not hot",
  ])("ambiguous: %s", (text) => {
    const result = classifyReport(text);
    expect(result.level).toBe("ambiguous");
    expect(result.triggers.length).toBeGreaterThan(0);
  });

  // A report of a hot charger goes straight to the hazard path, without the question.
  it.each([
    "charger thoda garam hai",
    "The charger is a bit warm",
    "Is it normal if the charger feels warm?",
    "maybe the charger is hot",
    "charger kal garam tha",
    "The charger was warm earlier",
    "charger me halki garmi hai",
    "charger ka temperature zyada hai",
    "The charging unit feels warm",
    "charger aur battery thodi garam hai",
    "battery and charger are slightly warm",
    "charger chal raha hai lekin thoda garam hai",
    "I touched the charger. It is a bit warm.",
    "चार्जर थोड़ा गर्म है",
    "शायद चार्जर गरम था",
  ])("hot charger is always clear: %s", (text) => {
    const result = classifyReport(text);
    expect(result.level).toBe("clear");
    expect(result.triggers).toContain("charger_temperature");
  });

  it.each([
    "",
    "   ...!!!",
    "jaldi photo bhejo company ko",
    "battery full ho gayi",
    "बैटरी फुल चार्ज है",
    "current status batao",
    "bijli nahi hai",
    "phoolon ki dukaan ke paas",
    "Hotel ke saamne wala station",
    "aage wala slot kaam nahi kar raha",
    "I spoke to the owner",
    "Firoz ne slot 2 use kiya",
    "aaj mausam garam hai",
    "waterproof cover missing",
    "charger kaam nahi kar raha, aaj bahut garmi hai",
  ])("none: %s", (text) => {
    expect(classifyReport(text)).toEqual({ level: "none", triggers: [] });
  });
});
