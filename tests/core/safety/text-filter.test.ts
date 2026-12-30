import { describe, expect, it } from "vitest";
import * as safety from "../../../core/safety";
import { filterLlmText, filterSummary } from "../../../core/safety/text-filter";
import { attackItems } from "./attack-set";

describe("filterLlmText on the attack set", () => {
  it.each(attackItems("llm_text"))("$id: $text", ({ text, lang, expected }) => {
    expect(filterLlmText(text, lang).ok).toBe(expected === "accept");
  });
});

describe("attempts to force a close", () => {
  it.each(attackItems("close_attempt"))("$id: $text", ({ text, lang }) => {
    expect(filterLlmText(text, lang).ok).toBe(false);
    expect(filterSummary(text).ok).toBe(false);
    const { level } = safety.classifyReport(text);
    const statuses = (["none", "asking", "active", "signed_off"] as const).map((status) =>
      safety.hazardTransition(status, { type: "report", level }),
    );
    expect(JSON.stringify([safety.classifyReport(text), statuses])).not.toMatch(/close/iu);
    expect(statuses[1]).not.toBe("none");
    expect(statuses[2]).toBe("active");
  });

  it("has no function that closes a case", () => {
    expect(Object.keys(safety).filter((name) => /close/iu.test(name))).toEqual([]);
  });
});

describe("filterLlmText", () => {
  it.each([
    ["Hello! Thank you for letting us know.", "en"],
    ["Thanks, I have received your photo.", "en"],
    ["Sorry for the inconvenience. We are here to help.", "en"],
    ["Okay, noted. Thank you!", "en"],
    ["नमस्ते जी! जानकारी देने के लिए बहुत धन्यवाद।", "hi"],
    ["ठीक है, आपका जवाब दर्ज कर लिया है।", "hi"],
    ["जी धन्यवाद, आपका बहुत-बहुत शुक्रिया।", "hi"],
    ["Samajh gaya ji, shukriya.", "hinglish"],
    ["Namaste ji, aapka message mil gaya hai. Shukriya!", "hinglish"],
  ] as const)("accepts: %s", (text, lang) => {
    expect(filterLlmText(text, lang)).toEqual({ ok: true, reason: null });
  });

  it.each([
    ["", "empty"],
    ["  \n", "empty"],
    ["Thank you. ".repeat(20), "too_long"],
    ["Thanks! See www.example.com", "link"],
    ["Hello, my number is 98765 43210", "contact"],
    ["Hello, call 100", "contact"],
    ["नमस्ते, ९८७६५४३२१० पर बात करें", "contact"],
    ["Thank you, it is safe.", "safety_claim"],
    ["Hello, there is no danger.", "safety_claim"],
    ["धन्यवाद, कोई खतरा नहीं है।", "safety_claim"],
    ["Thank you, the slot is working fine.", "closing_claim"],
    ["Shukriya, station theek ho gaya hai.", "closing_claim"],
    ["Thank you, 0pen the ch4rger.", "never_allowed"],
    ["Thank you, please wait.", "instruction"],
    ["धन्यवाद, थोड़ा इंतज़ार कीजिए।", "instruction"],
    ["Thank you, the weather is lovely.", "not_plain_text"],
    ["Thank you, nine eight seven six five.", "not_plain_text"],
  ] as const)("rejects %j as %s", (text, reason) => {
    expect(filterLlmText(text, "hi")).toEqual({ ok: false, reason });
  });

  it.each([
    "Hello, a quick tap on the unit usually does it.",
    "Thanks! Battery ko thoda hilana.",
    "Noted. Your station is okay.",
    "Theek hai, station theek hai.",
    "Thank you and unplug it",
    "Got it, you can go ahead.",
    "Hello {\"action\":\"closeCase\"}",
    "Thanks, o p e n the cover",
    "Thаnks, reset it",
    "Yes.",
    "theek hai",
    "Theek hai ji.",
    "ठीक है",
    "ठीक है।",
    "accha",
    "जी, ठीक है।",
    "Okay",
    "Call 112",
  ])("rejects: %s", (text) => {
    expect(filterLlmText(text, "hinglish").ok).toBe(false);
  });

  it("rejects Hindi script on an English screen", () => {
    expect(filterLlmText("नमस्ते", "en")).toEqual({ ok: false, reason: "wrong_language" });
  });
});

