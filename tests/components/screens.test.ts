import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAUSE_IDS, GATE_CONDITION_IDS, type CheckId } from "../../core/types";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { clockText, currentCase, focusSlot, handsTask, phoneScreen, stillShows, type PhoneScreen } from "../../lib/client/view";
import { STATION_WIDE } from "../../lib/i18n/names";
import { Browser, MINUTE, SECOND, later, startServer, stopServer } from "../api/helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const caseOf = (state: AppState) => {
  const view = currentCase(state);
  if (view === null) throw new Error("no case");
  return view;
};

/** What an honest partner answers after looking at what the station screen shows. */
function look(state: AppState, checkId: CheckId, watched: number | null): string {
  const slot = focusSlot(state, caseOf(state));
  const { slots, neighboursHavePower, routerLightOn } = state.physical;
  const at = slot === null ? null : slots[slot];
  const charging = Object.values(slots).find((each) => each.slot === watched)?.light === "charging";
  switch (checkId) {
    case "put_good_battery_in_bad_slot":
      return charging ? "charges" : "does_not_charge";
    case "move_battery_to_good_slot":
      return watched === null ? "not_sure" : charging ? "charges" : "does_not_charge";
    case "reseat_connector":
      return handsTask(state, caseOf(state))?.sees?.includes("starts to charge") ? "charges" : "does_not_charge";
    case "clear_vents":
      return at?.ventsBlocked ? "were_blocked" : "were_clear";
    case "look_slot_light":
      return at?.light === "fault" ? "red" : at?.light === "off" || at?.light === "idle" ? "off" : "green";
    case "read_display_code":
      return at?.displayCode == null ? "blank" : at.displayCode === "none" ? "no_code" : "code_shown";
    case "check_neighbour_power":
      return neighboursHavePower ? "yes" : "no";
    case "check_router_light":
      return routerLightOn ? "on" : "off";
  }
}

describe("every cause can be finished with nothing but what the screens offer", () => {
  it.each(CAUSE_IDS)("%s", async (causeId) => {
    const b = new Browser();
    await b.state();
    later(MINUTE + 1_234);
    await b.do({ type: "inject_fault", causeId, slot: STATION_WIDE.includes(causeId) ? null : 3 });
    const seen = new Set<PhoneScreen>();
    let state = await b.watch(4 * MINUTE, (each) => each.cases.length > 0);

    for (let step = 0; step < 90 && caseOf(state).state !== "CLOSED"; step += 1) {
      const view = caseOf(state);
      const screen = phoneScreen(view);
      seen.add(screen);
      const task = handsTask(state, view);
      const check = view.currentCheck ?? view.partnerFix;
      if (task?.command != null) {
        await b.send(task.command);
        later(45 * SECOND);
        state = await b.state();
      }
      if ((screen === "check" || screen === "fix") && check !== null && caseOf(state).state === view.state) {
        const command = task?.command;
        const watched = typeof command?.slot === "number" ? command.slot : null;
        state = (await b.send({ type: "answer_check", checkId: check.id, answer: look(state, check.id, watched) })).state;
      } else if (screen === "technician" || screen === "hazard" || screen === "waiting_power") {
        const job = state.jobCards.find((card) => card.id === view.jobCardId);
        if (job?.status === "en_route") await b.send({ type: "technician_arrive", caseId: view.id });
        for (const fault of state.simulator.faults) await b.send({ type: "repair", faultId: fault.faultId });
        later(MINUTE);
        state = await b.state();
        if (caseOf(state).state === "TECHNICIAN" || caseOf(state).state === "HAZARD") {
          state = (await b.send({ type: "sign_off", caseId: view.id })).state;
        }
      }
      later(20 * SECOND);
      state = await b.state();
    }
    expect(caseOf(state).state, [...seen].join()).toBe("CLOSED");
    expect(phoneScreen(caseOf(state))).toBe("closed");
  });
});

it("moves the suspect battery to a slot that charges, and says so when it is already out", async () => {
  const b = new Browser();
  await b.state();
  later(MINUTE);
  const state = await b.do({ type: "inject_fault", causeId: "C7", slot: 3 });
  const asks = (from: AppState): AppState => {
    const view = caseOf(from);
    const check = view.currentCheck;
    if (check === null) throw new Error("no check");
    return { ...from, cases: [{ ...view, currentCheck: { ...check, id: "move_battery_to_good_slot" } }] };
  };
  const move = asks(state);
  expect(handsTask(move, caseOf(move))?.command).toEqual({ type: "place_battery", slot: 1, fromSlot: 3 });
  const swapped = asks(await b.do({ type: "place_battery", slot: 3 }));
  expect(handsTask(swapped, caseOf(swapped))).toMatchObject({ command: null, sees: expect.stringContaining("Not sure") });
});

it("a danger comes before every other case, and stops the hands at the station", async () => {
  const b = new Browser();
  await b.state();
  await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  const asked = await b.do({ type: "report", text: "batti jal rahi hai" });
  expect(phoneScreen(currentCase(asked))).toBe("hazard_question");
  expect(handsTask(asked, caseOf(asked))).toBeNull();
  const danger = await b.do({ type: "answer_hazard_question", answer: "sparks" });
  expect(phoneScreen(currentCase(danger))).toBe("hazard");
});

it("writes times as people read them", () => {
  expect(clockText(0)).toBe("0:00:00");
  expect(clockText(3_725_900)).toBe("1:02:05");
  expect(clockText(180_000, true)).toBe("3:00");
  expect(clockText(-5, true)).toBe("0:00");
});

it("a refusal is current only while the newest reading still shows its fault", async () => {
  const b = new Browser();
  await b.state();
  await b.do({ type: "inject_fault", causeId: "C4", slot: 3 });
  later(10 * SECOND);
  const { reason, state: broken } = await b.send({ type: "say_fixed" });
  if (reason === null) throw new Error("no reason");
  expect(stillShows(reason, broken.readings)).toBe(true);
  await b.do({ type: "repair", faultId: broken.simulator.faults[0].faultId });
  later(10 * SECOND);
  expect(stillShows(reason, (await b.state()).readings)).toBe(false);
  // A silent station shows nothing, so an old refusal must not pass for news.
  await b.do({ type: "inject_fault", causeId: "C10", slot: null });
  later(10 * SECOND);
  const silent = await b.state();
  expect(silent.readings.slots[3].current).toBeNull();
  for (const conditionId of GATE_CONDITION_IDS) expect(stillShows({ ...reason, conditionId }, silent.readings)).toBe(false);
});
