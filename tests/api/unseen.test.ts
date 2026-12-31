import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { PAUSE_AFTER_MS, POLL_MS, StationStore } from "../../lib/client/store";
import { phoneScreen } from "../../lib/client/view";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { handleState } from "../../lib/session";
import { Browser, MINUTE, SECOND, later, powerCut, startServer, stopServer, theCase } from "./helpers";

/**
 * A message that ran out while no screen showed it is shown again for its whole
 * time before anybody is sent. Here the real screen code talks to the real API.
 */
let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

class Page extends EventTarget {
  visibilityState: "visible" | "hidden" = "visible";
}
/** An open screen of this browser's session. */
class Screen {
  readonly page = new Page();
  readonly window = new EventTarget();
  readonly store = new StationStore();
  requests = 0;
  private readonly running = new Set<Promise<unknown>>();
  private stop: () => void = () => undefined;

  constructor(browser: Browser) {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    vi.stubGlobal("document", this.page);
    vi.stubGlobal("window", this.window);
    vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
      this.requests += 1;
      const answer = handleState(new Request(`https://station.test${path}`, { headers: { ...(init.headers as Record<string, string>), cookie: browser.cookie ?? "" } }));
      this.running.add(answer);
      void answer.finally(() => this.running.delete(answer));
      return answer;
    });
  }
  async open(): Promise<void> {
    this.stop = this.store.subscribe(() => undefined);
    await this.settle();
  }
  close(): void {
    this.stop();
    vi.unstubAllGlobals();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  }
  /** Until every answer is there and has been taken in. */
  private async settle(): Promise<void> {
    do {
      await Promise.allSettled(this.running);
      await new Promise((done) => setImmediate(done));
    } while (this.running.size > 0);
  }
  async pass(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= POLL_MS / 3) {
      await vi.advanceTimersByTimeAsync(Math.min(left, POLL_MS / 3));
      await this.settle();
    }
  }
  /** Nobody touches it until it pauses, or it goes behind another tab. */
  async leave(how: "pause" | "hidden tab"): Promise<void> {
    if (how === "hidden tab") {
      this.page.visibilityState = "hidden";
      this.page.dispatchEvent(new Event("visibilitychange"));
      return;
    }
    // As if the last touch had been almost 5 minutes ago, so that the pause falls into the message.
    (this.store as unknown as { lastTouch: number }).lastTouch = Date.now() - PAUSE_AFTER_MS + 5 * SECOND;
    await this.pass(6 * SECOND);
    expect(this.store.get().paused).toBe(true);
  }
  async comeBack(how: "pause" | "hidden tab"): Promise<void> {
    if (how === "pause") this.window.dispatchEvent(new Event("pointerdown"));
    else {
      this.page.visibilityState = "visible";
      this.page.dispatchEvent(new Event("visibilitychange"));
    }
    await this.settle();
  }
  get state(): AppState {
    const { state } = this.store.get();
    if (state === null) throw new Error("no state");
    return state;
  }
}

const texts = (state: AppState): string[] => theCase(state).timeline.map((each) => each.text);
const count = (state: AppState, text: string): number => texts(state).filter((each) => each === text).length;