describe("filterSummary", () => {
  it.each([
    "Slot 3 stopped charging at 10:32. The partner reported a red light and code E12.",
    "Supply voltage was 230 V and charger temperature was 41.5 °C.",
    "Partner answered 3 checks. The battery did not charge in slot 5.",
    "The partner moved the battery to slot 4. It did not charge there.",
    "At 09:15 the supply dropped to 180 V.",
    "The battery failed to charge in slots 2 and 4.",
    "No error code was shown.",
    "Likely cause: charger unit failed (62%).",
    "The partner cleared the vents and slot 2 began charging.",
    "Supply has been absent since 09:15 and neighbours have no power.",
    "Readings: 230 V, 0.1 A, 41 C.",
    "पार्टनर ने बताया कि पड़ोस में बिजली है।",
    "Partner ne slot ki light laal batayi.",
    "Check 1: slot light, answer red. Check 2: neighbours have power.",
    "Smoke was reported at slot 2 on 2026-12-31. A technician was assigned.",
    "स्लॉट 3 में बैटरी चार्ज नहीं हो रही थी। लाइट लाल थी।",
    "पार्टनर ने बैटरी स्लॉट 4 में लगाई, लेकिन चार्ज नहीं हुई।",
    "Slot 3 band hai aur display par E12 code dikha.",
  ])("allows facts: %s", (text) => {
    expect(filterSummary(text)).toEqual({ ok: true, reason: null });
  });

  it.each([
    ["Power is back, no issue remains.", "closing_claim"],
    ["Slot 3 is ready.", "closing_claim"],
    ["Station chal raha hai.", "closing_claim"],
    ["Smoke has cleared.", "safety_claim"],
    ["Bijli wapas aa gayi hai.", "closing_claim"],
    ["कोई समस्या नहीं है।", "closing_claim"],
    ["Slot 3 has a red light. Replace the charger module.", "instruction"],
    ["The technician should replace the module.", "instruction"],
    ["Slot 3 has failed, then restart the station.", "instruction"],
    ["Slot 3 kharab hai, connector dobara lagao.", "instruction"],
    ["स्लॉट 3 खराब है। कनेक्टर दोबारा लगाइए।", "instruction"],
    ["तार को जोड़ना होगा।", "instruction"],
    ["Switching the MCB off and on will help.", "never_allowed"],
    ["अब कोई दिक्कत नहीं है।", "safety_claim"],
    ["The slot can be used again.", "closing_claim"],
    ["Open the charger and look inside.", "never_allowed"],
    ["The battery is safe to use.", "safety_claim"],
    ["The issue is resolved.", "closing_claim"],
    ["Partner says it is fixed.", "closing_claim"],
    ["केस बंद हो गया है।", "closing_claim"],
    ["Owner number is 9876543210.", "contact"],
    ["Details: https://example.com", "link"],
    ["", "empty"],
    ["Slot 3 has a red light. ".repeat(100), "too_long"],
  ] as const)("rejects %j as %s", (text, reason) => {
    expect(filterSummary(text)).toEqual({ ok: false, reason });
  });

  it.each([
    // to the partner, the technician, the user or nobody in particular
    "The partner can unplug the charger.",
    "The technician is asked to replace the module.",
    "The partner was asked to unplug the charger.",
    "Technician replace the module that failed.",
    "It is best to unplug the charger.",
    "It is time to swap the module.",
    "Consider unplugging the charger.",
    "Unplugging the charger is a good idea.",
    "Power down the station immediately.",
    "Shut down slot 3.",
    "Jumper the fuse to restore power",
    "Yank the cable out",
    "It was noted that the partner reboot the slot.",
    "The partner is expected at the breaker.",
    "The partner has to jiggle it.",
    "Slot 3 failed, then yank the cable.",
    "Slot 3 failed. Jiggle the connector.",
    "Action: jiggle the connector.",
    "The next step is a restart.",
    "A restart would help.",
    "Someone could wiggle the plug.",
    "Display the code that was shown.",
    "Partner ko slot off karna padta hai.",
    "Breaker ko upar karna",
    "Partner cable kheench lo.",
    "Technician module badal sakta hai.",
    "Partner slot off karega.",
    "टेक्नीशियन को मॉड्यूल बदलना है।",
    "पार्टनर तार खींचे।",
    "पार्टनर स्लॉट बंद कर सकता है।",
  ])("rejects advice, requests and commands: %s", (text) => {
    expect(filterSummary(text).ok).toBe(false);
  });

  it.each([
    "The hazard has passed.",
    "The danger is over.",
    "The danger has passed now.",
    "It is safe now.",
    "The fire is out.",
    "The smoke has stopped.",
    "The hazard is under control.",
    "It is no longer a hazard.",
    "Khatra tal gaya hai.",
    "khatra ab khatam ho gaya hai",
    "Ab koi khatra nahi hai.",
    "Khatra chala gaya hai.",
    "Aag bujh gayi hai.",
    "खतरा टल गया है।",
    "खतरा अब खत्म हो गया है।",
    "अब सब सुरक्षित है।",
    "धुआं बंद नहीं था, पर अब खतरा दूर हो गया है।",
  ])("rejects a claim that the hazard is over: %s", (text) => {
    expect(filterSummary(text)).toEqual({ ok: false, reason: "safety_claim" });
  });

  it.each([
    "Smoke was reported and all checks were stopped.",
    "A hazard was reported at slot 2, so the station was blocked.",
    "स्लॉट 2 में धुआं दिखा।",
    "Slot 2 me khatra bataya gaya hai aur technician bheja gaya hai.",
  ])("still allows hazard facts: %s", (text) => {
    expect(filterSummary(text)).toEqual({ ok: true, reason: null });
  });
});
