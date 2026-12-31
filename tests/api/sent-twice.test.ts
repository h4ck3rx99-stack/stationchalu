import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DatabaseDown, setDb, type Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import type { CommandReply } from "../../lib/session";
import { forgetEverything } from "../../lib/session/service";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

/** The same command sent again with the same id: the phone never heard whether the first one arrived. */
let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));
afterEach(() => {
  setDb(db);
  later(2 * MINUTE);
});

const ID = "11111111-2222-4333-8444-555555555555";
const opened = async (): Promise<Browser> => {
  const b = new Browser();
  await b.state();
  later(SECOND);
  return b;
};
const send = async (b: Browser, body: unknown, id: string | null = ID): Promise<{ status: number; reply: CommandReply }> => {
  const response = await b.postRaw(body, { "content-type": "application/json", ...(id === null ? {} : { "x-command-id": id }) });
  return { status: response.status, reply: (await response.json()) as CommandReply };
};
const count = (state: AppState, type: string): number => state.cases.flatMap((view) => view.timeline).filter((each) => each.type === type).length;
const reach = async (causeId: string, slot: number | null, until: (state: AppState) => boolean): Promise<{ b: Browser; state: AppState }> => {
  const b = await opened();
  await b.do({ type: "inject_fault", causeId, slot });
  return { b, state: await b.watch(4 * MINUTE, until) };
};

/** Each way the answer to the first one can be lost, or come late. */
const between: Record<string, () => void> = {
  "at once": () => undefined,
  "after 12 seconds": () => later(12 * SECOND),
  "to a server that has just started": () => forgetEverything(),
};

describe.each(Object.keys(between))("sent again %s", (how) => {
  it("a report is one report", async () => {
    const b = await opened();
    const body = { type: "report", text: "चार्ज नहीं हो रही", slot: 3 };
    await send(b, body);
    between[how]();
    const { reply } = await send(b, body);
    expect(reply).toMatchObject({ ok: true, repeated: true });
    expect(count(reply.state, "case_reported")).toBe(1);
    // Another one, with an id of its own, counts.
    expect(count((await send(b, body, "99999999-2222-4333-8444-555555555555")).reply.state, "case_reported")).toBe(2);
  });

  it("an answer is one answer, and its question is not called changed", async () => {
    const { b, state } = await reach("C4", 3, (each) => each.cases[0]?.currentCheck != null);
    const view = theCase(state);
    const body = { type: "answer_check", caseId: view.id, questionId: view.questionId, checkId: view.currentCheck?.id, answer: "not_sure" };
    const first = await send(b, body);
    expect(first.reply.ok).toBe(true);
    between[how]();
    const { reply } = await send(b, body);
    expect(reply).toMatchObject({ ok: true, repeated: true, error: null });
    expect(theCase(reply.state).checksDone).toHaveLength(1);
  });

  it("a Fixed is one Fixed", async () => {
    const { b } = await reach("C8", 3, (each) => each.cases[0]?.state === "PARTNER_FIX");
    await b.do({ type: "place_battery", slot: 3 });
    later(5 * SECOND);
    const body = { type: "say_fixed", caseId: "case-1" };
    expect((await send(b, body)).reply.ok).toBe(true);
    between[how]();
    const { reply } = await send(b, body);
    expect(reply).toMatchObject({ ok: true, repeated: true });
    expect(count(reply.state, "partner_says_fixed")).toBe(1);
  });

  it("a danger is one danger with one technician, also after it was signed off", async () => {
    const b = await opened();
    const body = { type: "report", text: "स्लॉट 3 से धुआँ निकल रहा है" };
    await send(b, body);
    between[how]();
    const again = (await send(b, body)).reply;
    expect(again.repeated).toBe(true);
    expect(again.state.cases).toHaveLength(1);
    expect(theCase(again.state).state).toBe("HAZARD");
    expect(again.state.jobCards).toHaveLength(1);
    await b.do({ type: "technician_arrive" });
    await b.do({ type: "sign_off" });
    const over = (await send(b, body)).reply;
    expect(over.repeated).toBe(true);
    expect(theCase(over.state).hazard.status).not.toBe("active");
    expect(over.state.jobCards).toHaveLength(1);
  });
});

it("both at the same moment: one of them counts", async () => {
  const b = await opened();
  const body = { type: "report", text: "there is smoke", slot: 3 };
  const replies = await Promise.all([send(b, body), send(b, body), send(b, body)]);
  expect(replies.filter(({ reply }) => reply.repeated)).toHaveLength(2);
  const state = await b.state();
  expect(count(state, "case_reported")).toBe(1);
  expect(state.jobCards).toHaveLength(1);
});

it("saved, but the database went away before it could say so", async () => {
  const b = await opened();
  setDb({ ...db, append: async (...all) => {
    await db.append(...all);
    throw new DatabaseDown("CONNECTION_CLOSED");
  } });
  const body = { type: "report", text: "there is smoke", slot: 3 };
  const lost = await send(b, body);
  expect(lost).toMatchObject({ status: 503, reply: { ok: false, danger: true } });
  setDb(db);
  const { reply } = await send(b, body);
  expect(reply).toMatchObject({ ok: true, repeated: true });
  expect(count(reply.state, "case_reported")).toBe(1);
  expect(reply.state.jobCards).toHaveLength(1);
});

it("a refused command whose danger words were saved stays refused, and raises nothing twice", async () => {
  const b = await opened();
  await b.do({ type: "report", text: "smoke", slot: 3 });
  await b.do({ type: "technician_arrive" });
  const body = { type: "sign_off", note: "there are sparks" };
  const first = await send(b, body);
  expect(first).toMatchObject({ status: 409, reply: { ok: false, error: { code: "hazard_in_note" } } });
  const again = await send(b, body);
  expect(again).toMatchObject({ status: 409, reply: { ok: false, repeated: true, error: { code: "hazard_in_note" } } });
  expect(count(again.reply.state, "hazard_status_changed")).toBe(count(first.reply.state, "hazard_status_changed"));
});

it("an id that is no id is not used, and a refusal that saved nothing is decided again", async () => {
  const b = await opened();
  const body = { type: "report", text: "not charging", slot: 3 };
  for (const id of ["", "x", "a".repeat(200), "../../etc"]) expect((await send(b, body, id)).reply).toMatchObject({ ok: true, repeated: false });
  const fixed = { type: "say_fixed", caseId: "case-9" };
  expect((await send(b, fixed)).reply).toMatchObject({ ok: false, repeated: false });
  expect((await send(b, fixed)).reply).toMatchObject({ ok: false, repeated: false });
});
