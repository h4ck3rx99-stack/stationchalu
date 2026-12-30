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
  ])("ambiguous: %s", (text) => {
    const result = classifyReport(text);
    expect(result.level).toBe("ambiguous");
    expect(result.triggers.length).toBeGreaterThan(0);
  });

  // The approved question names no charger, so it must never be asked about one.
  it.each([
    "charger thoda garam hai",
    "The charger is a bit warm",
    "Is it normal if the charger feels warm?",
    "maybe the charger is hot",
    "charger kal garam tha",
    "The charger was warm earlier",
    "charger garam nahi hai",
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
