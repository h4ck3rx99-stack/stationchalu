import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAUSE_IDS } from "../../core/types";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { Browser, MINUTE, SECOND, followTheScreens, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const opened = async (): Promise<Browser> => {
  const b = new Browser();
  await b.state();
  // Commands come between two regular readings, as in real use.
  later(777);
  return b;
};

describe("every cause, from fault to closed, doing only what the screens say", () => {
  it.each(CAUSE_IDS)("%s", async (causeId) => {
    const wide = ["C1", "C2", "C3", "C10"].includes(causeId);
    const b = await opened();
    await b.do({ type: "inject_fault", causeId, ...(wide ? {} : { slot: 3 }) });
    // Heat and silence take a while to show.
    const state = await b.watch(3 * MINUTE, (each) => each.cases.length > 0);
    expect(state.cases).toHaveLength(1);
    const path = await followTheScreens(b);
    expect(path.at(-1)).toBe("CLOSED");
    expect(path.includes("WAITING_POWER")).toBe(causeId === "C1");
    expect(path.includes("HAZARD")).toBe(causeId === "C9");
    if (causeId === "C1") expect((await b.state()).jobCards).toEqual([]);
  });
});

it.each(["C1", "C4", "C6", "C9"])("%s also closes at speed 60, where one poll skips many readings", async (causeId) => {
  const b = await opened();
  await b.do({ type: "set_speed", speed: 60 });
  await b.do({ type: "inject_fault", causeId, ...(causeId === "C1" ? {} : { slot: 3 }) });
  await b.watch(MINUTE, (each) => each.cases.length > 0);
  expect((await followTheScreens(b)).at(-1)).toBe("CLOSED");
});

describe("hazards", () => {
  const askWith = async (text: string): Promise<[Browser, AppState]> => {
    const b = await opened();
    return [b, await b.do({ type: "report", text, slot: 3 })];
  };

  it("a clear report skips everything, blocks the station, sends a technician and reroutes", async () => {
    const [b, state] = await askWith("slot 3 se dhuan nikal raha hai");
    expect(theCase(state)).toMatchObject({ state: "HAZARD", hazard: { status: "active" }, currentCheck: null, paused: true });
    expect(state.station.status).toBe("blocked");
    expect(state.jobCards).toMatchObject([{ status: "en_route", hazardActive: true }]);
    expect(state.drivers.every((each) => each.status === "rerouted")).toBe(true);
    expect(state.hazardTexts.emergencyNumber).toBe("112");

    // Only the technician, and only once here, can end it. Then the gate still decides.
    for (const type of ["say_fixed", "sign_off"]) expect(await b.send({ type })).toMatchObject({ ok: false });
    expect(await b.send({ type: "place_battery", slot: 3 })).toMatchObject({ ok: false, error: { code: "hazard_open" } });
    await b.do({ type: "technician_arrive" });
    const signed = await b.do({ type: "sign_off", note: "Checked and safe" });
    expect(theCase(signed)).toMatchObject({ state: "VERIFYING", hazard: { status: "signed_off" } });
    expect(theCase(await b.watch(4 * MINUTE)).state).toBe("CLOSED");
  });

  it("an unclear report asks the stored question; No continues", async () => {
    const [b, state] = await askWith("batti jal rahi hai par charge nahi ho raha");
    expect(theCase(state)).toMatchObject({ hazard: { status: "asking" }, currentCheck: null, paused: true });
    expect(theCase(state).hazard.deadlineServerTime).toBe(Date.now() + 30 * SECOND);
    expect(state.hazardTexts.items).toHaveLength(7);
    later(2 * SECOND);
    const next = await b.do({ type: "answer_hazard_question", answer: "no" });
    expect(theCase(next)).toMatchObject({ state: "DIAGNOSING", hazard: { status: "none" }, paused: false });
  });

  it.each(["yes", "not_sure", "burning_smell", "swollen_or_hot"])("the answer %s is a hazard", async (answer) => {
    const [b] = await askWith("no burning smell but not charging");
    const state = await b.do({ type: "answer_hazard_question", answer });
    expect(theCase(state)).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
    if (answer === "burning_smell") expect(theCase(state).timeline.some((each) => each.text === "Hazard: burning_smell.")).toBe(true);
  });

  it("gives 30 real seconds at speed 60, locks the speed, and then counts as a hazard", async () => {
    const b = await opened();
    await b.do({ type: "set_speed", speed: 60 });
    later(SECOND);
    const asked = await b.do({ type: "report", text: "batti jal rahi hai", slot: 3 });
    expect(asked.clock.speedLocked).toBe(true);
    expect(await b.send({ type: "set_speed", speed: 1 })).toMatchObject({ ok: false, error: { code: "hazard_open" } });
    later(29 * SECOND);
    expect(theCase(await b.state()).hazard.status).toBe("asking");
    later(1_001);
    const late = await b.send({ type: "answer_hazard_question", answer: "no" });
    expect(late.ok).toBe(false);
    expect(theCase(late.state)).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
  });

  it("hazard words in the text of an answer count too", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const check = theCase(await b.state()).currentCheck;
    const state = await b.do({ type: "answer_check", checkId: check?.id, answer: "not_sure", detail: "there is smoke coming out" });
    expect(theCase(state).state).toBe("HAZARD");
  });

  it("a hot battery is a hazard with no report, and cannot be signed off while it stays hot", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C9", slot: 5 });
    const hot = await b.watch(3 * MINUTE, (each) => each.cases.some((one) => one.state === "HAZARD"));
    expect(theCase(hot)).toMatchObject({ state: "HAZARD", affectedSlots: [5] });
    expect(await b.send({ type: "place_battery", slot: 5 })).toMatchObject({ ok: false, error: { code: "too_hot" } });
    await b.do({ type: "technician_arrive" });
    // Nothing was repaired: it is not cooling, so it stays a hazard, with the same technician.
    const { ok, state: again } = await b.send({ type: "sign_off" });
    expect(ok).toBe(false);
    expect(theCase(again)).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
    expect(again.station.status).toBe("blocked");
    expect(again.jobCards.map((each) => each.status)).toEqual(["on_site"]);
  });

  it("stops the checks of every other case at the station, and tells them why they cannot close", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "sign_off" });
    await b.do({ type: "inject_fault", causeId: "C6", slot: 5 });
    const state = await b.do({ type: "report", text: "smoke from slot 5" });
    expect(theCase(state, "case-2").state).toBe("HAZARD");
    const first = theCase(state);
    expect(first).toMatchObject({ state: "VERIFYING", paused: true, checklist: { outcome: "refused", conditions: null } });
    expect(first.checklist?.refusal).toContain("case-2");
    // The hazard line stands alone, in both languages.
    expect(first.checklist?.actions.map((each) => each.action)).toEqual(["sign_off_hazard"]);
    expect(first.checklist?.actions[0].text.hi).toContain("हाथ न लगाएं");
    expect(await b.send({ type: "say_fixed", caseId: "case-1" })).toMatchObject({ ok: false, reason: { code: "hazard_open" } });
  });
});

