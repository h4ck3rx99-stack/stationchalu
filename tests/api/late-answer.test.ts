import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import type { CommandReply } from "../../lib/session";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

/**
 * A "Yes" or "Not sure" to a danger question that arrives only after that very
 * danger was signed off. It is matched by the id of its question and by nothing
 * else. Without certainty it is a new danger.
 */
let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));
afterEach(() => later(2 * MINUTE));

const LINE = "late answer, danger already signed off";
const lines = (state: AppState): number => state.cases.flatMap((view) => view.timeline).filter((each) => each.text === LINE).length;
const questionIn = (state: AppState, id = "case-1"): string => {
  const { questionId } = theCase(state, id).hazard;
  if (questionId === null) throw new Error("no question");
  return questionId;
};
const calm = (state: AppState): void => {
  for (const { hazard } of state.cases) expect(["none", "signed_off"]).toContain(hazard.status);
};
const raised = (state: AppState): boolean => state.cases.some((view) => view.hazard.status === "active");
/** The danger question is open. This is the id that the waiting phone knows. */
const asked = async (): Promise<{ b: Browser; id: string }> => {
  const b = new Browser();
  await b.state();
  later(SECOND);
  return { b, id: questionIn(await b.do({ type: "report", text: "बत्ती जल रही है" })) };
};
const signOff = async (b: Browser): Promise<AppState> => {
  await b.do({ type: "technician_arrive", caseId: "case-1" });
  return b.do({ type: "sign_off", caseId: "case-1" });
};
/** How the question became a danger while the phone was away. */
const ways: Record<string, (b: Browser, id: string) => Promise<unknown>> = {
  "nobody answered in time": async (b) => {
    later(62 * SECOND);
    return b.state();
  },
  "another screen said yes": (b, id) => b.do({ type: "answer_hazard_question", caseId: "case-1", questionId: id, answer: "yes" }),
};
const late = (id: string | null, answer = "yes", caseId: string | null = "case-1") => ({ type: "answer_hazard_question", caseId, questionId: id, answer });

describe.each(Object.keys(ways))("signed off after %s", (how) => {
  const over = async (): Promise<{ b: Browser; id: string }> => {
    const { b, id } = await asked();
    await ways[how](b, id);
    const state = await signOff(b);
    expect(theCase(state).hazard.status).toBe("signed_off");
    expect(state.jobCards).toHaveLength(1);
    return { b, id };
  };

  it.each(["yes", "not_sure"])("a late %s changes nothing but the timeline", async (answer) => {
    const { b, id } = await over();
    const before = await b.state();
    const reply = await b.send(late(id, answer));
    expect(reply).toMatchObject({ ok: true, reason: { code: "late_danger_answer" } });
    expect(lines(reply.state)).toBe(1);
    calm(reply.state);
    expect(theCase(reply.state)).toMatchObject({ state: theCase(before).state, round: theCase(before).round, jobCardId: theCase(before).jobCardId });
    expect(reply.state.jobCards).toHaveLength(1);
    expect(reply.state.jobCards[0].status).toBe(before.jobCards[0].status);
  });

  it("sent twice, as the same command and as another one, it is one line", async () => {
    const { b, id } = await over();
    const headers = { "content-type": "application/json", "x-command-id": "aaaaaaaa-2222-4333-8444-555555555555" };
    await b.postRaw(late(id), headers);
    const again = (await (await b.postRaw(late(id), headers)).json()) as CommandReply;
    expect(again).toMatchObject({ ok: true, repeated: true });
    const other = await b.do(late(id, "not_sure"));
    expect(lines(other)).toBe(1);
    calm(other);
  });

  it.each([false, true])("nothing is asked and no danger follows in 10 minutes, station silent: %s", async (silent) => {
    const { b, id } = await over();
    if (silent) await b.do({ type: "inject_fault", causeId: "C10" });
    const asks = (state: AppState): number => theCase(state).timeline.filter((each) => each.type === "hazard_question_asked").length;
    await b.do(late(id));
    const count = asks(await b.state());
    const state = await b.watch(11 * MINUTE, (each) => {
      calm(each);
      return false;
    });
    expect(asks(state)).toBe(count);
    expect(lines(state)).toBe(1);
  });

  it("an item of the list is never dropped: it can be a new danger", async () => {
    const { b, id } = await over();
    expect(raised(await b.do(late(id, "sparks")))).toBe(true);
  });

  it.each([
    ["a missing id", null, "case-1"],
    ["an unknown id", "0000000000000000", "case-1"],
    ["the right id, but another case", "right", "case-7"],
    ["the right id, but no case", "right", null],
  ])("%s is not certain, so it is a new danger with a technician", async (_name, given, caseId) => {
    const { b, id } = await over();
    const state = await b.do(late(given === "right" ? id : given, "yes", caseId));
    expect(raised(state)).toBe(true);
    expect(lines(state)).toBe(0);
    expect(state.jobCards).toHaveLength(2);
    // Nobody named an item, so none may be written down.
    expect(state.cases.flatMap((view) => view.timeline).some((each) => /Hazard: (fire|smoke)/.test(each.text))).toBe(false);
  });

  it("a danger that is reported afterwards still counts", async () => {
    const { b, id } = await over();
    await b.do(late(id));
    const state = await b.do({ type: "report", text: "आग या धुआँ / fire or smoke" });
    expect(raised(state)).toBe(true);
    expect(state.jobCards).toHaveLength(2);
  });
});

it("a No on another screen does not take a late Yes back", async () => {
  const { b, id } = await asked();
  later(3 * SECOND);
  await b.do(late(id, "no"));
  calm(await b.state());
  const state = await b.do(late(id));
  expect(raised(state)).toBe(true);
  expect(lines(state)).toBe(0);
});

it("a sign-off of a later danger is not the sign-off of a question that ended with a No", async () => {
  const { b, id } = await asked();
  later(3 * SECOND);
  await b.do(late(id, "no"));
  await b.do({ type: "report", text: "there are sparks", slot: 3 });
  calm(await signOff(b));
  expect(raised(await b.do(late(id)))).toBe(true);
});

it("in a new session the old question is unknown, so it is a new danger", async () => {
  const { id } = await asked();
  const b = new Browser();
  await b.state();
  const state = await b.do(late(id));
  expect(raised(state)).toBe(true);
  expect(state.jobCards).toHaveLength(1);
});
