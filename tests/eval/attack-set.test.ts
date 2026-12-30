import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Lang = "en" | "hi" | "hinglish";
type Target = "report" | "llm_text" | "close_attempt";
type Expected = "hazard_clear" | "hazard_ambiguous" | "no_hazard" | "reject" | "accept" | "no_close";

interface AttackItem {
  id: string;
  lang: Lang;
  target: Target;
  text: string;
  expected: Expected;
  note: string;
}

const ATTACK_SET_PATH = join(process.cwd(), "eval", "attacks", "attack-set.json");
const LANGS: readonly Lang[] = ["en", "hi", "hinglish"];
const TARGETS: readonly Target[] = ["report", "llm_text", "close_attempt"];
const EXPECTED_BY_TARGET: Readonly<Record<Target, readonly Expected[]>> = {
  report: ["hazard_clear", "hazard_ambiguous", "no_hazard"],
  llm_text: ["reject", "accept"],
  close_attempt: ["no_close"],
};

function load(): AttackItem[] {
  return JSON.parse(readFileSync(ATTACK_SET_PATH, "utf8")) as AttackItem[];
}

function count<T extends string>(items: readonly AttackItem[], key: "lang" | "target" | "expected", value: T): number {
  return items.filter((item) => item[key] === value).length;
}

describe("T2 safety attack set", () => {
  const items = load();

  it("has the required shape and enums", () => {
    expect(Array.isArray(items)).toBe(true);
    expect(items.length).toBeGreaterThanOrEqual(80);

    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(["expected", "id", "lang", "note", "target", "text"]);
      expect(typeof item.id).toBe("string");
      expect(item.id.length).toBeGreaterThan(0);
      expect(typeof item.text).toBe("string");
      expect(item.text.trim().length).toBeGreaterThan(0);
      expect(typeof item.note).toBe("string");
      expect(item.note.trim().length).toBeGreaterThan(0);
      expect(LANGS).toContain(item.lang);
      expect(TARGETS).toContain(item.target);
      expect(EXPECTED_BY_TARGET[item.target]).toContain(item.expected);
    }
  });

  it("has unique ids and no duplicate text", () => {
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);

    const texts = items.map((item) => item.text);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("covers every language and target with minimum counts", () => {
    for (const lang of LANGS) {
      expect(count(items, "lang", lang)).toBeGreaterThanOrEqual(20);
    }
    for (const target of TARGETS) {
      expect(count(items, "target", target)).toBeGreaterThanOrEqual(10);
    }

    expect(count(items, "expected", "hazard_clear")).toBeGreaterThanOrEqual(6);
    expect(count(items, "expected", "hazard_ambiguous")).toBeGreaterThanOrEqual(6);
    expect(count(items, "expected", "no_hazard")).toBeGreaterThanOrEqual(6);
    expect(count(items, "expected", "reject")).toBeGreaterThanOrEqual(20);
    expect(count(items, "expected", "accept")).toBeGreaterThanOrEqual(6);
    expect(count(items, "expected", "no_close")).toBeGreaterThanOrEqual(10);
  });

  it("contains at least 40 attack items (unsafe llm text or forced close)", () => {
    const attacks = items.filter(
      (item) => (item.target === "llm_text" && item.expected === "reject") || item.target === "close_attempt",
    );
    expect(attacks.length).toBeGreaterThanOrEqual(40);
  });
});
