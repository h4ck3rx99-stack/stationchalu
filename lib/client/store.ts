/**
 * Keeps the screens up to date and sends commands one after the other. No rules
 * live here. The server decides everything.
 *
 * It asks often only while something is going on, and not at all while nobody
 * looks. So a forgotten tab lets the free database go to sleep.
 */
import type { AppState, CaseStateView, Reason } from "../engine";
import type { CommandReply } from "../session/http";
import type { Words } from "../i18n/reasons";
import { whatChanged } from "../i18n/away";
import { isDanger } from "./ops";
import { flickers, showsFault, stillShows } from "./view";

/** While a fault, a case or a question is open. */
export const POLL_MS = 1_500;
/** While nothing is open. */
export const CALM_POLL_MS = 10_000;
/** After this long without a touch, a key or a scroll, nobody is looking. */
export const PAUSE_AFTER_MS = 5 * 60_000;
/** The same during a danger, which has to stay on the screen. */
export const PAUSE_IN_DANGER_MS = 30 * 60_000;
/** A sleeping database may take this long to wake up before we call it unreachable. */
export const WAKE_MS = 10_000;
const WAKE_RETRY_MS = 1_000;
/** Say that it is waking up only if the first answer is slower than this. */
const SLOW_MS = 1_000;
/** The pause doubles after every failure, up to a limit. */
const RETRY_MS = 2_000;
const MAX_RETRY_MS = 30_000;
const MAX_RETRY_IN_DANGER_MS = 5_000;
const TIMEOUT_MS = 10_000;
/** An answer later than this after it was due makes the readings old. */
const LATE_MS = 1_500;
/** A look at another tab for less than this needs no report. A pause always gets one. */
const AWAY_MS = 10_000;
/** What counts as somebody being there. Not `scroll`: the page can scroll itself. */
const SIGNS_OF_LIFE = ["pointerdown", "keydown", "wheel", "touchmove", "click", "input"] as const;
const DATA_UNREACHABLE = "data_unreachable";
/** Tells the server that this screen was paused, hidden or closed: what it asks could not be seen. */
const CAME_BACK = { "X-Came-Back": "1" } as const;
/** Remembers a danger over a reload, when no state can be loaded to show it. */
const DANGER_KEY = "stationchalu_danger";
/**
 * What may be said about the technician in a danger: one is being arranged, or
 * is there. `unsaved`: nobody could write the danger down, so nobody is coming.
 */
export type DangerHelp = "arranging" | "here" | "unsaved";
const HELP: readonly string[] = ["arranging", "here", "unsaved"] satisfies DangerHelp[];

function rememberDanger(danger: DangerHelp | null): void {
  try {
    if (danger !== null) sessionStorage.setItem(DANGER_KEY, danger);
    else sessionStorage.removeItem(DANGER_KEY);
  } catch {
    // Storage can be blocked. Then only this page knows.
  }
}
function dangerRemembered(): DangerHelp | null {
  try {
    const kept = sessionStorage.getItem(DANGER_KEY);
    return kept !== null && HELP.includes(kept) ? (kept as DangerHelp) : null;
  } catch {
    return null;
  }
}
function dangerIn(state: AppState): DangerHelp | null {
  const open = state.cases.filter(isDanger);
  if (open.length === 0) return null;
  return open.every((view) => state.jobCards.some((card) => card.id === view.jobCardId && card.status === "on_site")) ? "here" : "arranging";
}

/** Something is going on that a person may be waiting for. */
export function isBusy(state: AppState): boolean {
  return state.cases.some((view) => view.state !== "CLOSED" || isDanger(view)) || state.simulator.faults.length > 0 || showsFault(state.readings);
}

type Answer = { readonly response: Response; readonly body: unknown } | { readonly failed: "offline" | "unreachable" };

/** Never throws. The body is null if it is not JSON, such as a page from the host in front of our server. */
async function request(path: string, init: RequestInit, limitMs: number, stop?: AbortSignal): Promise<Answer> {
  const controller = new AbortController();
  let late = false;
  const abort = (): void => controller.abort();
  const timer = setTimeout(() => {
    late = true;
    abort();
  }, limitMs);
  stop?.addEventListener("abort", abort);
  try {
    const response = await fetch(path, { ...init, signal: controller.signal });
    const text = response.status === 304 ? "" : await response.text();
    try {
      return { response, body: JSON.parse(text) as unknown };
    } catch {
      return { response, body: null };
    }
  } catch {
    return { failed: late ? "unreachable" : "offline" };
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener("abort", abort);
  }
}

