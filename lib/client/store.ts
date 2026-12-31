/**
 * Keeps the screens up to date: asks for the state about once a second while
 * the page is visible, and sends commands one after the other. No rules live
 * here. The server decides everything.
 */
import type { AppState, CaseStateView, Reason } from "../engine";
import type { CommandReply } from "../session/http";
import { flickers, stillShows } from "./view";

export const POLL_MS = 1_000;
const RETRY_MS = 2_000;
const TIMEOUT_MS = 10_000;
/** A new session starts at 1x, which is too slow to watch a 3 minute check. */
export const DEMO_SPEED = 10;

/**
 * Our assumption, the same as the server's before it checks a repair by itself:
 * one good reading proves nothing, half a simulated minute of them does.
 */
const REPAIRED_AFTER_MS = 30_000;
/** A fault that comes and goes looks repaired half of the time, so it needs far longer. */
const FLICKER_GONE_AFTER_MS = 10 * 60_000;

export type Command = { readonly type: string } & Readonly<Record<string, string | number | null | undefined>>;

/** A "Fixed" that the readings contradict. */
export interface Refused {
  readonly id: number;
  readonly caseId: string;
  readonly reason: Reason;
  /** Simulated time of the refusal. */
  readonly at: number;
  /** This device's time of the refusal, so that it can be read before it goes. */
  readonly shownAt: number;
  /** Simulated time since when the readings no longer show the fault, or null while they do. */
  readonly goodSince: number | null;
  /** Repaired, or the case has moved on. It never becomes current again. */
  readonly past: boolean;
}

export interface Snapshot {
  readonly state: AppState | null;
  /** `failed`: the server answered, but not with a state. */
  readonly link: "loading" | "live" | "offline" | "failed";
  /** Code of the last server error, to word it on screen. */
  readonly errorCode: string | null;
  /** Server clock minus this device's clock, in milliseconds. */
  readonly clockOffset: number;
  /** This device's time when the server last answered with a state. */
  readonly newsAt: number;
  readonly refused: Refused | null;
  /** Chances before the latest answer, by case and cause, to show what the answer changed. */
  readonly before: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly sending: boolean;
}

const EMPTY: Snapshot = {
  state: null, link: "loading", errorCode: null, clockOffset: 0, newsAt: 0, refused: null, before: {}, sending: false,
};

/** What `send` gives back: the server's reply, or null if it could not be reached. */
export type Sent = Pick<CommandReply, "ok" | "reason" | "error"> & { readonly state?: AppState } | null;

function chances(view: CaseStateView): Record<string, number> {
  return Object.fromEntries(view.ranking.map(({ causeId, probability }) => [causeId, probability]));
}

export class StationStore {
  private snapshot = EMPTY;
  private readonly listeners = new Set<() => void>();
  private etag: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private polling: AbortController | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private running = false;
  private refusals = 0;
  private bestOffset = -Infinity;

