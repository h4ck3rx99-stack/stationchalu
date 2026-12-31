import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState, CaseStateView } from "../../lib/engine";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { answerPower, handsTask, phoneScreen } from "../../lib/client/view";
import { Browser, MINUTE, SECOND, answerAboutPower, later, powerCut, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const asked = (state: AppState): string | null => theCase(state).power?.question?.questionId ?? null;
const texts = (view: CaseStateView): string[] => view.timeline.map((each) => each.text);

describe.each([1, 10, 60])("a wait for power without readings, at x%i", (speed) => {
  /** Lets simulated minutes pass, with a poll at least every simulated half minute, and stops when `until` holds. */
  const pass = async (b: Browser, minutes: number, until: (state: AppState) => boolean = () => false): Promise<AppState> => {
    let state = await b.state();
    for (let i = 0; i < minutes * 2 && !until(state); i += 1) {
      later((30 * SECOND) / speed);
      state = await b.state();
    }
    return state;
  };
  const untilAsked = async (b: Browser): Promise<AppState> => {
    const state = await pass(b, 11, (each) => asked(each) !== null);
    expect(asked(state)).not.toBeNull();
    return state;
  };
  const silence = async (): Promise<{ b: Browser; state: AppState }> => {
    const b = await powerCut(speed);
    return { b, state: await untilAsked(b) };
  };

  it("with readings, it is asked every 10 minutes, and no technician is sent while the partner says it is dark", async () => {
    const b = await powerCut(speed, false);
    const { state, asked: topics } = await answerAboutPower(b, 65);
    // Half an hour after "the neighbours are dark too", that is asked again as well.
    expect(topics).toEqual(["power", "power", "power", "neighbours", "power", "power", "power", "neighbours"]);
    expect(state).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER", power: { question: null, waitingFor: "power" } }] });
  });

  it("asks after 10 silent minutes and not before, and sends nobody", async () => {
    const b = await powerCut(speed);
    expect(asked(await pass(b, 9))).toBeNull();
    const state = await pass(b, 2, (each) => asked(each) !== null);
    expect(state).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER" }] });
    expect(phoneScreen(theCase(state))).toBe("power_question");
    expect(handsTask(state, theCase(state))?.sees).toBe("The whole area is still dark.");
  });

  it.each(["no", "not_sure"])("%s: waits on, and asks again after another 10 silent minutes, for hours", async (answer) => {
    const { b, state } = await silence();
    let now = theCase(state);
    const ids = new Set<string | null>();
    const neighbours: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      ids.add(asked(await b.state()));
      now = theCase(await b.do(answerPower(now, answer)));
      // They were dark when it began. After half an hour that is asked again.
      if (now.power?.question?.about === "neighbours") {
        neighbours.push(i);
        now = theCase(await b.do(answerPower(now, "no")));
      }
      expect(phoneScreen(now)).toBe("waiting_power");
      expect(asked(await pass(b, 9))).toBeNull();
      now = theCase(await untilAsked(b));
    }
    expect(ids.size).toBe(4);
    expect(neighbours).toHaveLength(1);
    expect(await b.state()).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER" }] });
  });

  it("two messages without an answer: each stays open for its real time, then a technician goes", async () => {
    const { b, state } = await silence();
    const first = asked(state);
    later(POWER_ANSWER_REAL_MS - 2 * SECOND);
    expect(asked(await b.state())).toBe(first);
    later(3 * SECOND);
    const second = await b.state();
    expect(asked(second)).not.toBeNull();
    expect(asked(second)).not.toBe(first);
    expect(second.jobCards).toEqual([]);
    later(POWER_ANSWER_REAL_MS - 2 * SECOND);
    expect(theCase(await b.state()).state).toBe("WAITING_POWER");
    later(3 * SECOND);
    const sent = await b.state();
    expect(sent.jobCards).toMatchObject([{ status: "en_route" }]);
    expect(theCase(sent)).toMatchObject({ state: "TECHNICIAN", failedFixes: [], power: null });
    expect(texts(theCase(sent))).toContain("No readings, and no answer to 2 messages about the power.");
  });

  it("any answer starts the count again", async () => {
    const { b } = await silence();
    later(POWER_ANSWER_REAL_MS + SECOND);
    const second = theCase(await b.state());
    await b.do(answerPower(second, "not_sure"));
    await untilAsked(b);
    // One message without an answer again, and not the second.
    later(POWER_ANSWER_REAL_MS + SECOND);
    const state = await b.state();
    expect(state.jobCards).toEqual([]);
    expect(asked(state)).not.toBeNull();
  });

  it("yes, and only the router is dead: a moment for the station, then diagnosis finds it offline", async () => {
    const { b } = await silence();
    const lit = await b.do({ type: "repair", faultId: "fault-1" });
    expect(handsTask(lit, theCase(lit))?.sees).toBe("The lights in the area are on.");
    const said = theCase(await b.do(answerPower(theCase(lit), "yes")));
    expect(said).toMatchObject({ state: "WAITING_POWER", power: { question: null, waitingFor: "station" } });
    expect(theCase(await pass(b, 1)).state).toBe("WAITING_POWER");
    const state = await pass(b, 2, (each) => theCase(each).state !== "WAITING_POWER");
    const view = theCase(state);
    expect(view).toMatchObject({ failedFixes: [], lastFailure: null, power: null });
    expect(["DIAGNOSING", "TECHNICIAN"]).toContain(view.state);
    expect(view.ranking[0].causeId).toBe("C10");
    // The answer is evidence, and rules out a power cut.
    expect(view.ranking[0].evidence.some((each) => each.summary.startsWith("Neighbours with power"))).toBe(true);
    expect(view.ranking.find((each) => each.causeId === "C1")?.probability).toBeLessThan(0.05);
    expect(view.currentCheck?.id).not.toBe("check_neighbour_power");
  });

  it("yes, and the station comes back in that moment: no diagnosis, the readings are checked", async () => {
    const { b, state } = await silence();
    await b.do(answerPower(theCase(state), "yes"));
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "repair", faultId: "fault-2" });
    const checking = theCase(await pass(b, 2, (each) => theCase(each).state !== "WAITING_POWER"));
    expect(checking).toMatchObject({ state: "VERIFYING", round: 1 });
  });

  it("contact back with power: the question goes away, and only the gate closes", async () => {
    const { b, state } = await silence();
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do({ type: "repair", faultId: "fault-2" });
    const back = await pass(b, 1, (each) => theCase(each).state !== "WAITING_POWER");
    expect(theCase(back)).toMatchObject({ state: "VERIFYING", power: null });
    expect(await b.send(answerPower(theCase(state), "yes"))).toMatchObject({ ok: false, error: { code: "power_question_over" } });
    expect(theCase(await pass(b, 6)).state).toBe("VERIFYING");
    await b.do({ type: "place_battery", slot: 8 });
    expect(theCase(await pass(b, 6, (each) => theCase(each).state === "CLOSED")).state).toBe("CLOSED");
  });

  it("contact back without power: the readings decide against a yes, and the 10 minutes start again", async () => {
    const { b, state } = await silence();
    await b.do(answerPower(theCase(state), "yes"));
    await b.do({ type: "repair", faultId: "fault-2" });
    const back = await pass(b, 1);
    expect(back.readings.supplyPresent).toBe(false);
    expect(theCase(back)).toMatchObject({ state: "WAITING_POWER", power: { question: null, waitingFor: "power" } });
    await b.do({ type: "inject_fault", causeId: "C10" });
    expect(asked(await pass(b, 9))).toBeNull();
    expect((await untilAsked(b)).jobCards).toEqual([]);
  });

  it("a danger comes first: the question goes away, and comes back with its full time", async () => {
    const { b, state } = await silence();
    later(POWER_ANSWER_REAL_MS - 5 * SECOND);
    const danger = theCase(await b.do({ type: "report", text: "batti jal rahi hai" }));
    expect(danger.power?.question).toBeNull();
    expect(phoneScreen(danger)).toBe("hazard_question");
    expect((await b.send(answerPower(theCase(state), "yes"))).ok).toBe(false);
    later(10 * SECOND);
    const again = await b.do({ type: "answer_hazard_question", answer: "no" });
    expect(asked(again)).not.toBeNull();
    expect(asked(again)).not.toBe(asked(state));
    // Neither message counts as unanswered: two whole ones have to pass from here.
    later(POWER_ANSWER_REAL_MS + SECOND);
    expect((await b.state()).jobCards).toEqual([]);
    later(POWER_ANSWER_REAL_MS + SECOND);
    expect((await b.state()).jobCards).toHaveLength(1);
  });

  it("clear danger words, or a yes to the danger question, end the wait for good", async () => {
    const { b } = await silence();
    const view = theCase(await b.do({ type: "report", text: "smoke!" }));
    expect(view).toMatchObject({ state: "HAZARD", power: null });
    expect(phoneScreen(view)).toBe("hazard");
  });

  const TAPS: [string, Record<string, unknown>][] = [
    ["a text that is no answer", { type: "report", text: "pata nahi" }],
    ["a text about something else", { type: "report", text: "slot 3 charge nahi ho raha" }],
    ["Fixed", { type: "say_fixed" }],
    ["an answer to an old message", { type: "answer_power_question", answer: "yes", questionId: "old" }],
    ["an answer to an old check", { type: "answer_check", checkId: "look_slot_light", answer: "off", questionId: "old" }],
  ];
  it.each(TAPS)("%s shows that the partner is there: the same question stays, with its whole time, and the count starts again", async (_name, command) => {
    const { b } = await silence();
    later(POWER_ANSWER_REAL_MS + SECOND);
    const second = asked(await b.state());
    later(POWER_ANSWER_REAL_MS - 5 * SECOND);
    const reply = await b.send(command);
    expect(asked(reply.state)).toBe(second);
    later(POWER_ANSWER_REAL_MS - 5 * SECOND);
    expect(asked(await b.state())).toBe(second);
    // From here two whole messages in a row have to stay without an answer.
    later(10 * SECOND);
    const next = await b.state();
    expect(next.jobCards).toEqual([]);
    expect(asked(next)).not.toBe(second);
    later(POWER_ANSWER_REAL_MS + SECOND);
    expect((await b.state()).jobCards).toHaveLength(1);
  });

  it("what others do does not count as the partner", async () => {
    const { b, state } = await silence();
    later(POWER_ANSWER_REAL_MS - 5 * SECOND);
    await b.do({ type: "inject_fault", causeId: "C5", slot: 6 });
    later(6 * SECOND);
    expect(asked(await b.state())).not.toBe(asked(state));
  });

  it.each([["bijli aa gayi", "station"], ["हां, बिजली आ गई है", "station"], ["the power is back", "station"], ["abhi nahi aayi", "power"], ["नहीं", "power"], ["not yet", "power"]])(
    "typing \"%s\" answers it", async (text, waitingFor) => {
      const { b, state } = await silence();
      const before = theCase(state);
      const view = theCase(await b.do({ type: "report", text }));
      expect(view).toMatchObject({ state: "WAITING_POWER", power: { question: null, waitingFor } });
      // It is an answer and no new problem.
      expect(view.timeline.filter((each) => each.type === "case_reported")).toHaveLength(before.timeline.filter((each) => each.type === "case_reported").length);
      expect(view.timeline.at(-1)?.text).toMatch(waitingFor === "station" ? /said the power is back/ : /not back yet/);
    });

  it.each(["bijli aa gayi, par smoke hai", "haan, aag lagi hai"])("danger words come first: %s", async (text) => {
    const { b } = await silence();
    const view = theCase((await b.send({ type: "report", text })).state);
    expect(view.power?.question ?? null).toBeNull();
    expect(view.hazard.status).toBe("active");
  });

  describe("after yes, with the station still silent and a check open", () => {
    /** The first check that is asked after the partner said yes. */
    const checkOpen = async (): Promise<{ b: Browser; view: CaseStateView }> => {
      const { b, state } = await silence();
      await b.do(answerPower(theCase(state), "yes"));
      const next = await pass(b, 3, (each) => theCase(each).currentCheck !== null);
      expect(theCase(next)).toMatchObject({ state: "DIAGNOSING", power: null });
      expect(theCase(next).currentCheck).not.toBeNull();
      return { b, view: theCase(next) };
    };

    it("two messages without an answer, then a technician, and the check stays the same meanwhile", async () => {
      const { b, view } = await checkOpen();
      later(POWER_ANSWER_REAL_MS - 5 * SECOND);
      expect((await b.state()).jobCards).toEqual([]);
      later(10 * SECOND);
      const second = await b.state();
      expect(theCase(second).questionId).toBe(view.questionId);
      expect(texts(theCase(second))).toContain("No answer to the check. Asked again.");
      later(POWER_ANSWER_REAL_MS - 5 * SECOND);
      expect((await b.state()).jobCards).toEqual([]);
      later(6 * SECOND);
      const sent = await b.state();
      expect(sent.jobCards).toMatchObject([{ status: "en_route" }]);
      expect(theCase(sent)).toMatchObject({ state: "TECHNICIAN", failedFixes: [] });
      expect(texts(theCase(sent)).join()).toContain("no readings, and no answer to 2 messages about the check.");
    });

    it("any tap or message starts the count again", async () => {
      const { b, view } = await checkOpen();
      later(POWER_ANSWER_REAL_MS + SECOND);
      await b.state();
      later(POWER_ANSWER_REAL_MS - 5 * SECOND);
      await b.send({ type: "report", text: "ek minute" });
      later(POWER_ANSWER_REAL_MS - 5 * SECOND);
      const state = await b.state();
      expect(state.jobCards).toEqual([]);
      expect(theCase(state).questionId).toBe(view.questionId);
    });

    it("contact back: no message runs out any more", async () => {
      const { b } = await checkOpen();
      await b.do({ type: "repair", faultId: "fault-2" });
      later(4 * POWER_ANSWER_REAL_MS);
      const state = await b.state();
      expect(texts(theCase(state)).join()).not.toContain("2 messages about the check");
    });
  });

  it("two tabs: an answer to an older message is refused, and changes nothing", async () => {
    const { b: a, state } = await silence();
    const b = new Browser();
    b.cookie = a.cookie;
    const old = theCase(state);
    await a.do(answerPower(old, "no"));
    expect(await b.send(answerPower(old, "yes"))).toMatchObject({ ok: false, error: { code: "power_question_over" } });
    const now = theCase(await untilAsked(a));
    const late = await b.send(answerPower(old, "yes"));
    expect(late).toMatchObject({ ok: false, error: { code: "question_changed" } });
    expect(theCase(late.state).power).toMatchObject({ question: { questionId: now.power?.question?.questionId }, waitingFor: "power" });
    expect((await b.send(answerPower(now, "yes"))).ok).toBe(true);
  });
});

