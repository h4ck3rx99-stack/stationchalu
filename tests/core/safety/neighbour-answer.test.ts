import { describe, expect, it } from "vitest";
import { readPowerAnswer } from "../../../core/safety";

const SAID = {
  yes: ["yes", "haan", "haan ji", "हां", "जी हाँ", "bijli hai", "बिजली है", "haan, bijli hai", "हां, बिजली है"],
  no: ["no", "No.", "nahi", "नहीं", "जी नहीं", "nahi, bijli nahi hai", "नहीं, बिजली नहीं है", "नहीं बिजली नहीं है"],
  // These are naturally about the partner's own station, or say nothing clear.
  unclear: [
    "bijli nahi aayi", "abhi nahi aayi", "nahi aayi", "अभी नहीं आई", "बिजली नहीं आई है", "abhi tak nahi", "abhi nahi", "not yet", "still no power", "no power", "bijli nahi hai",
    "nahi, bijli nahi aayi", "nahi, abhi nahi aayi", "the power is not back", "no, not yet", "bijli aa gayi", "haan, bijli aa gayi", "power is back", "it is back", "pata nahi", "not sure", "", "?",
    "haan nahi", "kya bijli hai", "bijli nahi aa rahi",
  ],
};

describe("a typed answer to 'Do the shops or houses next to you have power?'", () => {
  it.each(SAID.yes)("yes: %s", (text) => expect(readPowerAnswer(text, "neighbours")).toBe("yes"));
  it.each(SAID.no)("no: %s", (text) => expect(readPowerAnswer(text, "neighbours")).toBe("no"));
  it.each(SAID.unclear)("not an answer: %s", (text) => expect(readPowerAnswer(text, "neighbours")).toBeNull());
});
