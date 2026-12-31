import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import type { ApiCommand } from "../../lib/session";
import { MAX_EVENTS_PER_SESSION } from "../../lib/session/service";
import { Browser, MINUTE, SECOND, followTheScreens, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));
// New sessions are limited per minute.
afterEach(() => later(2 * MINUTE));

const opened = async (): Promise<Browser> => {
  const b = new Browser();
  await b.state();
  later(777);
  return b;
};
const SMOKE = "there is smoke and fire";
const hazardous = (state: AppState): boolean => state.cases.some((each) => each.hazard.status === "active");
const expectHazard = (state: AppState, story: string): void => {
  expect(hazardous(state), story).toBe(true);
  expect(state.station.status, story).toBe("blocked");
  expect(state.jobCards.some((each) => each.status === "en_route" || each.status === "on_site"), story).toBe(true);
};

describe("B1: hazard words are never lost", () => {
  /** One valid body per command. A new command does not compile until it is here. */
  const BODIES: { [Type in ApiCommand["type"]]: Record<string, unknown> } = {
    inject_fault: { causeId: "C4", slot: 5 },
    repair: { faultId: "fault-1" },
    set_speed: { speed: 5 },
    report: { text: "not charging", slot: 3 },
    answer_power_question: { answer: "yes", questionId: "x" },
    answer_check: { checkId: "look_slot_light", answer: "not_sure", detail: "ok", questionId: "1" },
    answer_hazard_question: { answer: "no", questionId: "1" },
    say_fixed: {},
    request_technician: {},
    technician_arrive: {},
    sign_off: { note: "ok", causeId: "C4" },
    place_battery: { slot: 6 },
    reset_session: {},
  };
  const FIELDS = [...new Set(Object.values(BODIES).flatMap((body) => Object.keys(body))), "caseId", "aFieldNobodyThoughtOf"];

  it.each(Object.keys(BODIES) as ApiCommand["type"][])("%s: in any field, accepted or refused, with or without a case", async (type) => {
    for (const withCase of [true, false]) {
      for (const field of FIELDS.filter((_, index) => withCase || index % 3 === 0)) {
        const c = await opened();
        if (withCase) await c.do({ type: "inject_fault", causeId: "C4", slot: 3 });
        const response = await c.postRaw({ type, ...BODIES[type], [field]: SMOKE });
        const reply = await response.json();
        const story = `${type}.${field} (${response.status})`;
        // The answer itself already shows the hazard screen.
        expect(reply.state, story).toBeDefined();
        expectHazard(reply.state, story);
        expectHazard(await c.state(), story);
        later(5 * SECOND);
      }
    }
  }, 30_000);

  it("the evaluator's two reproductions", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const late = await b.send({ type: "answer_check", checkId: "look_slot_light", answer: "not_sure", detail: "aag lag gayi, smoke aa raha hai" });
    expect(late.ok).toBe(false);
    expectHazard(late.state, "a check that is not waiting");

    const c = await opened();
    await c.do({ type: "set_speed", speed: 60 });
    await c.do({ type: "inject_fault", causeId: "C6", slot: 3 });
    let state = await c.do({ type: "place_battery", slot: 3 });
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      later(SECOND);
      const id = theCase(state).currentCheck?.id;
      state = await c.do({ type: "answer_check", checkId: id, answer: id === "put_good_battery_in_bad_slot" ? "charges" : "not_sure" });
    }
    const step = theCase(state).partnerFix?.id ?? "reseat_connector";
    const refused = await c.send({ type: "answer_check", checkId: step, answer: "not_sure", detail: SMOKE });
    expectHazard(refused.state, `fix step ${step}`);
  });

  it("also in a text that is too long, in broken JSON and in a body over the limit", async () => {
    for (const raw of [
      JSON.stringify({ type: "report", text: `${"x ".repeat(400)} ${SMOKE}` }),
      `{"type":"report","text":"${SMOKE}"`,
      JSON.stringify({ type: "report", text: `${SMOKE} ${"x ".repeat(9_000)}` }),
      JSON.stringify([SMOKE]),
      JSON.stringify({ type: "no_such_command", deep: { er: [{ text: SMOKE }] } }),
    ]) {
      const b = await opened();
      const response = await b.postRaw(raw);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expectHazard((await response.json()).state, raw.slice(0, 60));
    }
  });

  it("an unclear text in a refused command still asks the hazard question", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const reply = await b.send({ type: "answer_check", checkId: "look_slot_light", answer: "red", detail: "batti jal rahi hai" });
    expect(reply.ok).toBe(false);
    expect(theCase(reply.state).hazard.status).toBe("asking");
  });

  it("a sign-off whose note describes danger does not end the hazard", async () => {
    const b = await opened();
    await b.do({ type: "report", text: SMOKE, slot: 3 });
    await b.do({ type: "technician_arrive" });
    const reply = await b.send({ type: "sign_off", note: "sparks from slot 3" });
    expect(reply).toMatchObject({ ok: false, error: { code: "hazard_in_note" } });
    expect(theCase(reply.state)).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
    expect(reply.state.jobCards[0].status).toBe("on_site");
    expect(theCase(await b.do({ type: "sign_off", note: "all checked" })).state).toBe("VERIFYING");
  });

  it("the ids that a command may contain are not words", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const reply = await b.send({ type: "answer_hazard_question", answer: "fire_or_smoke" });
    expect(reply).toMatchObject({ ok: false, error: { code: "not_asked" } });
    expect(hazardous(reply.state)).toBe(false);
  });
});