describe("who may be asked to handle a battery", () => {
  /** A C1 case in verification: slot 8 holds a full battery, which must be replaced. */
  const needsBattery = async (): Promise<[Browser, AppState]> => {
    const b = await opened();
    await b.do({ type: "report", text: "station theek nahi hai" });
    await b.do({ type: "say_fixed" });
    return [b, await b.watch(10 * SECOND)];
  };
  const actions = (state: AppState) => theCase(state).checklist?.actions.map((each) => [each.slot, each.action]);

  it("the partner is asked when it is safe, and no other text asks for it", async () => {
    const [b, state] = await needsBattery();
    expect(actions(state)).toEqual([[8, "replace_full_battery"]]);
    expect(theCase(state).checklist?.technicianActions).toEqual([]);
    expect(theCase(state).checklist?.actions[0].text).toEqual({
      hi: "स्लॉट 8 की बैटरी पूरी चार्ज है, इसे बदलना है। कृपया ऐसी चालू बैटरी लगाइए जो पूरी चार्ज न हो।",
      en: "The battery in slot 8 is full, so it must be swapped. Please use a working battery that is not full.",
    });
    const { actions: _actions, ...rest } = theCase(state).checklist ?? { actions: [] };
    expect(_actions).toHaveLength(1);
    expect(JSON.stringify(rest)).toContain("the battery is full");
    expect(JSON.stringify([rest, theCase(state).timeline])).not.toMatch(/Put in|Take (the|battery)/);
    expect((await b.send({ type: "say_fixed" })).error?.message).not.toMatch(/Put in|Take (the|battery)/);
  });

  it("only told to wait while a hazard question is open, or a hazard", async () => {
    const [b] = await needsBattery();
    const asked = await b.do({ type: "report", text: "batti jal rahi hai" });
    expect(actions(asked)).toEqual([[null, "sign_off_hazard"]]);
    expect(await b.send({ type: "place_battery", slot: 8 })).toMatchObject({ ok: false, error: { code: "hazard_open" } });
    later(2 * SECOND);
    expect(actions(await b.do({ type: "answer_hazard_question", answer: "no" }))).toEqual([[8, "replace_full_battery"]]);
  });

  it("only told to wait while the slot is warm, and asked again once it is normal", async () => {
    const [b] = await needsBattery();
    await b.do({ type: "inject_fault", causeId: "C5", slot: 8 });
    const warm = await b.watch(3 * MINUTE, (each) => (each.readings.slots[8].chargerTemp ?? 0) > 58);
    expect(warm.readings.slots[8].chargerTemp).toBeLessThan(85);
    expect(actions(warm)).toEqual([[8, "wait"]]);
    expect(theCase(warm).checklist?.actions[0].text.hi).toContain("स्लॉट 8 को हाथ न लगाएं");
    const refused = await b.send({ type: "place_battery", slot: 8 });
    expect(refused).toMatchObject({ ok: false, error: { code: "too_hot" }, reason: { code: "too_hot", slot: 8, unit: "°C" } });
    expect(refused.reason?.measured).toBeGreaterThan(55);
    await b.do({ type: "repair", faultId: "fault-1" });
    expect(actions(await b.watch(5 * MINUTE, (each) => (each.readings.slots[8].chargerTemp ?? 99) < 54))).toEqual([[8, "replace_full_battery"]]);
  });

  it("may not touch a slot whose temperature is not known", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C10" });
    later(5 * SECOND);
    expect(await b.send({ type: "place_battery", slot: 8 })).toMatchObject({ ok: false, error: { code: "temperature_unknown" } });
  });

  it("the technician at the station sees everything there is to do", async () => {
    const [b] = await needsBattery();
    await b.do({ type: "report", text: "smoke from slot 3" });
    const away = await b.state();
    expect(theCase(away)).toMatchObject({ state: "HAZARD", checklist: null });
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "sign_off" });
    // Signed off means that this visit is over, so the partner is asked again.
    const after = await b.watch(10 * SECOND);
    expect(actions(after)).toEqual([[8, "replace_full_battery"]]);
    expect(theCase(after).checklist?.technicianActions).toEqual([]);

    const c = await opened();
    await c.do({ type: "report", text: "station theek nahi hai" });
    await c.do({ type: "request_technician" });
    await c.do({ type: "technician_arrive" });
    await c.do({ type: "say_fixed" });
    const here = await c.watch(10 * SECOND);
    expect(theCase(here).checklist?.technicianActions).toMatchObject([{ slot: 8, action: "replace_full_battery" }]);
  });
});