it("a change of speed does not change the time there is to answer", async () => {
  const b = await powerCut(60);
  const state = await b.watch(MINUTE, (each) => asked(each) !== null);
  await b.do({ type: "set_speed", speed: 1 });
  later(POWER_ANSWER_REAL_MS - 5 * SECOND);
  expect(asked(await b.state())).toBe(asked(state));
  await b.do({ type: "set_speed", speed: 60 });
  later(4 * SECOND);
  expect(asked(await b.state())).toBe(asked(state));
  later(2 * SECOND);
  expect(asked(await b.state())).not.toBe(asked(state));
});

it("a restart of the server loses nothing of it", async () => {
  const first = await powerCut(10);
  const b = new Browser(true);
  b.cookie = first.cookie;
  const state = await b.watch(2 * MINUTE, (each) => asked(each) !== null);
  await b.do(answerPower(theCase(state), "yes"));
  const next = await b.watch(MINUTE, (each) => theCase(each).state !== "WAITING_POWER");
  expect(theCase(next).ranking[0].causeId).not.toBe("C1");
});

it("the answer has to be one of the three, and nothing is asked without a wait", async () => {
  const b = new Browser();
  await b.state();
  expect((await b.postRaw({ type: "answer_power_question", answer: "maybe" })).status).toBe(400);
  expect(await b.send({ type: "answer_power_question", answer: "yes" })).toMatchObject({ ok: false, error: { code: "no_case" } });
});
