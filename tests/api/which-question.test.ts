import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAZARD_ITEMS } from "../../core/safety";
import type { Db } from "../../lib/db";
import type { AppState, CaseStateView } from "../../lib/engine";
import { answerCheck, answerDanger } from "../../lib/client/view";
import { Browser, MINUTE, SECOND, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const PUT = "put_good_battery_in_bad_slot";
const UNCLEAR = "batti jal rahi hai";

/** Two tabs of one browser: the same session, each with the state it last saw. */
async function twoTabs(): Promise<[Browser, Browser]> {
  const a = new Browser();
  await a.state();
  later(MINUTE + 777);
  const b = new Browser();
  b.cookie = a.cookie;
  return [a, b];
}
/** Refused as an answer to another question, and nothing at all was applied. */
async function expectChanged(tab: Browser, command: Record<string, unknown>): Promise<AppState> {
  const before = await tab.state();
  const reply = await tab.send(command);
  expect(reply).toMatchObject({ ok: false, error: { code: "question_changed" } });
  expect(reply.state).toEqual(before);
  return reply.state;
}
const questionOf = (view: CaseStateView): string => {
  if (view.questionId === null) throw new Error("no open question");
  return view.questionId;
};

describe("an answer to a check says which question it is for", () => {
  it("two tabs: the slower answer is refused, and that tab gets the new question", async () => {
    const [a, b] = await twoTabs();
    const seen = theCase(await a.do({ type: "inject_fault", causeId: "C4", slot: 3 }));
    expect(theCase(await b.state()).questionId).toBe(questionOf(seen));
    const next = theCase(await a.do(answerCheck(seen, PUT, "does_not_charge")));
    expect(next.currentCheck?.id).toBe("reseat_connector");
    expect(next.questionId).not.toBe(seen.questionId);
    expect(theCase(await expectChanged(b, answerCheck(seen, PUT, "charges"))).questionId).toBe(next.questionId);
    // With the question it shows now, the same tab goes on.
    expect((await b.send(answerCheck(next, "reseat_connector", "does_not_charge"))).ok).toBe(true);
  });

  it("an answer to the first asking does not count for a repeat of the same check", async () => {
    const [a, b] = await twoTabs();
    const first = theCase(await a.do({ type: "inject_fault", causeId: "C7", slot: 3 }));
    later(15 * SECOND);
    await a.do({ type: "place_battery", slot: 3 });
    later(45 * SECOND);
    // The readings show the opposite, so the same check is asked once more.
    const again = theCase(await a.do(answerCheck(first, PUT, "does_not_charge")));
    expect(again).toMatchObject({ currentCheck: { id: PUT }, checkFollowUp: "ask_again" });
    expect(again.questionId).not.toBe(first.questionId);
    const after = theCase(await expectChanged(b, answerCheck(first, PUT, "does_not_charge")));
    expect(after.checksDone).toHaveLength(1);
    later(30 * SECOND);
    expect((await b.send(answerCheck(again, PUT, "charges"))).ok).toBe(true);
  });

  it("the partner's fix has an id of its own, also when it is the same step as a check before", async () => {
    const [a, b] = await twoTabs();
    let view = theCase(await a.do({ type: "inject_fault", causeId: "C6", slot: 3 }));
    let asked: CaseStateView | null = null;
    for (let i = 0; i < 6 && view.currentCheck !== null; i += 1) {
      const { id } = view.currentCheck;
      if (id === "reseat_connector") asked = view;
      view = theCase(await a.do(answerCheck(view, id, id === "reseat_connector" ? "charges" : "not_sure")));
    }
    expect(view).toMatchObject({ state: "PARTNER_FIX", partnerFix: { id: "reseat_connector" } });
    if (asked === null) throw new Error("the connector was never asked about");
    expect(view.questionId).not.toBe(asked.questionId);
    await expectChanged(b, answerCheck(asked, "reseat_connector", "charges"));
    expect(theCase(await b.do(answerCheck(view, "reseat_connector", "charges"))).state).toBe("VERIFYING");
  });

  it("no question is open any more: refused in the same way", async () => {
    const [a, b] = await twoTabs();
    const seen = theCase(await a.do({ type: "inject_fault", causeId: "C4", slot: 3 }));
    const sent = theCase(await a.do({ type: "request_technician" }));
    expect(sent.questionId).toBeNull();
    await expectChanged(b, answerCheck(seen, PUT, "charges"));
  });

  it("the id stays the same while a question stays open, and a danger question hides it", async () => {
    const [a, b] = await twoTabs();
    const seen = theCase(await a.do({ type: "inject_fault", causeId: "C4", slot: 3 }));
    later(MINUTE);
    expect(theCase(await a.state()).questionId).toBe(seen.questionId);
    const danger = theCase(await b.do({ type: "report", text: UNCLEAR, slot: 3 }));
    expect(danger.questionId).toBeNull();
    later(3 * SECOND);
    expect(theCase(await b.do(answerDanger(danger, "no"))).questionId).toBe(seen.questionId);
    expect((await a.send(answerCheck(seen, PUT, "does_not_charge"))).ok).toBe(true);
  });

  it("danger words in a refused answer still count", async () => {
    const [a, b] = await twoTabs();
    const seen = theCase(await a.do({ type: "inject_fault", causeId: "C4", slot: 3 }));
    await a.do(answerCheck(seen, PUT, "does_not_charge"));
    const reply = await b.send({ ...answerCheck(seen, PUT, "charges"), detail: "smoke is coming out" });
    expect(reply).toMatchObject({ ok: false, error: { code: "question_changed" } });
    expect(theCase(reply.state)).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
  });

  it("the id is optional, and must be a short text", async () => {
    const [a] = await twoTabs();
    await a.do({ type: "inject_fault", causeId: "C4", slot: 3 });
    for (const questionId of [12, 0, true, {}, "x".repeat(41)]) {
      expect((await a.postRaw({ type: "answer_check", checkId: PUT, answer: "charges", questionId })).status).toBe(400);
    }
    expect((await a.send({ type: "answer_check", checkId: PUT, answer: "does_not_charge" })).ok).toBe(true);
  });
});

describe("after a reset, everything happens again in the same order, but no id comes back", () => {
  /** Both tabs share the cookie, so after the reset the old tab speaks to the new session. */
  const reset = async (a: Browser, b: Browser): Promise<void> => {
    await a.do({ type: "reset_session" });
    b.cookie = a.cookie;
    later(MINUTE + 777);
  };

  it("an old No does not clear the danger question of the new session, and an old yes counts", async () => {
    const [a, b] = await twoTabs();
    const old = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    await reset(a, b);
    const now = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    expect(now.timeline.at(-1)?.seq).toBe(old.timeline.at(-1)?.seq);
    expect(now.hazard.questionId).not.toBe(old.hazard.questionId);
    later(3 * SECOND);
    const state = await expectChanged(b, answerDanger(old, "no"));
    expect(theCase(state).hazard).toMatchObject({ status: "asking", questionId: now.hazard.questionId });
    expect(theCase(await b.do(answerDanger(old, "yes"))).state).toBe("HAZARD");
  });

  it("an old answer to a check does not count for the same check of the new session", async () => {
    const [a, b] = await twoTabs();
    const old = theCase(await a.do({ type: "inject_fault", causeId: "C4", slot: 3 }));
    await reset(a, b);
    const now = theCase(await a.do({ type: "inject_fault", causeId: "C4", slot: 3 }));
    expect(now.currentCheck?.id).toBe(old.currentCheck?.id);
    await expectChanged(b, answerCheck(old, PUT, "charges"));
    expect((await b.send(answerCheck(now, PUT, "does_not_charge"))).ok).toBe(true);
  });
});

describe("an answer to the danger question", () => {
  /** Tab b still shows the first danger question. Tab a said No to it, and then a second one was asked. */
  const secondQuestion = async (): Promise<{ a: Browser; b: Browser; old: CaseStateView; now: CaseStateView }> => {
    const [a, b] = await twoTabs();
    const old = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    later(3 * SECOND);
    await a.do(answerDanger(old, "no"));
    const now = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    expect(now.hazard.status).toBe("asking");
    expect(now.hazard.questionId).not.toBe(old.hazard.questionId);
    later(3 * SECOND);
    return { a, b, old, now };
  };

  it("an old No does not clear a newer danger question", async () => {
    const { b, old, now } = await secondQuestion();
    const state = await expectChanged(b, answerDanger(old, "no"));
    expect(theCase(state).hazard).toMatchObject({ status: "asking", questionId: now.hazard.questionId });
    expect(theCase(await b.do(answerDanger(now, "no"))).hazard.status).toBe("none");
  });

  it("an old No is refused as changed, and not as too soon, right after the new question", async () => {
    const [a, b] = await twoTabs();
    const old = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    later(3 * SECOND);
    await a.do(answerDanger(old, "no"));
    await a.do({ type: "report", text: UNCLEAR, slot: 3 });
    await expectChanged(b, answerDanger(old, "no"));
  });

  it.each(["yes", "not_sure", ...HAZARD_ITEMS.map((item) => item.id)])("an old %s counts for the newer question", async (answer) => {
    const { b, old } = await secondQuestion();
    expect(theCase(await b.do(answerDanger(old, answer)))).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
  });

  it.each(["yes", "not_sure", "sparks"])("an old %s counts even if the other tab has already said No", async (answer) => {
    const [a, b] = await twoTabs();
    const old = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    later(3 * SECOND);
    expect(theCase(await a.do(answerDanger(old, "no"))).hazard.status).toBe("none");
    const state = await b.do(answerDanger(old, answer));
    expect(theCase(state)).toMatchObject({ state: "HAZARD", hazard: { status: "active" } });
    expect(state.station.status).toBe("blocked");
    expect(state.jobCards.some((each) => each.status === "en_route")).toBe(true);
  });

  it("an old yes counts even if the case has been closed since", async () => {
    const [a, b] = await twoTabs();
    const old = theCase(await a.do({ type: "report", text: UNCLEAR, slot: 3 }));
    later(3 * SECOND);
    await a.do(answerDanger(old, "no"));
    await a.do({ type: "say_fixed" });
    expect(theCase(await a.watch(4 * MINUTE)).state).toBe("CLOSED");
    const state = await b.do(answerDanger(old, "yes"));
    expect(state.cases.some((each) => each.hazard.status === "active")).toBe(true);
  });

  it("an old yes to a hazard that is already active changes nothing, and is no error", async () => {
    const { a, b, old, now } = await secondQuestion();
    const active = await a.do(answerDanger(now, "yes"));
    const reply = await b.send(answerDanger(old, "yes"));
    expect(reply.ok).toBe(true);
    expect(reply.state.events.used).toBe(active.events.used);
  });
});
