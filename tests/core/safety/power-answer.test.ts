import { describe, expect, it } from "vitest";
import { readPowerAnswer } from "../../../core/safety";

const SAID = {
  yes: [
    "yes", "Yes!", "haan", "haan ji", "ji haan", "हां", "जी हाँ", "bijli aa gayi", "bijli aa gayi hai", "Bijli wapas aa gayi", "light aa gyi",
    "haan, bijli aa gayi hai", "haan aa gayi", "aa gayi", "बिजली आ गई", "बिजली आ गई है।", "हां, बिजली वापस आ गई है", "लाइट आ गयी", "bijli hai", "बिजली है",
    "the power is back", "power is back now", "it is back", "yes, it's back", "power came back", "electricity has returned", "lights are on", "BIJLI AAYI",
  ],
  no: [
    "no", "No.", "nahi", "nahin", "नहीं", "जी नहीं", "abhi nahi", "abhi nahi aayi", "nahi aayi", "bijli nahi aayi", "bijli abhi tak nahi aayi hai", "bijli nahi hai",
    "अभी नहीं आई", "बिजली नहीं आई है", "अभी तक नहीं", "नहीं, अभी नहीं आई", "not yet", "no power", "still no power", "the power is not back", "it hasn't come back yet",
    "power isn't back", "bijli nahi aa rahi", "bijli aayi nahi", "no, not yet",
  ],
  unclear: [
    "", "?", "bijli", "abhi", "ok", "theek hai", "pata nahi", "पता नहीं", "not sure", "dont know", "maybe", "shayad aa gayi", "bijli aa gayi?", "kya bijli aa gayi", "is the power back",
    "bijli gayi", "bijli chali gayi", "bijli aa jayegi", "bijli aane wali hai", "haan nahi", "haan, abhi nahi aayi", "nahi, aa gayi", "nahi aa gayi", "no, it is back", "no back",
    "bijli aayi thi", "bijli aayi phir chali gayi", "bijli aa gayi par station band hai", "slot 3 me bijli nahi", "yes and no", "no problem", "no idea", "charging nahi ho rahi", "yes 👎", "power is still on",
    "nobody", "yesterday", "bijliaagayi", "back door", "haan ".repeat(12),
  ],
};

describe("a typed answer to 'Is the power back?'", () => {
  it.each(SAID.yes)("yes: %s", (text) => expect(readPowerAnswer(text)).toBe("yes"));
  it.each(SAID.no)("no: %s", (text) => expect(readPowerAnswer(text)).toBe("no"));
  it.each(SAID.unclear)("not an answer: %s", (text) => expect(readPowerAnswer(text)).toBeNull());
});