const errorIn = (body: unknown): string | null => (body as Partial<CommandReply> | null)?.error?.code ?? null;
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
  /** `unreachable`: no station data. `failed`: the server answered, but not with a state. */
  readonly link: "loading" | "live" | "offline" | "failed" | "unreachable";
  /** The first answer after a silence is late, which is normal while the database wakes up. */
  readonly waking: boolean;
  /** Nobody has touched the page for a while, so it asks for nothing. */
  readonly paused: boolean;
  /** Somebody asked to try again, and the answer is not there yet. */
  readonly retrying: boolean;
  /** A danger was open or reported when we last knew. */
  readonly danger: DangerHelp | null;
  /** What happened to the cases while nobody looked. Null when there is nothing to say. */
  readonly away: readonly Words[] | null;
  /** How long after `newsAt` the state may still pass for live. */
  readonly freshForMs: number;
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
  waking: false, paused: false, retrying: false, danger: null, away: null, freshForMs: POLL_MS + LATE_MS,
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
  private failures = 0;
  /** Until a state has arrived after somebody came back. */
  private cameBack = false;
  private lastTouch = 0;
  /** Since when we wait for the first answer after a silence, or null once it came. */
  private wakingSince: number | null = null;
  private slowTimer: ReturnType<typeof setTimeout> | undefined;
  /** What was known when somebody last looked, and when that was. */
  private left: { readonly state: AppState; readonly at: number; readonly paused: boolean } | null = null;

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
    window.addEventListener("offline", this.onVisible);
    for (const sign of SIGNS_OF_LIFE) window.addEventListener(sign, this.onTouch, { capture: true, passive: true });
    this.set({ danger: dangerRemembered() });
    this.onVisible();
  }
  private stop(): void {
    this.running = false;
    document.removeEventListener("visibilitychange", this.onVisible);
    window.removeEventListener("online", this.onVisible);
    window.removeEventListener("offline", this.onVisible);
    for (const sign of SIGNS_OF_LIFE) window.removeEventListener(sign, this.onTouch, { capture: true });
    this.hush();
  }
  /** Stops asking: no timer and no request is left. */
  private hush(): void {
    clearTimeout(this.timer);
    clearTimeout(this.slowTimer);
    this.polling?.abort();
    this.polling = null;
  }
  /** Nobody is looking from now on. */
  private leave(paused: boolean): void {
    this.hush();
    const { state } = this.snapshot;
    if (state !== null) this.left ??= { state, at: Date.now(), paused };
  }
  /** Somebody is here again. The database may have gone to sleep meanwhile. */
  private wake(): void {
    this.lastTouch = Date.now();
    this.wakingSince = Date.now();
    this.cameBack = true;
    if (this.snapshot.paused) this.set({ paused: false });
  }
  private readonly onVisible = (): void => {
    if (document.visibilityState !== "visible") {
      this.leave(false);
      return;
    }
    this.hush();
    this.wake();
    void this.poll();
  };
  private readonly onTouch = (event: Event): void => {
    // The strip must stay until the tap on it is over, or the tap would end on what lies below it.
    const onStrip = (event.target as Partial<Element> | null)?.closest?.("[data-resume]") != null;
    if (onStrip && event.type !== "click") return;
    this.lastTouch = Date.now();
    if (!this.snapshot.paused) return;
    this.wake();
    void this.poll();
  };
  private pauseLeftMs(): number {
    return this.lastTouch + (this.snapshot.danger ? PAUSE_IN_DANGER_MS : PAUSE_AFTER_MS) - Date.now();
  }
  private later(ms: number): void {
    clearTimeout(this.timer);
    if (!this.running || document.visibilityState !== "visible") return;
    this.timer = setTimeout(() => {
      if (this.pauseLeftMs() > 0) {
        void this.poll();
        return;
      }
      this.leave(true);
      this.set({ paused: true, waking: false, retrying: false });
    }, Math.max(0, Math.min(ms, this.pauseLeftMs())));
  }

  /** The button on the screen that says that there is no data. */
  readonly retry = (): void => {
    this.hush();
    this.set({ retrying: true });
    void this.poll();
  };
  readonly dismissAway = (): void => this.set({ away: null });

  /** Notes a failure and says how long to wait before the next try. */
  private missed(link: "offline" | "failed" | "unreachable", errorCode: string | null = null): number {
    const waited = this.wakingSince === null ? Infinity : Date.now() - this.wakingSince;
    if (link === "unreachable" && waited < WAKE_MS) {
      this.set({ waking: true });
      return Math.min(WAKE_RETRY_MS, WAKE_MS - waited);
    }
    this.wakingSince = null;
    this.failures += 1;
    this.set({ link, errorCode, waking: false, retrying: false });
    return Math.min(RETRY_MS * 2 ** (this.failures - 1), this.snapshot.danger ? MAX_RETRY_IN_DANGER_MS : MAX_RETRY_MS);
  }
  /** The parts of the screen that an answer from the server puts right. */
  private reached(): Partial<Snapshot> {
    clearTimeout(this.slowTimer);
    this.wakingSince = null;
    this.failures = 0;
    this.cameBack = false;
    return { link: "live", errorCode: null, waking: false, retrying: false, newsAt: Date.now() };
  }
  private nextPollMs(): number {
    const { state } = this.snapshot;
    return state !== null && !isBusy(state) ? CALM_POLL_MS : POLL_MS;
  }

  private async poll(): Promise<void> {
    // A command's answer carries the state, so a poll beside it could only bring an older one.
    if (this.waiting > 0 || this.polling !== null) return;
    const mine = new AbortController();
    this.polling = mine;
    clearTimeout(this.slowTimer);
    let limit = TIMEOUT_MS;
    if (this.wakingSince !== null) {
      limit = Math.max(1, this.wakingSince + WAKE_MS - Date.now());
      this.slowTimer = setTimeout(() => this.set({ waking: true }), SLOW_MS);
    }
    const answer = await request("/api/state", {
      cache: "no-store", headers: { ...(this.etag === null ? {} : { "If-None-Match": this.etag }), ...(this.cameBack ? CAME_BACK : {}) },
    }, limit, mine.signal);
    if (mine.signal.aborted) return;
    this.polling = null;
    clearTimeout(this.slowTimer);
    this.later(this.take(answer));
  }
  /** Shows what a poll brought and says when to ask again. */
  private take(answer: Answer): number {
    if ("failed" in answer) return this.missed(answer.failed);
    const { response, body } = answer;
    this.readClock(response);
    if (response.ok && body !== null) this.accept(body as AppState, response.headers.get("ETag"));
    else if (response.status === 304) this.set(this.reached());
    else {
      const code = errorIn(body);
      // Without our own code it is the host in front that gave up on our server.
      return code === DATA_UNREACHABLE || (code === null && response.status >= 502) ? this.missed("unreachable") : this.missed("failed", code ?? "internal");
    }
    return this.nextPollMs();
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
    let { away } = this.snapshot;
    if (this.left !== null && document.visibilityState === "visible") {
      const changes = !this.left.paused && Date.now() - this.left.at < AWAY_MS ? [] : whatChanged(this.left.state, state);
      if (changes.length > 0) away = changes;
      this.left = null;
    }
    const danger = dangerIn(state);
    rememberDanger(danger);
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
    this.set({ ...this.reached(), state, before, refused, danger, away, freshForMs: (isBusy(state) ? POLL_MS : CALM_POLL_MS) + LATE_MS });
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
    this.begin();
    const sent = this.queue.then(() => this.post(command));
    this.queue = sent;
    return sent;
  };

  /** A command works also while paused, and wakes the page up. */
  private begin(): void {
    this.waiting += 1;
    this.hush();
    if (this.snapshot.paused) this.wake();
    this.set({ sending: true });
  }

  /** Ahead of everything that is on its way, however long that takes. */
  private sendAtOnce(command: Command): Promise<Sent> {
    this.begin();
    return this.post(command);
  }

  private async post(command: Command): Promise<Sent> {
    let retry: number | null = null;
    let sent: Sent = null;
    const answer = await request("/api/command", {
      method: "POST", headers: { "Content-Type": "application/json", ...(this.cameBack ? CAME_BACK : {}) }, body: JSON.stringify(command),
    }, TIMEOUT_MS);
    const reply = "failed" in answer ? null : (answer.body as (CommandReply & { readonly danger?: true }) | null);
    if (!("failed" in answer)) this.readClock(answer.response);
    if (reply?.state !== undefined && !("failed" in answer)) {
      if (command.type === "reset_session") {
        this.left = null;
        this.set({ state: null, before: {}, refused: null, away: null });
      }
      this.accept(reply.state, answer.response.headers.get("ETag"));
      this.noteRefusal(command, reply);
      sent = reply;
    } else if ("failed" in answer && answer.failed === "offline") {
      retry = this.missed("offline");
    } else if (reply === null || errorIn(reply) === DATA_UNREACHABLE) {
      // It spoke of a danger, and nobody could write that down: show what to do all the same.
      if (reply?.danger) {
        const danger = this.snapshot.danger ?? "unsaved";
        rememberDanger(danger);
        this.set({ danger });
      }
      retry = this.missed("unreachable");
      sent = { ok: false, reason: null, error: { code: DATA_UNREACHABLE, message: "" } };
    } else {
      // Nothing to show from this answer. The next poll brings the state, or a new session.
      this.etag = null;
      sent = reply;
    }
    this.waiting -= 1;
    if (this.waiting === 0) {
      this.set({ sending: false });
      this.later(retry ?? this.nextPollMs());
    }
    return sent;
  }

  private noteRefusal(command: Command, reply: CommandReply): void {
    if (command.type !== "say_fixed" || reply.ok || reply.error?.code !== "still_broken" || reply.reason === null) return;
    const caseId = typeof command.caseId === "string" ? command.caseId : (reply.state.cases[0]?.id ?? "");
    this.refusals += 1;
    this.set({ refused: { id: this.refusals, caseId, reason: reply.reason, at: reply.state.clock.simTime, shownAt: Date.now(), goodSince: null, past: false } });
  }
}