describe("rules of a case", () => {
  it("waits for power after a power cut, then checks every slot", async () => {
    const b = await opened();
    let state = await b.do({ type: "inject_fault", causeId: "C1" });
    for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
      const id = theCase(state).currentCheck?.id;
      state = await b.do({ type: "answer_check", checkId: id, answer: id === "check_neighbour_power" ? "no" : "not_sure" });
    }
    expect(theCase(state)).toMatchObject({ state: "WAITING_POWER", slotsToVerify: [1, 2, 3, 4, 5, 6, 7, 8] });
    expect(state.jobCards).toEqual([]);
    expect(theCase(await b.watch(MINUTE)).state).toBe("WAITING_POWER");
    state = await b.do({ type: "repair", faultId: "fault-1" });
    expect(theCase(state).state).toBe("VERIFYING");
    // Slot 8 holds a full battery, which proves nothing.
    state = await b.watch(4 * MINUTE);
    expect(theCase(state).checklist).toMatchObject({ outcome: "needs_action", actions: [{ slot: 8, action: "replace_full_battery" }] });
    await b.do({ type: "place_battery", slot: 8 });
    expect(theCase(await b.watch(4 * MINUTE)).state).toBe("CLOSED");
  });

  it("asks at most 6 checks, then sends a technician", async () => {
    const b = await opened();
    // Nothing is wrong, so "not sure" to everything never gets anywhere.
    let state = await b.do({ type: "report", text: "kuch theek nahi hai" });
    let asked = 0;
    while (theCase(state).currentCheck !== null) {
      asked += 1;
      expect(asked).toBeLessThanOrEqual(6);
      state = await b.do({ type: "answer_check", checkId: theCase(state).currentCheck?.id, answer: "not_sure" });
    }
    expect(theCase(state).checksThisRound).toBeLessThanOrEqual(4);
    expect(["TECHNICIAN", "PARTNER_FIX"]).toContain(theCase(state).state);
    expect(state.jobCards).toHaveLength(theCase(state).state === "TECHNICIAN" ? 1 : 0);
  });

  it("reopens the same case if the slot fails again within 24 hours, and not after", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await followTheScreens(b);
    later(60 * MINUTE);
    // Slot 3 has been charging for an hour, so its battery is not full yet.
    let state = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    expect(state.cases).toHaveLength(1);
    expect(theCase(state)).toMatchObject({ state: "DIAGNOSING", round: 2 });
    expect(theCase(state).timeline.some((each) => each.text === "The same slot failed again.")).toBe(true);
    // Answers from the first time are not used again: the ranking starts from the readings.
    expect(theCase(state).ranking[0].probability).toBeLessThan(0.75);
    await followTheScreens(b);
    later(24 * 60 * MINUTE + SECOND);
    state = await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    expect(state.cases.map((each) => each.id)).toEqual(["case-2", "case-1"]);
  });

  it("sends a new technician after reopening, not the one whose visit was cancelled", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    await b.do({ type: "request_technician" });
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "say_fixed" });
    const closed = await b.watch(4 * MINUTE, (each) => theCase(each).state === "CLOSED");
    expect(closed.jobCards.map((each) => each.status)).toEqual(["cancelled"]);

    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const again = await b.do({ type: "request_technician" });
    expect(again.jobCards.map((each) => each.status)).toEqual(["cancelled", "en_route"]);
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "repair", faultId: "fault-2" });
    expect(theCase(await b.do({ type: "sign_off" })).state).toBe("VERIFYING");
    expect(theCase(await b.watch(4 * MINUTE)).state).toBe("CLOSED");
  });

  it("a report with no slot is about what the sensors show, or else about the whole station", async () => {
    const b = await opened();
    const state = await b.do({ type: "report", text: "charging nahi ho rahi" });
    expect(theCase(state).slotsToVerify).toHaveLength(8);
    const c = await opened();
    expect(theCase(await c.do({ type: "report", text: "स्लॉट ५ चार्ज नहीं कर रहा" })).affectedSlots).toEqual([5]);
  });

  it("plans a driver once more when the reservation runs out, and then asks operations to call", async () => {
    const b = await opened();
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    const first = await b.do({ type: "request_technician" });
    expect(first.drivers.map((each) => each.status)).toEqual(["rerouted", "rerouted"]);
    later(60 * MINUTE);
    const second = await b.state();
    expect(second.drivers.map((each) => each.status)).toEqual(["rerouted", "rerouted"]);
    expect(second.drivers[0].reservation?.id).not.toBe(first.drivers[0].reservation?.id);
    later(60 * MINUTE);
    const third = await b.state();
    expect(third.drivers.map((each) => each.status)).toEqual(["unserved", "unserved"]);
    expect(third.drivers[0].plan).toMatchObject({ status: "unserved", escalatedToOperations: true });
    later(60 * MINUTE);
    expect((await b.state()).events.used).toBe(third.events.used);
    // Once the station works again they can come here, and a later fault starts from the beginning.
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "say_fixed" });
    const closed = await b.watch(4 * MINUTE, (each) => theCase(each).state === "CLOSED");
    expect(closed.drivers.map((each) => each.status)).toEqual(["on_the_way", "on_the_way"]);
    await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    expect((await b.do({ type: "request_technician" })).drivers.map((each) => each.status)).toEqual(["rerouted", "rerouted"]);
  });

  it("a bad fault is refused before it can break the log", async () => {
    const b = await opened();
    for (const causeId of ["C0", "C4", "C5", "C6", "C7", "C8", "C9"]) {
      expect(await b.send({ type: "inject_fault", causeId })).toMatchObject({ ok: false, error: { code: "slot_needed" } });
    }
    await b.do({ type: "place_battery", slot: 1, fromSlot: 2 });
    expect(await b.send({ type: "inject_fault", causeId: "C7", slot: 2 })).toMatchObject({ ok: false, error: { code: "no_battery" } });
    await b.do({ type: "inject_fault", causeId: "C4", slot: 2 });
    expect(await b.send({ type: "inject_fault", causeId: "C4", slot: 2 })).toMatchObject({ ok: false, error: { code: "already_broken" } });
    expect(await b.send({ type: "repair", faultId: "nope" })).toMatchObject({ ok: false });
    const state = await b.do({ type: "inject_fault", causeId: "C4", slot: 6 });
    expect(new Set(state.simulator.faults.map((each) => each.faultId)).size).toBe(2);
  });
});
