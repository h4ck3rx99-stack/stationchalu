import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "../../lib/db";
import { MAX_EVENTS_PER_SESSION, MAX_NEW_SESSIONS_PER_MINUTE } from "../../lib/session/service";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));
afterEach(() => {
  vi.restoreAllMocks();
  // Each test starts in its own minute, so that new sessions are not limited.
  later(2 * MINUTE);
});

const opened = async (): Promise<Browser> => {
  const b = new Browser();
  await b.state();
  return b;
};
const idOf = (b: Browser): string => b.cookie?.split("=")[1] ?? "";

describe("sessions", () => {
  it("sets a random 128-bit id in a safe cookie, once", async () => {
    const b = new Browser();
    const response = await b.getRaw();
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^stationchalu_session=[0-9a-f]{32}; /);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(cookie).toContain(part);
    expect((await b.getRaw()).headers.get("set-cookie")).toBeNull();
    expect(JSON.stringify(await b.state())).not.toContain(idOf(b));
  });

  it("keeps two visitors apart", async () => {
    const [a, b] = [await opened(), await opened()];
    expect(idOf(a)).not.toBe(idOf(b));
    await a.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await a.do({ type: "set_speed", speed: 10 });
    expect(await b.state()).toMatchObject({ cases: [], simulator: { faults: [] }, clock: { speed: 1 } });
    // The same fault id exists only in the other session.
    expect(await b.send({ type: "repair", faultId: "fault-1" })).toMatchObject({ ok: false, error: { code: "no_fault" } });
    expect(await b.send({ type: "say_fixed", caseId: "case-1" })).toMatchObject({ ok: false, error: { code: "no_case" } });
    expect((await a.state()).simulator.faults).toHaveLength(1);
  });

  it("a guessed or made-up id opens nothing and is never adopted", async () => {
    const victim = await opened();
    await victim.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const real = idOf(victim);
    const guesses = ["0".repeat(32), real.slice(0, 31), `${real}0`, real.toUpperCase().replace(/[0-9]/g, "A"), "' or 1=1 --", "%", ""];
    for (const guess of guesses) {
      const thief = new Browser();
      thief.cookie = `stationchalu_session=${guess}`;
      expect((await thief.postRaw({ type: "say_fixed" })).status).toBe(401);
      const state = await thief.state();
      expect(state.cases).toEqual([]);
      expect(idOf(thief)).not.toBe(guess);
      expect(idOf(thief)).toMatch(/^[0-9a-f]{32}$/);
    }
  });

  it("reset gives a new session and deletes the old one", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const old = b.cookie;
    expect(await b.do({ type: "reset_session" })).toMatchObject({ cases: [], simulator: { faults: [] } });
    expect(b.cookie).not.toBe(old);
    expect(await db.loadSession(old?.split("=")[1] ?? "", 0)).toBeNull();
    expect((await b.state()).cases).toEqual([]);
  });

  it("limits new sessions per minute with a clear message, and old visitors are not affected", async () => {
    const b = await opened();
    let last = await new Browser().getRaw();
    for (let i = 0; i < MAX_NEW_SESSIONS_PER_MINUTE && last.status === 200; i += 1) last = await new Browser().getRaw();
    expect(last.status).toBe(429);
    expect(await last.json()).toMatchObject({ error: { code: "too_many_sessions" } });
    // A refused reset keeps the session it has.
    expect((await b.postRaw({ type: "reset_session" })).status).toBe(429);
    expect((await b.getRaw()).status).toBe(200);
  });

  it("limits the events of one session with a clear message", async () => {
    const b = await opened();
    const used = (await b.state()).events.used;
    const filler = Array.from({ length: MAX_EVENTS_PER_SESSION - used }, (_, i) => ({
      seq: used + 1 + i, simTime: 0, serverTime: 0, type: "clock_speed_changed",
      payload: { speed: 1, serverTime: Date.now(), actor: "operations" },
    }));
    expect(await db.append(idOf(b), used, filler, Date.now())).toBe(true);
    const full = await b.send({ type: "inject_fault", causeId: "C4", slot: 3 });
    expect(full).toMatchObject({ ok: false, error: { code: "session_full" } });
    expect(full.state.events.used).toBe(MAX_EVENTS_PER_SESSION);
    expect((await b.do({ type: "reset_session" })).events.used).toBe(used);
  });

  it("deletes sessions that nobody has used for a week, but not one that is still polled", async () => {
    const [gone, kept] = [await opened(), await opened()];
    later(6 * 24 * 60 * MINUTE);
    await kept.state();
    later(2 * 24 * 60 * MINUTE);
    await opened();
    expect(await db.loadSession(idOf(gone), 0)).toBeNull();
    expect(await db.loadSession(idOf(kept), 0)).not.toBeNull();
  });
});