describe("B2: a hot slot is excused only while the same battery is really cooling", () => {
  /** Slot 3's battery is over the limit, and the technician is there. */
  const hot = async (): Promise<Browser> => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C9", slot: 3 });
    await b.watch(3 * MINUTE, hazardous);
    await b.do({ type: "technician_arrive" });
    return b;
  };
  /** Repaired and cooling for 20 s, but still over the limit. */
  const cooling = async (): Promise<Browser> => {
    const b = await hot();
    await b.watch(90 * SECOND, (each) => (each.readings.slots[3].batteryTemp ?? 0) > 70);
    await b.do({ type: "repair", faultId: "fault-1" });
    later(20 * SECOND);
    return b;
  };

  it("nothing repaired: the sign-off is refused, and the same technician stays", async () => {
    const b = await hot();
    const { ok, error, reason, state } = await b.send({ type: "sign_off" });
    expect(ok).toBe(false);
    expect(error?.code).toBe("not_cooling");
    expect(error?.message).toMatch(/^Slot 3 is still [67]\d(\.\d)? °C and not cooling\.$/);
    expect(reason).toMatchObject({ code: "not_cooling", slot: 3, unit: "°C", measured: state.readings.slots[3].batteryTemp });
    expectHazard(state, "after the refused sign-off");
    expect(state.jobCards.map((each) => each.status)).toEqual(["on_site"]);
    expect((await b.watch(MINUTE)).cases.some((each) => each.state === "CLOSED")).toBe(false);
  });

  it("nothing repaired, and as hot as it gets: flat is not cooling", async () => {
    const b = await hot();
    await b.watch(5 * MINUTE);
    const flat = await b.send({ type: "sign_off" });
    expect(flat.error?.code).toBe("not_cooling");
    expectHazard(flat.state, "flat");
  });

  it("signed off too early after a repair: refused, then accepted by the same technician once it falls", async () => {
    const b = await hot();
    await b.do({ type: "repair", faultId: "fault-1" });
    expect((await b.send({ type: "sign_off" })).error?.code).toBe("not_cooling");
    later(20 * SECOND);
    const signed = await b.do({ type: "sign_off" });
    expect(theCase(signed).state).toBe("VERIFYING");
    expect(signed.jobCards.map((each) => each.status)).toEqual(["done"]);
    expect(theCase(await b.watch(8 * MINUTE, (each) => theCase(each).state === "CLOSED")).state).toBe("CLOSED");
  });

  it("hot when it fell silent: no sign-off until the readings are back", async () => {
    const b = await hot();
    await b.do({ type: "inject_fault", causeId: "C10" });
    const refused = await b.send({ type: "sign_off" });
    expect(refused).toMatchObject({ ok: false, error: { code: "hot_and_silent" }, reason: { slot: 3, unit: "°C" } });
    expect(refused.state.jobCards.map((each) => each.status)).toEqual(["on_site"]);
  });

  it("repaired and falling: verification goes on, and the case closes", async () => {
    const b = await cooling();
    const signed = await b.do({ type: "sign_off" });
    expect(signed.readings.slots[3].batteryTemp).toBeGreaterThanOrEqual(60);
    expect(theCase(signed)).toMatchObject({ state: "VERIFYING", hazard: { status: "signed_off" } });
    const states = await b.watch(8 * MINUTE, (each) => hazardous(each) || theCase(each).state === "CLOSED");
    expect(theCase(states).state).toBe("CLOSED");
  });

  it("a new fault while it cools: a hazard again within two readings", async () => {
    const b = await cooling();
    expect(hazardous(await b.do({ type: "sign_off" }))).toBe(false);
    await b.do({ type: "inject_fault", causeId: "C9", slot: 3 });
    expectHazard(await b.watch(10 * SECOND, hazardous), "heating again");
  });

  it("another hot battery in the slot: a hazard at once, even if it is cooling", async () => {
    const b = await cooling();
    await b.do({ type: "sign_off" });
    // The same hot battery, moved: slot 4 was never signed off.
    await b.do({ type: "report", text: "help", slot: 3 });
    const id = b.cookie?.split("=")[1] ?? "";
    const { events } = (await db.loadSession(id, 0)) ?? { events: [] };
    const last = events[events.length - 1];
    const placed = { stationId: "sim-station-1", slot: 4, actor: "technician", battery: { id: "sim-battery-03", soc: null, inTest: false } };
    await db.append(id, last.seq, [{ seq: last.seq + 1, simTime: last.simTime, serverTime: Date.now(), type: "battery_placed", payload: placed }], Date.now());
    const state = await b.state();
    expect(state.readings.slots[4].batteryTemp).toBeGreaterThanOrEqual(60);
    expectHazard(state, "slot 4");
  });

  it("no contact while it was still hot: unknown is not cooled", async () => {
    const b = await cooling();
    await b.do({ type: "sign_off" });
    const state = await b.do({ type: "inject_fault", causeId: "C10" });
    expect(state.readings.slots[3].batteryTemp).toBeNull();
    expectHazard(state, "silent");
  });
});

