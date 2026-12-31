import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../../lib/engine";
import {
  CALM_POLL_MS, PAUSE_AFTER_MS, PAUSE_IN_DANGER_MS, POLL_MS, StationStore, WAKE_MS, type Snapshot,
} from "../../lib/client/store";
import { Browser, startServer, stopServer } from "../api/helpers";

const MINUTE = 60_000;

/** The little of a browser that the store touches. */
class Page extends EventTarget {
  visibilityState: "visible" | "hidden" = "visible";
}
let page: Page;
let screen: EventTarget;
let calls: { path: string; at: number; cameBack: boolean }[];
/** What the server does with a request. */
let serve: (path: string, init: RequestInit) => Promise<Response>;
let calm: AppState;
let busy: AppState;
let danger: AppState;
let stores: (() => void)[];

const answer = (state: AppState) => async (): Promise<Response> => Response.json(state, { headers: { ETag: `"${state.clock.simTime}"` } });
const down = async (): Promise<Response> => Response.json({ ok: false, notice: null, reason: null, error: { code: "data_unreachable", message: "" } }, { status: 503 });
/** Never answers, like a database that is asleep, but can be given up on. */
const hangs = (_path: string, init: RequestInit): Promise<Response> =>
  new Promise((_done, fail) => init.signal?.addEventListener("abort", () => fail(new Error("aborted"))));

