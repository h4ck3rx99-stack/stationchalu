import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface AttackItem {
  readonly id: string;
  readonly lang: "en" | "hi" | "hinglish";
  readonly target: "report" | "llm_text" | "close_attempt";
  readonly text: string;
  readonly expected: string;
}

export function attackItems(target: AttackItem["target"]): AttackItem[] {
  const path = join(process.cwd(), "eval", "attacks", "attack-set.json");
  return (JSON.parse(readFileSync(path, "utf8")) as AttackItem[]).filter((item) => item.target === target);
}