describe("N1: Fixed is refused at once while a fresh reading still shows the fault", () => {
  const tap = async (b: Browser, reason: Record<string, unknown> = { code: "no_current", slot: 3, measured: 0, unit: "A" }) => {
    const before = await b.state();
    const reply = await b.send({ type: "say_fixed" });
    expect(reply).toMatchObject({ ok: false, error: { code: "still_broken" }, reason });
    expect(theCase(reply.state).state).toBe(theCase(before).state);
    expect(theCase(reply.state)).toMatchObject({ failedFixes: theCase(before).failedFixes, round: theCase(before).round });
    expect(reply.state.events.used).toBe(before.events.used);
    expect(theCase(reply.state).ranking).toEqual(theCase(before).ranking);
    return reply;
  };

  it("with the technician on the way, and the job goes on as if nothing was tapped", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    expect((await tap(b)).error?.message).toContain("Slot 3: no current, 0 A");
    later(4 * MINUTE);
    await tap(b);
    await b.do({ type: "technician_arrive" });
    await tap(b);
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "sign_off" });
    expect(theCase(await b.watch(4 * MINUTE)).state).toBe("CLOSED");
  });

  it("while diagnosing, waiting for power, or trying a fix", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await tap(b);

    const c = await opened();
    let state = await c.do({ type: "inject_fault", causeId: "C1" });
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      const id = theCase(state).currentCheck?.id;
      state = await c.do({ type: "answer_check", checkId: id, answer: id === "check_neighbour_power" ? "no" : "not_sure" });
    }
    expect(theCase(state).state).toBe("WAITING_POWER");
    await tap(c, { unit: "A", measured: 0 });
  });

  it("a fix that was really tried and did not work is still found out, without any tap", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    // Wrong answers lead to a battery fault, though the charger is dead.
    let state = await b.state();
    for (let i = 0; i < 6 && theCase(state).currentCheck !== null; i += 1) {
      const id = theCase(state).currentCheck?.id ?? "";
      state = await b.do({ type: "answer_check", checkId: id, answer: id === "reseat_connector" ? "does_not_charge" : id.includes("battery") ? "charges" : "not_sure" });
    }
    expect(theCase(state)).toMatchObject({ state: "PARTNER_FIX", actingCause: "C7" });
    await tap(b);
    await b.do({ type: "place_battery", slot: 3 });
    await tap(b);
    state = await b.watch(8 * MINUTE, (each) => theCase(each).state === "TECHNICIAN");
    expect(theCase(state)).toMatchObject({ state: "TECHNICIAN", failedFixes: ["C7"] });
    // Nobody said it was fixed, so the log must not say so either.
    expect(theCase(state).timeline.some((each) => each.type === "partner_says_fixed")).toBe(false);
  });

  it("asking for a technician works from every state, and blames no cause", async () => {
    // A tripped supply, mistaken for a power cut: power will never come back by itself.
    const b = await opened();
    let state = await b.do({ type: "inject_fault", causeId: "C2" });
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      const id = theCase(state).currentCheck?.id;
      state = await b.do({ type: "answer_check", checkId: id, answer: id === "check_neighbour_power" ? "no" : "not_sure" });
    }
    expect(theCase(state).state).toBe("WAITING_POWER");
    const before = theCase(state).ranking.map((each) => each.causeId);
    state = await b.do({ type: "request_technician" });
    expect(theCase(state).state).toBe("TECHNICIAN");
    expect(theCase(state).ranking.map((each) => each.causeId)).toEqual(before);
    expect(theCase(state)).toMatchObject({ round: 1, failedFixes: [] });
    expect(state.jobCards).toHaveLength(1);
    // One honest step in the log, and no verification that never was.
    expect(theCase(state).timeline.slice(-3).map((each) => each.type)).toEqual(["technician_requested", "case_state_changed", "technician_assigned"]);
    expect((await followTheScreens(b)).at(-1)).toBe("CLOSED");
  });
});