  readonly get = (): Snapshot => this.snapshot;
  readonly getOnServer = (): Snapshot => EMPTY;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  };

  private set(change: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  private start(): void {
    this.running = true;
    document.addEventListener("visibilitychange", this.onVisible);
    window.addEventListener("online", this.onVisible);
    void this.poll();
  }
  private stop(): void {
    this.running = false;
    document.removeEventListener("visibilitychange", this.onVisible);
    window.removeEventListener("online", this.onVisible);
    this.pause();
  }
  private pause(): void {
    clearTimeout(this.timer);
    this.polling?.abort();
    this.polling = null;
  }
  private readonly onVisible = (): void => {
    this.pause();
    if (document.visibilityState === "visible") void this.poll();
  };
  private later(ms: number): void {
    clearTimeout(this.timer);
    if (this.running && document.visibilityState === "visible") this.timer = setTimeout(() => void this.poll(), ms);
  }

  private async poll(): Promise<void> {
    // A command's answer carries the state, so a poll beside it could only bring an older one.
    if (this.waiting > 0 || this.polling !== null) return;
    const mine = new AbortController();
    this.polling = mine;
    let next = POLL_MS;
    try {
      const response = await fetch("/api/state", {
        cache: "no-store",
        headers: this.etag === null ? {} : { "If-None-Match": this.etag },
        signal: AbortSignal.any([mine.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      const body: unknown = response.status === 304 ? null : await response.json();
      if (mine.signal.aborted) return;
      this.readClock(response);
      if (response.ok) this.accept(body as AppState, response.headers.get("ETag"));
      else if (response.status === 304) this.set({ link: "live", errorCode: null, newsAt: Date.now() });
      else this.set({ link: "failed", errorCode: (body as CommandReply).error?.code ?? "internal" });
      if (!response.ok && response.status !== 304) next = RETRY_MS;
    } catch {
      if (mine.signal.aborted) return;
      this.set({ link: "offline", errorCode: null });
      next = RETRY_MS;
    } finally {
      if (this.polling === mine) this.polling = null;
    }
    this.later(next);
  }

  /** The Date header is cut to whole seconds, so the largest difference seen is the closest. */
  private readClock(response: Response): void {
    const sent = Date.parse(response.headers.get("Date") ?? "");
    if (Number.isNaN(sent)) return;
    this.bestOffset = Math.max(this.bestOffset, sent - Date.now());
    if (this.bestOffset !== this.snapshot.clockOffset) this.set({ clockOffset: this.bestOffset });
  }

  private accept(state: AppState, etag: string | null): void {
    const known = this.snapshot.state;
    // An answer about a danger overtakes the queue, so an older state may arrive after a newer one.
    if (known !== null && state.clock.simTime < known.clock.simTime) return;
    const before = { ...this.snapshot.before };
    for (const view of state.cases) {
      const earlier = known?.cases.find((each) => each.id === view.id && each.openedAt === view.openedAt);
      if (earlier !== undefined && view.checksDone.length > earlier.checksDone.length) before[view.id] = chances(earlier);
    }
    // A refusal is about the fault as it was. Once the readings or the case move on, it is history.
    let { refused } = this.snapshot;
    const about = state.cases.find((view) => view.id === refused?.caseId);
    if (about === undefined) refused = null;
    else if (refused !== null && !refused.past) {
      const now = state.clock.simTime;
      const goodSince = stillShows(refused.reason, state.readings) ? null : (refused.goodSince ?? now);
      const enough = flickers(about) ? FLICKER_GONE_AFTER_MS : REPAIRED_AFTER_MS;
      const repaired = goodSince !== null && now - goodSince >= enough;
      refused = { ...refused, goodSince, past: repaired || ["VERIFYING", "CLOSED", "HAZARD"].includes(about.state) };
    }
    this.etag = etag;
    this.set({ state, before, refused, newsAt: Date.now(), link: "live", errorCode: null });
    // Only a session whose clock nobody has touched yet.
    if (known === null && state.clock.speed === 1 && state.clock.anchorSimTime === 0) {
      void this.send({ type: "set_speed", speed: DEMO_SPEED });
    }
  }

  /**
   * A tap by a person: one tap, one command. While one is on its way, another
   * tap does nothing and gives undefined. A danger waits for nobody.
   */
  readonly tap = (command: Command): Promise<Sent> | undefined => {
    if (command.type === "answer_hazard_question" && command.answer !== "no") return this.sendAtOnce(command);
    return this.waiting > 0 ? undefined : this.send(command);
  };

  /** Sends a command after those already on their way. Never throws. */
  readonly send = (command: Command): Promise<Sent> => {
    this.waiting += 1;
    this.pause();
    this.set({ sending: true });
    const sent = this.queue.then(() => this.post(command));
    this.queue = sent;
    return sent;
  };

  /** Ahead of everything that is on its way, however long that takes. */
  private sendAtOnce(command: Command): Promise<Sent> {
    this.waiting += 1;
    this.pause();
    this.set({ sending: true });
    return this.post(command);
  }

  private async post(command: Command): Promise<Sent> {
    let reply: CommandReply | null = null;
    try {
      const response = await fetch("/api/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      reply = (await response.json()) as CommandReply;
      this.readClock(response);
      if (reply.state !== undefined) {
        if (command.type === "reset_session") this.set({ state: null, before: {}, refused: null });
        this.accept(reply.state, response.headers.get("ETag"));
        this.noteRefusal(command, reply);
      } else {
        // Nothing to show from this answer. The next poll brings the state, or a new session.
        this.etag = null;
      }
    } catch {
      reply = null;
      this.set({ link: "offline" });
    }
    this.waiting -= 1;
    if (this.waiting === 0) {
      this.set({ sending: false });
      this.later(reply === null ? RETRY_MS : POLL_MS);
    }
    return reply;
  }

  private noteRefusal(command: Command, reply: CommandReply): void {
    if (command.type !== "say_fixed" || reply.ok || reply.error?.code !== "still_broken" || reply.reason === null) return;
    const caseId = typeof command.caseId === "string" ? command.caseId : (reply.state.cases[0]?.id ?? "");
    this.refusals += 1;
    this.set({ refused: { id: this.refusals, caseId, reason: reply.reason, at: reply.state.clock.simTime, shownAt: Date.now(), goodSince: null, past: false } });
  }
}
