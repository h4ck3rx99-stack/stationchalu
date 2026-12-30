import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import type { CommandReply } from "../../lib/session";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

type Handler = (request: Request) => Promise<Response>;
let db: Db;
/** Several servers with memories of their own, sharing one database. */
let servers: { get: Handler; post: Handler }[];

beforeAll(async () => {
  db = await startServer();
  servers = [];
  for (let i = 0; i < 4; i += 1) {
    vi.resetModules();
    const http = await import("../../lib/session/http");
    servers.push({ get: http.handleState, post: http.handleCommand });
  }
});
afterAll(() => stopServer(db));

const get = async (b: Browser, server: number): Promise<AppState> =>
  (await servers[server].get(new Request("https://station.test/api/state", { headers: { cookie: b.cookie ?? "" } }))).json();
const post = async (b: Browser, server: number, body: unknown): Promise<{ status: number; reply: CommandReply }> => {
  const response = await servers[server].post(
    new Request("https://station.test/api/command", {
      method: "POST", headers: { cookie: b.cookie ?? "", "content-type": "application/json" }, body: JSON.stringify(body),
    }),
  );
  return { status: response.status, reply: await response.json() };
};
const types = async (b: Browser): Promise<string[]> =>
  ((await db.loadSession(b.cookie?.split("=")[1] ?? "", 0))?.events ?? []).map((event) => event.type);
const count = (all: string[], type: string): number => all.filter((each) => each === type).length;

const opened = async (): Promise<Browser> => {
  const b = new Browser();
  await b.state();
  return b;
};

describe("requests to four servers at the same moment", () => {
  it("really are separate servers that conflict", async () => {
    const b = await opened();
    const append = vi.spyOn(db, "append");
    await Promise.all(servers.map((_, i) => post(b, i, { type: "inject_fault", causeId: "C4", slot: 1 + i })));
    expect((await Promise.all(append.mock.results.map((each) => each.value))).filter((saved) => !saved).length).toBeGreaterThan(0);
    append.mockRestore();
    expect((await b.state()).simulator.faults.map((each) => each.faultId).sort()).toEqual(["fault-1", "fault-2", "fault-3", "fault-4"]);
  });

  it("only one of the same command goes through", async () => {
    const b = await opened();
    const replies = await Promise.all(servers.map((_, i) => post(b, i, { type: "inject_fault", causeId: "C4", slot: 3 })));
    expect(replies.map((each) => each.status).sort()).toEqual([200, 409, 409, 409]);
    const all = await types(b);
    expect([count(all, "fault_injected"), count(all, "case_reported"), count(all, "check_requested")]).toEqual([1, 1, 1]);
  });

  it("a gate that is due closes the case once", async () => {
    const b = await opened();
    await b.do({ type: "report", text: "not charging", slot: 3 });
    await b.do({ type: "say_fixed" });
    later(3 * MINUTE + 5 * SECOND);
    const states = await Promise.all(servers.map((_, i) => get(b, i)));
    for (const state of states) expect(theCase(state).state).toBe("CLOSED");
    const all = await types(b);
    expect([count(all, "case_closed"), count(all, "gate_result")]).toEqual([1, 1]);
  });

  it("a hazard timeout, a technician, new plans and expired reservations are applied once", async () => {
    const b = await opened();
    await b.do({ type: "report", text: "batti jal rahi hai", slot: 3 });
    later(31 * SECOND);
    await Promise.all(servers.flatMap((_, i) => [get(b, i), get(b, i)]));
    let all = await types(b);
    expect(["hazard_status_changed", "technician_assigned", "reservation_created"].map((type) => count(all, type))).toEqual([1, 1, 2]);
    later(60 * MINUTE);
    await Promise.all(servers.map((_, i) => get(b, i)));
    all = await types(b);
    expect(count(all, "reservation_expired")).toBe(2);
  });

  it("a hazard and a due closing at the same moment never both win", async () => {
    for (let round = 0; round < 5; round += 1) {
      const b = await opened();
      await b.do({ type: "report", text: "not charging", slot: 3 });
      await b.do({ type: "say_fixed" });
      later(3 * MINUTE + 5 * SECOND);
      await Promise.all([get(b, 0), post(b, 1, { type: "report", text: "smoke from slot 3", slot: 3 }), get(b, 2)]);
      const state = await b.state();
      const newest = state.cases[0];
      expect(newest).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
      const all = await types(b);
      // Either it closed first and the report reopened it, or the hazard stopped the closing.
      expect(count(all, "case_closed")).toBeLessThanOrEqual(1);
    }
  });
});