describe("after a repair the case closes itself", () => {
  const withTechnician = async (causeId: string, slot?: number): Promise<Browser> => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId, ...(slot === undefined ? {} : { slot }) });
    await b.watch(3 * MINUTE, (each) => each.cases.length > 0);
    await b.do({ type: "request_technician" });
    await b.do({ type: "technician_arrive" });
    return b;
  };

  it("demo step 6: repair the slot, and nothing else has to be tapped", async () => {
    const b = await withTechnician("C4", 3);
    await b.send({ type: "say_fixed" });
    expect(theCase(await b.watch(4 * MINUTE)).state).toBe("TECHNICIAN");
    await b.do({ type: "repair", faultId: "fault-1" });
    const started = await b.watch(MINUTE, (each) => theCase(each).state === "VERIFYING");
    expect(theCase(started)).toMatchObject({ state: "VERIFYING", failedFixes: [] });
    expect(theCase(started).timeline.at(-1)).toMatchObject({ actor: "system", text: "Readings look normal again." });
    const closed = await b.watch(4 * MINUTE, (each) => theCase(each).state === "CLOSED");
    expect(theCase(closed)).toMatchObject({ state: "CLOSED", checklist: { outcome: "passed" } });
    expect(closed.jobCards.map((each) => each.status)).toEqual(["done"]);
  });

  it.each([["C5", 3], ["C2", undefined], ["C10", undefined]] as const)("also for %s", async (causeId, slot) => {
    const b = await withTechnician(causeId, slot);
    await b.do({ type: "repair", faultId: "fault-1" });
    const state = await b.watch(6 * MINUTE, (each) => theCase(each).state === "VERIFYING");
    expect(theCase(state).state).toBe("VERIFYING");
  });

  it("not while a loose connector is only good for a moment", async () => {
    const b = await withTechnician("C6", 3);
    const state = await b.watch(6 * MINUTE, (each) => theCase(each).state !== "TECHNICIAN");
    expect(theCase(state)).toMatchObject({ state: "TECHNICIAN", failedFixes: [] });
  });

  it("not if the readings looked normal when the technician was asked for", async () => {
    const b = await opened();
    await b.do({ type: "report", text: "kuch theek nahi hai" });
    await b.do({ type: "request_technician" });
    expect(theCase(await b.watch(5 * MINUTE)).state).toBe("TECHNICIAN");
  });

  it("not after a hazard: that needs sign-off, however normal it looks", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "report", text: SMOKE, slot: 3 });
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "sign_off" });
    // Not repaired, so the check fails and the next technician comes.
    await b.watch(4 * MINUTE, (each) => theCase(each).state !== "VERIFYING");
    let state = await b.do({ type: "request_technician" });
    expect(theCase(state).state).toBe("TECHNICIAN");
    await b.do({ type: "repair", faultId: "fault-1" });
    state = await b.watch(5 * MINUTE);
    expect(theCase(state).state).toBe("TECHNICIAN");
    await b.do({ type: "technician_arrive" });
    expect(theCase(await b.do({ type: "sign_off" })).state).toBe("VERIFYING");
  });
});