describe.each([1, 60])("at x%i", (speed) => {
  let b: Browser;
  let screen: Screen | null = null;
  beforeEach(async () => {
    // A new minute, or the limit for new sessions would count.
    later(2 * MINUTE);
    b = new Browser();
    await b.state();
    later(777);
  });
  afterEach(() => {
    screen?.close();
    screen = null;
  });
  const pass = async (minutes: number, until: (state: AppState) => boolean): Promise<AppState> => {
    let state = await b.state();
    for (let i = 0; i < minutes * 2 && !until(state); i += 1) {
      later((30 * SECOND) / speed);
      state = await b.state();
    }
    expect(until(state)).toBe(true);
    return state;
  };
  const question = (state: AppState) => theCase(state).power?.question ?? null;
  const say = (state: AppState, answer: string): Promise<AppState> =>
    b.do({ type: "answer_power_question", caseId: "case-1", questionId: question(state)?.questionId, answer });

  /** Each brings the session to its first message. */
  const messages = {
    "the neighbour question": {
      reach: async () => {
        await b.do({ type: "report", text: "slot 3 charge nahi ho raha" });
        await b.do({ type: "inject_fault", causeId: "C2" });
        await b.do({ type: "set_speed", speed });
        const asked = await say(await pass(14, (each) => question(each) !== null), "no");
        expect(question(asked)).toMatchObject({ about: "neighbours" });
      },
      id: (state: AppState) => question(state)?.questionId ?? null,
      shows: "power_question",
      reason: "No answer to 2 messages about the power.",
    },
    "a check with the supply gone": {
      reach: async () => {
        await b.do({ type: "inject_fault", causeId: "C5", slot: 3 });
        await b.watch(4 * MINUTE, (each) => each.cases[0]?.currentCheck?.id === "clear_vents");
        const state = await b.do({ type: "inject_fault", causeId: "C1" });
        expect(theCase(state).currentCheck?.id).toBe("clear_vents");
        await b.do({ type: "set_speed", speed });
        const asked = await pass(12, (each) => texts(each).some((text) => text.includes("Waiting for the answer to the check")));
        expect(asked.readings.supplyPresent).toBe(false);
      },
      id: (state: AppState) => theCase(state).questionId,
      shows: "check",
      reason: "no supply, and no answer to 2 messages about the check.",
    },
    "a check with a silent station": {
      reach: async () => {
        // Silence alone is found to be the router at once. A check stays open in it only after a "Yes".
        b = await powerCut(speed);
        await say(await pass(12, (each) => question(each) !== null), "yes");
        const asked = await pass(12, (each) => texts(each).some((text) => text.includes("Waiting for the answer to the check")));
        expect(asked.readings.supplyPresent).toBeNull();
      },
      id: (state: AppState) => theCase(state).questionId,
      shows: "check",
      reason: "no readings, and no answer to 2 messages about the check.",
    },
  } as const;

  const table = (Object.keys(messages) as (keyof typeof messages)[]).flatMap((what) =>
    ([1, 2] as const).flatMap((message) => (["pause", "hidden tab"] as const).map((how) => ({ what, message, how }))));

  it.each(table)("$what, message $message, $how", async ({ what, message, how }) => {
    const { reach, id, shows, reason } = messages[what];
    await reach();
    if (message === 2) later(POWER_ANSWER_REAL_MS + SECOND);
    const asked = await b.state();
    expect(asked.jobCards).toEqual([]);
    screen = new Screen(b);
    await screen.open();
    const before = id(screen.state);
    expect(before).not.toBeNull();

    await screen.leave(how);
    const { requests } = screen;
    await screen.pass(10 * MINUTE);
    expect(screen.requests).toBe(requests);

    await screen.comeBack(how);
    expect(screen.state.jobCards).toEqual([]);
    expect(phoneScreen(theCase(screen.state))).toBe(shows);
    expect(id(screen.state)).toBe(before);
    expect(count(screen.state, "The question is on the screen again. The time to answer starts again.")).toBeGreaterThan(0);
    // Its whole time, on a screen that stays open.
    await screen.pass(POWER_ANSWER_REAL_MS - 4 * SECOND);
    expect(screen.state.jobCards).toEqual([]);
    expect(id(screen.state)).toBe(before);
    // Only then it counts: the second message, or a technician.
    await screen.pass(8 * SECOND);
    expect(screen.state.jobCards).toHaveLength(message - 1);
    if (message === 2) expect(texts(screen.state).some((text) => text.includes(reason))).toBe(true);
    else expect(phoneScreen(theCase(screen.state))).toBe(shows);
  });
});