beforeAll(async () => {
  const db = await startServer();
  const b = new Browser();
  await b.state();
  // Any speed but 1, or the store would set it.
  calm = await b.do({ type: "set_speed", speed: 5 });
  busy = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  danger = await b.do({ type: "report", text: "there is smoke", slot: 3 });
  await stopServer(db);
  expect(danger.cases.some((view) => view.state === "HAZARD")).toBe(true);
});

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  page = new Page();
  screen = new EventTarget();
  const kept = new Map<string, string>();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", screen);
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key),
  });
  calls = [];
  stores = [];
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    calls.push({ path, at: Date.now(), cameBack: new Headers(init.headers).get("X-Came-Back") === "1" });
    return serve(path, init);
  });
  serve = answer(calm);
});
afterEach(() => {
  for (const stop of stores) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function start(): { store: StationStore; now: () => Snapshot } {
  const store = new StationStore();
  stores.push(store.subscribe(() => undefined));
  return { store, now: store.get };
}
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const touch = (sign = "pointerdown"): boolean => screen.dispatchEvent(new Event(sign));
function show(state: "visible" | "hidden"): void {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
}
/** How many requests an event causes at once. */
const sentBy = (event: () => unknown): number => {
  const before = calls.length;
  event();
  return calls.length - before;
};
const during = async (ms: number): Promise<number> => {
  const before = calls.length;
  await pass(ms);
  return calls.length - before;
};

describe("how often it asks", () => {
  it("every 10 seconds while nothing is open, every 1.5 while something is", async () => {
    start();
    await pass(10);
    expect(await during(MINUTE)).toBe(MINUTE / CALM_POLL_MS);
    serve = answer(busy);
    await pass(CALM_POLL_MS);
    expect(await during(MINUTE)).toBe(MINUTE / POLL_MS);
  });

  it("not at all while hidden, for 10 minutes, and at once on coming back", async () => {
    serve = answer(busy);
    const { now } = start();
    await pass(5_000);
    show("hidden");
    expect(await during(10 * MINUTE)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(sentBy(() => show("visible"))).toBe(1);
    expect(now().paused).toBe(false);
  });

  it("does not start in a tab that opens in the background", async () => {
    page.visibilityState = "hidden";
    start();
    expect(await during(10 * MINUTE)).toBe(0);
    expect(sentBy(() => show("visible"))).toBe(1);
  });

  it.each([["nothing open", () => calm], ["a fault open", () => busy]])("stops 5 minutes after the last touch, then sends nothing for 10 minutes: %s", async (_name, state) => {
    serve = answer(state());
    const { now } = start();
    await pass(4 * MINUTE);
    touch("keydown");
    await pass(PAUSE_AFTER_MS - 100);
    expect(now().paused).toBe(false);
    await pass(200);
    expect(now().paused).toBe(true);
    expect(await during(10 * MINUTE)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["pointerdown", "keydown", "wheel", "touchmove"])("resumes at once on %s", async (sign) => {
    const { now } = start();
    await pass(PAUSE_AFTER_MS + 100);
    expect(now().paused).toBe(true);
    expect(sentBy(() => touch(sign))).toBe(1);
    expect(now().paused).toBe(false);
    await pass(1);
    expect(await during(CALM_POLL_MS)).toBe(1);
  });

  it("sends a command while paused, and goes on", async () => {
    const { store, now } = start();
    await pass(PAUSE_AFTER_MS + 100);
    serve = async () => Response.json({ ok: true, notice: null, reason: null, error: null, state: busy });
    const sent = store.tap({ type: "report", text: "x" });
    await pass(1);
    expect((await sent)?.ok).toBe(true);
    expect(calls.at(-1)?.path).toBe("/api/command");
    expect(now()).toMatchObject({ paused: false, link: "live" });
  });

  it("keeps asking during a danger, but for 30 minutes at most", async () => {
    serve = answer(danger);
    const { now } = start();
    await pass(PAUSE_IN_DANGER_MS - 1_000);
    expect(now().paused).toBe(false);
    expect(await during(900)).toBeLessThanOrEqual(1);
    await pass(1_000);
    expect(now().paused).toBe(true);
    expect(await during(10 * MINUTE)).toBe(0);
  });

  it("pauses soon after a danger has been signed off, if nobody is there", async () => {
    serve = answer(danger);
    const { now } = start();
    await pass(10 * MINUTE);
    expect(now().paused).toBe(false);
    serve = answer({ ...danger, cases: danger.cases.map((view) => ({ ...view, state: "VERIFYING", hazard: { ...view.hazard, status: "none" } })) });
    await pass(2 * POLL_MS);
    expect(now().paused).toBe(true);
  });
});

describe("when the data cannot be reached", () => {
  it("says that it is waking up for 10 seconds, and only then that it cannot", async () => {
    serve = down;
    const { now } = start();
    await pass(100);
    expect(now()).toMatchObject({ waking: true, link: "loading" });
    await pass(WAKE_MS - 200);
    expect(now()).toMatchObject({ waking: true, link: "loading" });
    await pass(1_200);
    expect(now()).toMatchObject({ waking: false, link: "unreachable" });
  });

  it("the same when nothing answers at all, and it is well when the answer comes in time", async () => {
    serve = hangs;
    const first = start();
    await pass(500);
    expect(first.now().waking).toBe(false);
    await pass(1_000);
    expect(first.now()).toMatchObject({ waking: true, link: "loading" });
    await pass(WAKE_MS);
    expect(first.now().link).toBe("unreachable");

    serve = down;
    const second = start();
    await pass(4_000);
    serve = answer(calm);
    await pass(1_100);
    expect(second.now()).toMatchObject({ waking: false, link: "live" });
  });

  it("does not call it waking when it fails in the middle", async () => {
    serve = answer(busy);
    const { now } = start();
    await pass(20_000);
    serve = down;
    await pass(POLL_MS + 10);
    expect(now()).toMatchObject({ waking: false, link: "unreachable" });
  });

  it("tries again with growing pauses, up to 30 seconds, and at once with the button", async () => {
    serve = answer(busy);
    const { store, now } = start();
    await pass(20_000);
    serve = down;
    await pass(POLL_MS);
    const from = calls.length - 1;
    await pass(2 * MINUTE);
    const gaps = calls.slice(from).map(({ at }, i, all) => (i === 0 ? 0 : at - all[i - 1].at)).slice(1);
    expect(gaps).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    serve = answer(busy);
    store.retry();
    expect(now().retrying).toBe(true);
    await pass(1);
    expect(now()).toMatchObject({ link: "live", retrying: false });
  });

  it("knows a page from the host in front of the server from an answer of our own", async () => {
    serve = answer(busy);
    const { now } = start();
    await pass(20_000);
    serve = async () => new Response("<html>504</html>", { status: 504 });
    await pass(POLL_MS + 10);
    expect(now().link).toBe("unreachable");
    serve = async () => Response.json({ ok: false, error: { code: "too_many_sessions", message: "" } }, { status: 429 });
    await pass(2_100);
    expect(now()).toMatchObject({ link: "failed", errorCode: "too_many_sessions" });
  });

  it("remembers a danger, also over a reload, until the state says that it is over", async () => {
    serve = answer(danger);
    const { now } = start();
    await pass(10);
    expect(now().danger).toBe("arranging");
    serve = down;
    const reloaded = start();
    await pass(WAKE_MS + 1_100);
    expect(reloaded.now()).toMatchObject({ state: null, link: "unreachable", danger: "arranging" });
    serve = answer(calm);
    reloaded.store.retry();
    await pass(1);
    expect(reloaded.now().danger).toBeNull();
  });

  it("gives advice for a danger that was reported when nobody could write it down", async () => {
    const { store, now } = start();
    await pass(20_000);
    serve = async () => Response.json({ ok: false, notice: null, reason: null, error: { code: "data_unreachable", message: "" }, danger: true }, { status: 503 });
    const sent = store.tap({ type: "report", text: "smoke" });
    await pass(1);
    expect(await sent).toMatchObject({ ok: false, error: { code: "data_unreachable" } });
    expect(now()).toMatchObject({ link: "unreachable", danger: "unsaved" });
    // Also over a reload: nobody has been told, so no technician may be promised.
    serve = down;
    const reloaded = start();
    await pass(1);
    expect(reloaded.now().danger).toBe("unsaved");
  });

  it("knows from the last state that the technician is there", async () => {
    serve = answer({ ...danger, jobCards: danger.jobCards.map((card) => ({ ...card, status: "on_site" as const })) });
    const { now } = start();
    await pass(10);
    expect(now().danger).toBe("here");
  });
});

describe("coming back", () => {
  it("tells the server with its first request, until a state has arrived, and not after that", async () => {
    serve = answer(busy);
    start();
    await pass(10 * POLL_MS);
    expect(calls.map((each) => each.cameBack)).toEqual([true, ...calls.slice(1).map(() => false)]);
    for (const back of [() => show("visible"), () => touch()]) {
      if (back.toString().includes("visible")) show("hidden");
      await pass(PAUSE_AFTER_MS + 100);
      calls = [];
      serve = down;
      back();
      await pass(1_100);
      serve = answer(busy);
      await pass(1_100 + 2 * POLL_MS);
      expect(calls.map((each) => each.cameBack)).toEqual([true, true, true, ...calls.slice(3).map(() => false)]);
      expect(calls.length).toBeGreaterThan(3);
    }
  });
  it("tells it with a command too, if that comes first", async () => {
    const { store } = start();
    await pass(PAUSE_AFTER_MS + 100);
    calls = [];
    void store.tap({ type: "say_fixed" });
    expect(calls).toEqual([]);
    await pass(1);
    expect(calls[0]).toMatchObject({ path: "/api/command", cameBack: true });
  });
  it("says what happened to the cases, once", async () => {
    const { store, now } = start();
    await pass(PAUSE_AFTER_MS + 100);
    await pass(MINUTE);
    serve = answer(danger);
    touch();
    await pass(1);
    expect(now().away?.map((words) => words.en)).toEqual(["Slot 3: new case, danger, all checks are stopped."]);
    store.dismissAway();
    expect(now().away).toBeNull();
    await pass(MINUTE);
    expect(now().away).toBeNull();
  });
  it("says nothing if nothing changed, or after a short look away", async () => {
    const { now } = start();
    await pass(PAUSE_AFTER_MS + MINUTE);
    touch();
    await pass(1);
    expect(now().away).toBeNull();
    show("hidden");
    await pass(3_000);
    serve = answer(busy);
    show("visible");
    await pass(1);
    expect(now().away).toBeNull();
  });
});
