import { readFile } from "node:fs/promises";
import { expect, inject, vi } from "vitest";
import type { AppState, CaseStateView } from "../../lib/engine";
import { setDb } from "../../lib/db";
import { pgliteClient } from "../../lib/db/pglite";
import { createDb, type Db } from "../../lib/db/store";
import type { CommandReply } from "../../lib/session";
import { GET } from "../../app/api/state/route";
import { POST } from "../../app/api/command/route";
import { forgetEverything } from "../../lib/session/service";

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
const URL_BASE = "https://station.test";

/** A fresh in-memory database, and a server clock that moves only when a test says so. */
export async function startServer(): Promise<Db> {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
  vi.stubEnv("LLM_API_KEY", "");
  vi.stubEnv("LLM_PROVIDER", "");
  // Never a real one, whatever this machine has set.
  vi.stubEnv("DATABASE_URL", "");
  const db = createDb(await pgliteClient(undefined, new Blob([await readFile(inject("emptyDatabase"))])), "memory");
  await db.migrate();
  setDb(db);
  return db;
}

export async function stopServer(db: Db): Promise<void> {
  setDb(null);
  forgetEverything();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await db.close();
}

export function later(realMs: number): void {
  vi.setSystemTime(Date.now() + realMs);
}

/** One browser: it keeps its cookie and nothing else. */
export class Browser {
  cookie: string | null = null;
  /**
   * With `restarts`, the server forgets everything it holds in memory before
   * every command, and each state is read twice, before and after such a
   * restart. Both must be the same.
   */
  constructor(private readonly restarts = false) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { ...(this.cookie === null ? {} : { cookie: `other=1; ${this.cookie}` }), ...extra };
  }
  private keepCookie(response: Response): void {
    const set = response.headers.get("set-cookie");
    if (set !== null) this.cookie = set.split(";")[0];
  }

  async getRaw(headers: Record<string, string> = {}): Promise<Response> {
    const response = await GET(new Request(`${URL_BASE}/api/state`, { headers: this.headers(headers) }));
    this.keepCookie(response);
    return response;
  }
  async state(): Promise<AppState> {
    const response = await this.getRaw();
    if (response.status !== 200) throw new Error(`GET ${response.status}: ${await response.text()}`);
    const state = (await response.json()) as AppState;
    if (this.restarts) {
      forgetEverything();
      expect(await (await this.getRaw()).json()).toEqual(state);
    }
    return state;
  }
  /** The first request of a screen that was paused or hidden, or has just been opened. */
  async comeBack(): Promise<AppState> {
    return (await (await this.getRaw({ "x-came-back": "1" })).json()) as AppState;
  }
  async postRaw(body: unknown, headers: Record<string, string> = { "content-type": "application/json" }): Promise<Response> {
    const response = await POST(
      new Request(`${URL_BASE}/api/command`, {
        method: "POST", headers: this.headers(headers), body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    this.keepCookie(response);
    return response;
  }
  async send(body: Record<string, unknown>): Promise<CommandReply> {
    if (this.restarts) forgetEverything();
    const response = await this.postRaw(body);
    const reply = (await response.json()) as CommandReply;
    if (reply.state === undefined) throw new Error(`POST ${response.status}: ${JSON.stringify(reply)}`);
    return reply;
  }
  /** Sends a command that must be accepted. */
  async do(body: Record<string, unknown>): Promise<AppState> {
    const reply = await this.send(body);
    if (!reply.ok) throw new Error(`${String(body.type)} refused: ${reply.error?.message}`);
    return reply.state;
  }
  /** Polls every 5 real seconds, as the screens do, and returns the last state. */
  async watch(realMs: number, until: (state: AppState) => boolean = () => false): Promise<AppState> {
    let state = await this.state();
    for (let waited = 0; waited < realMs && !until(state); waited += 5 * SECOND) {
      later(5 * SECOND);
      state = await this.state();
    }
    return state;
  }
}

export function theCase(state: AppState, id = "case-1"): CaseStateView {
  const found = state.cases.find((each) => each.id === id);
  if (found === undefined) throw new Error(`No ${id} in ${state.cases.map((each) => each.id).join()}`);
  return found;
}

const BATTERY_FAULTS = ["C7", "C8", "C9"];

/** What an honest partner answers, from what the simulator says they would see. */
export function honestAnswer(state: AppState, view: CaseStateView, checkId: string): string {
  const slot = view.affectedSlots[0] ?? 1;
  const seen = state.physical.slots[slot];
  const cause = state.simulator.faults[0]?.causeId ?? null;
  const inBattery = cause !== null && BATTERY_FAULTS.includes(cause);
  const charges = (yes: boolean): string => (yes ? "charges" : "does_not_charge");
  switch (checkId) {
    case "look_slot_light":
      return seen.light === "off" ? "off" : seen.light === "fault" ? "red" : "green";
    case "check_neighbour_power":
      return state.physical.neighboursHavePower ? "yes" : "no";
    case "read_display_code":
      return seen.displayCode === null ? "blank" : seen.displayCode === "none" ? "no_code" : "code_shown";
    case "clear_vents":
      return seen.ventsBlocked ? "were_blocked" : "were_clear";
    case "check_router_light":
      return state.physical.routerLightOn ? "on" : "off";
    case "reseat_connector":
      return charges(cause === null || cause === "C6");
    case "move_battery_to_good_slot":
      return charges(!inBattery);
    default:
      return charges(cause === null || inBattery);
  }
}

/** Does what the screens ask until the case is closed. Returns every state it went through. */
export async function followTheScreens(browser: Browser, id = "case-1", minutes = 40): Promise<string[]> {
  const path: string[] = [];
  const end = Date.now() + minutes * MINUTE;
  while (Date.now() < end) {
    const state = await browser.state();
    const view = theCase(state, id);
    if (path.at(-1) !== view.state) path.push(view.state);
    if (view.state === "CLOSED") return path;
    const [fault] = state.simulator.faults;
    const slot = view.affectedSlots[0] ?? 1;
    if (view.state === "DIAGNOSING" && view.currentCheck !== null) {
      await browser.do({ type: "answer_check", checkId: view.currentCheck.id, answer: honestAnswer(state, view, view.currentCheck.id) });
    } else if (view.state === "PARTNER_FIX") {
      if (view.actingCause === "C7" || view.actingCause === "C8") {
        await browser.do({ type: "place_battery", slot });
        await browser.do({ type: "say_fixed" });
      } else if (view.partnerFix !== null) {
        await browser.do({ type: "answer_check", checkId: view.partnerFix.id, answer: honestAnswer(state, view, view.partnerFix.id) });
      }
    } else if (view.state === "TECHNICIAN" || view.state === "HAZARD") {
      const job = state.jobCards.find((each) => each.caseId === id && (each.status === "en_route" || each.status === "on_site"));
      if (job?.status === "en_route") await browser.do({ type: "technician_arrive" });
      later(20 * SECOND);
      if (fault !== undefined) await browser.do({ type: "repair", faultId: fault.faultId });
      // Refused while a slot is still hot. The same technician tries again later.
      await browser.send({ type: "sign_off" });
    } else if (view.state === "WAITING_POWER" && fault !== undefined) {
      later(2 * MINUTE);
      await browser.do({ type: "repair", faultId: fault.faultId });
    } else if (view.state === "VERIFYING") {
      for (const action of view.checklist?.actions ?? []) {
        if (action.slot !== null && action.action !== "make_safe") await browser.send({ type: "place_battery", slot: action.slot });
      }
    }
    later(15 * SECOND);
  }
  throw new Error(`Not closed in ${minutes} minutes: ${path.join(" > ")}; ${JSON.stringify(theCase(await browser.state(), id).checklist)}`);
}

/**
 * What each open case waits for, or null for a case that nobody will ever move:
 * nothing the partner may do, no technician on the way or here, and no power to
 * wait for. Ask only after things had time to settle.
 */
export function waitingFor(state: AppState): { id: string; for: string | null }[] {
  const job = (id: string): boolean =>
    state.jobCards.some((each) => each.caseId === id && (each.status === "en_route" || each.status === "on_site"));
  return state.cases.filter((view) => view.state !== "CLOSED").map((view) => {
    const partnerActions = (view.checklist?.actions ?? []).filter(({ action }) => !["wait", "make_safe", "sign_off_hazard"].includes(action));
    const hazard = state.cases.find((each) => each.hazard.status === "active");
    let reason: string | null = null;
    if (job(view.id)) reason = "technician";
    else if (view.noTechnicianFree) reason = "a free technician: operations can see it";
    else if (view.currentCheck !== null) reason = "check";
    else if (view.partnerFix !== null) reason = "partner fix";
    else if (partnerActions.length > 0) reason = "battery";
    else if (view.state === "WAITING_POWER" && state.readings.supplyPresent === false) reason = "power";
    else if (view.power?.question) reason = "power question";
    else if (hazard !== undefined && hazard.id !== view.id && job(hazard.id)) reason = "technician for the hazard";
    return { id: `${view.id} ${view.state}`, for: reason };
  });
}

/**
 * A power cut that the partner has confirmed, at this clock speed. With `silent`
 * the router is down too, so that no readings come.
 */
export async function powerCut(speed: number, silent = true): Promise<Browser> {
  const b = new Browser();
  await b.state();
  later(777);
  let state = await b.do({ type: "inject_fault", causeId: "C1" });
  for (let i = 0; i < 4 && theCase(state).currentCheck !== null; i += 1) {
    const id = theCase(state).currentCheck?.id;
    state = await b.do({ type: "answer_check", checkId: id, answer: id === "check_neighbour_power" ? "no" : "not_sure" });
  }
  expect(theCase(state).state).toBe("WAITING_POWER");
  await b.do({ type: "set_speed", speed });
  if (silent) await b.do({ type: "inject_fault", causeId: "C10" });
  return b;
}

/** Time passes while the partner looks outside and answers every question about the power truthfully. */
export async function answerAboutPower(b: Browser, simMinutes: number): Promise<{ state: AppState; asked: string[] }> {
  let state = await b.state();
  const asked: string[] = [];
  for (let passed = 0; passed < simMinutes; passed += 0.5) {
    later((MINUTE / 2) / state.clock.speed);
    state = await b.state();
    for (const view of state.cases) {
      const question = view.power?.question;
      if (!question) continue;
      asked.push(question.about);
      const answer = state.physical.neighboursHavePower ? "yes" : "no";
      state = await b.do({ type: "answer_power_question", caseId: view.id, questionId: question.questionId, answer });
    }
  }
  return { state, asked };
}

/** Nobody does anything for this many simulated minutes. The screens keep polling. */
export async function leaveAlone(browser: Browser, simMinutes = 60): Promise<AppState> {
  let state = await browser.state();
  for (let waited = 0; waited < simMinutes; waited += 4) {
    later((4 * MINUTE) / state.clock.speed);
    state = await browser.state();
  }
  return state;
}