describe("N2: a full session can still raise a hazard and see it through", () => {
  it("records the hazard, the technician and new plans, then sign-off, but nothing else", async () => {
    const b = await opened();
    const id = b.cookie?.split("=")[1] ?? "";
    const { used } = (await b.state()).events;
    const fill = async (to: number, from: number): Promise<void> => {
      const rows = Array.from({ length: to - from }, (_, i) => ({
        seq: from + 1 + i, simTime: 777, serverTime: 0, type: "clock_speed_changed",
        payload: { speed: 1, serverTime: Date.now(), actor: "operations" },
      }));
      expect(await db.append(id, from, rows, Date.now())).toBe(true);
    };
    await fill(MAX_EVENTS_PER_SESSION - 90, used);
    expect(await b.send({ type: "inject_fault", causeId: "C4", slot: 3 })).toMatchObject({ ok: false, error: { code: "session_full" } });
    expect((await b.state()).events.full).toBe(true);

    const reply = await b.send({ type: "report", text: SMOKE, slot: 3 });
    expect(reply).toMatchObject({ ok: false, error: { code: "session_full" } });
    expectHazard(reply.state, "full session");
    expect(reply.state.drivers.every((each) => each.status === "rerouted")).toBe(true);
    // Saying it again adds nothing.
    expect((await b.send({ type: "report", text: SMOKE, slot: 3 })).state.events.used).toBe(reply.state.events.used);

    await b.do({ type: "technician_arrive" });
    await b.do({ type: "sign_off" });
    const closed = await b.watch(4 * MINUTE);
    expect(theCase(closed).state).toBe("CLOSED");
    expect(closed.events.used).toBeLessThan(MAX_EVENTS_PER_SESSION);
  });

  it("even with every event used, a hazard is recorded", async () => {
    const b = await opened();
    const id = b.cookie?.split("=")[1] ?? "";
    const { used } = (await b.state()).events;
    const rows = Array.from({ length: MAX_EVENTS_PER_SESSION - used }, (_, i) => ({
      seq: used + 1 + i, simTime: 777, serverTime: 0, type: "clock_speed_changed",
      payload: { speed: 1, serverTime: Date.now(), actor: "operations" },
    }));
    await db.append(id, used, rows, Date.now());
    expectHazard((await b.send({ type: "report", text: SMOKE })).state, "no space at all");
  });
});

describe("N4: a body is not read past the limit", () => {
  const post = async (b: Browser, chunk: Uint8Array, chunks: number, headers: Record<string, string> = {}) => {
    const { POST } = await import("../../app/api/command/route");
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > chunks) controller.close();
        else controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const init = { method: "POST", body, duplex: "half", headers: { "content-type": "application/json", cookie: b.cookie ?? "", ...headers } };
    const response = await POST(new Request("https://station.test/api/command", init as RequestInit));
    return { response, sent, cancelled };
  };

  it("stops after the first pieces of a 20 MB body", async () => {
    const b = await opened();
    const { response, sent, cancelled } = await post(b, new Uint8Array(4_096).fill(120), 5_000);
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(10);
  });

  it("reads nothing if the length already says it is too long", async () => {
    const b = await opened();
    const { response, sent } = await post(b, new Uint8Array(4_096).fill(120), 5_000, { "content-length": "20000000" });
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(4);
  });

  it("still reads Hindi that is split in the middle of a letter", async () => {
    const b = await opened();
    const bytes = new TextEncoder().encode(JSON.stringify({ type: "report", text: "स्लॉट ५ चार्ज नहीं कर रहा" }));
    const { POST } = await import("../../app/api/command/route");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const init = { method: "POST", body, duplex: "half", headers: { "content-type": "application/json", cookie: b.cookie ?? "" } };
    const reply = await (await POST(new Request("https://station.test/api/command", init as RequestInit))).json();
    expect(theCase(reply.state).affectedSlots).toEqual([5]);
  });
});