describe("nothing in a body can forge anything", () => {
  it("refuses fields that are not on the list: time, seq, evidence, session", async () => {
    const b = await opened();
    const used = (await b.state()).events.used;
    for (const extra of [
      { simTime: 9e9 }, { now: 9e9 }, { serverTime: 9e9 }, { seq: 1 }, { sessionId: "x" }, { actor: "gate" },
      { evidence: { gate: { passed: true } } }, { events: [] }, { __proto__x: 1 },
    ]) {
      const response = await b.postRaw({ type: "say_fixed", ...extra });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "bad_command" } });
    }
    for (const type of ["case_closed", "gate_result", "case_state_changed", "fault_repaired", "run_gate", "close", "toString", "__proto__", "constructor"]) {
      expect((await b.postRaw({ type, caseId: "case-1", actor: "gate", evidence: {} })).status).toBe(400);
    }
    expect((await b.state()).events.used).toBe(used);
  });

  it("refuses values that are not on the list, with a useful message", async () => {
    const b = await opened();
    const bad: [Record<string, unknown>, string][] = [
      [{ type: "inject_fault", causeId: "C99", slot: 1 }, "causeId"],
      [{ type: "inject_fault", causeId: "C4", slot: 9 }, "slot"],
      [{ type: "inject_fault", causeId: "C4", slot: "3" }, "slot"],
      [{ type: "set_speed", speed: 61 }, "speed"],
      [{ type: "set_speed", speed: 0 }, "speed"],
      [{ type: "set_speed", speed: 1.5 }, "speed"],
      [{ type: "report", text: "" }, "text"],
      [{ type: "report", text: "x".repeat(501) }, "text"],
      [{ type: "answer_check", checkId: "open_charger", answer: "yes" }, "checkId"],
      [{ type: "answer_check", checkId: "clear_vents", answer: "on" }, "answer"],
      [{ type: "answer_hazard_question", answer: "maybe" }, "answer"],
      [{ type: "place_battery" }, "slot"],
    ];
    for (const [body, field] of bad) {
      const response = await b.postRaw(body);
      expect(response.status).toBe(400);
      expect((await response.json()).error.message).toContain(`"${field}"`);
    }
  });

  it("refuses bodies that are not small JSON objects", async () => {
    const b = await opened();
    expect((await b.postRaw("{")).status).toBe(400);
    for (const body of ["null", "[]", '"x"', "1"]) expect((await b.postRaw(body)).status).toBe(400);
    expect((await b.postRaw(JSON.stringify({ type: "report", text: "x".repeat(9_000) }))).status).toBe(413);
    // A form on another site can send this type, but not JSON.
    expect((await b.postRaw('{"type":"say_fixed"}', { "content-type": "text/plain" })).status).toBe(415);
  });

  it("text comes back as text, whatever is in it", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const detail = "E20'); drop table events; -- <script>alert(1)</script> \u0000";
    const check = theCase(await b.state()).currentCheck;
    const state = await b.do({ type: "answer_check", checkId: check?.id, answer: "not_sure", detail });
    expect(theCase(state).checksDone[0].detail).toBe(detail.replace("\u0000", "").trim());
    expect((await b.state()).cases).toHaveLength(1);
  });

  it("an error on the server gives a plain answer with no details, and the next request works", async () => {
    const b = await opened();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(db, "loadSession").mockRejectedValueOnce(new Error("secret host db.internal refused"));
    const response = await b.getRaw();
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("secret");
    expect(text).not.toMatch(/\bat .*:\d+/);
    expect((await b.getRaw()).status).toBe(200);
  });
});

describe("polling", () => {
  it("answers 304 until something changes, and never across sessions", async () => {
    const b = await opened();
    const first = await b.getRaw();
    const etag = first.headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    const same = await b.getRaw({ "if-none-match": etag });
    expect(same.status).toBe(304);
    expect(await same.text()).toBe("");
    expect((await b.getRaw({ "if-none-match": `W/${etag}, "other"` })).status).toBe(304);
    // Another visitor at the same moment, with an equally long log.
    expect((await new Browser().getRaw({ "if-none-match": etag })).status).toBe(200);

    later(SECOND);
    expect((await b.getRaw({ "if-none-match": etag })).status).toBe(304);
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    expect((await b.getRaw({ "if-none-match": etag })).status).toBe(200);
  });

  it("changes with every new reading, every 5 simulated seconds", async () => {
    const b = await opened();
    const etag = (await b.getRaw()).headers.get("etag") ?? "";
    later(5 * SECOND);
    const next = await b.getRaw({ "if-none-match": etag });
    expect(next.status).toBe(200);
    expect((await next.json()).clock.simTime).toBe(5 * SECOND);
  });

  it("does not write to the database when nothing is due", async () => {
    const b = await opened();
    const append = vi.spyOn(db, "append");
    const touch = vi.spyOn(db, "touchSession");
    for (let i = 0; i < 20; i += 1) {
      later(5 * SECOND);
      await b.state();
    }
    expect(append).not.toHaveBeenCalled();
    expect(touch).not.toHaveBeenCalled();
  });
});
