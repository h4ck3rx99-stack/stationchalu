/**
 * Commands that may not have arrived. A danger that somebody has reported must
 * never be forgotten, so it stays here until the server holds it, also over a
 * reload. Words that got no answer wait here too: only the server can tell
 * whether they speak of a danger.
 */
import type { Command } from "./store";

export interface Waiting {
  /** The same on every try, so that the server never counts one command twice. */
  readonly id: string;
  readonly command: Command;
  /** `danger`: certain. `unknown`: words that nobody has judged yet. `harmless`: judged by the server, but not saved. */
  readonly about: "danger" | "unknown" | "harmless";
  /** False while the first try is still on its way. */
  readonly lost: boolean;
}

const KEY = "stationchalu_unsent";

export function newId(): string {
  // `randomUUID` exists only on https and on this machine.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class Outbox {
  private list: readonly Waiting[] = [];

  get all(): readonly Waiting[] {
    return this.list;
  }
  /** What to send next: a danger before anything else. */
  get next(): Waiting | undefined {
    return this.list.find((each) => each.about === "danger") ?? this.list[0];
  }
  find(command: Command): Waiting | undefined {
    const text = JSON.stringify(command);
    return this.list.find((each) => JSON.stringify(each.command) === text);
  }
  put(waiting: Waiting): void {
    this.list = this.list.some((each) => each.id === waiting.id)
      ? this.list.map((each) => (each.id === waiting.id ? waiting : each))
      : [...this.list, waiting];
    this.save();
  }
  drop(id: string): void {
    this.list = this.list.filter((each) => each.id !== id);
    this.save();
  }
  /** After a reload nobody knows what became of a try that was on its way. */
  load(): void {
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Waiting[];
      const known = new Set(this.list.map((each) => each.id));
      this.list = [...kept.filter((each) => !known.has(each.id)).map((each) => ({ ...each, lost: true })), ...this.list];
    } catch {
      // Storage can be blocked. Then only this page knows.
    }
  }
  private save(): void {
    try {
      if (this.list.length === 0) sessionStorage.removeItem(KEY);
      else sessionStorage.setItem(KEY, JSON.stringify(this.list));
    } catch {
      // As above.
    }
  }
}
