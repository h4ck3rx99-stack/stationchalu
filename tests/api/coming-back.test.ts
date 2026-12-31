import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import type { AppState } from "../../lib/engine";
import { isBusy } from "../../lib/client/store";
import { answerPower, phoneScreen } from "../../lib/client/view";
import { POWER_ANSWER_REAL_MS } from "../../lib/engine/power";
import { Browser, MINUTE, SECOND, later, powerCut, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

const asked = (state: AppState): string | null => theCase(state).power?.question?.questionId ?? null;
/** Polls as an open screen does, for this much real time. */
async function look(b: Browser, realMs: number, until: (state: AppState) => boolean = () => false): Promise<AppState> {
  let state = await b.state();
  for (let waited = 0; waited < realMs && !until(state); waited += 1_500) {
    later(1_500);
    state = await b.state();
  }
  return state;
}
const atMessage = async (message: 1 | 2): Promise<{ b: Browser; state: AppState }> => {
  const b = await powerCut(60);
  let state = await look(b, MINUTE, (each) => asked(each) !== null);
  const first = asked(state);
  expect(first).not.toBeNull();
  if (message === 2) state = await look(b, 2 * MINUTE, (each) => asked(each) !== null && asked(each) !== first);
  expect(state).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER" }] });
  expect(asked(state)).not.toBeNull();
  return { b, state };
};

describe("a screen that was paused or hidden while the partner was asked about the power", () => {
  it("counts as busy, with and without the question", async () => {
    const b = await powerCut(60, false);
    expect(isBusy(await b.state())).toBe(true);
    expect(isBusy((await atMessage(1)).state)).toBe(true);
  });

  // Away from just after the message, until: before its end, just after it, and hours later.
  const aways = [POWER_ANSWER_REAL_MS - 3 * SECOND, POWER_ANSWER_REAL_MS + 2 * SECOND, 5 * MINUTE, 180 * MINUTE];
  it.each(([1, 2] as const).flatMap((message) => aways.map((away) => ({ message, away }))))(
    "message $message, away for $away ms: the question is there with its whole time, and nobody is sent before", async ({ message, away }) => {
      const { b, state } = await atMessage(message);
      const id = asked(state);
      later(away);
      const back = await b.comeBack();
      expect(back.jobCards).toEqual([]);
      expect(phoneScreen(theCase(back))).toBe("power_question");
      // The same question, not a new message.
      expect(asked(back)).toBe(id);
      const seen = await look(b, POWER_ANSWER_REAL_MS - 3 * SECOND);
      expect(asked(seen)).toBe(id);
      expect(seen.jobCards).toEqual([]);
      const said = await b.do(answerPower(theCase(seen), "no"));
      expect(said).toMatchObject({ jobCards: [], cases: [{ state: "WAITING_POWER" }] });
    });

  it("still sends a technician when the second message then stays unanswered on an open screen", async () => {
    const { b } = await atMessage(2);
    later(5 * MINUTE);
    await b.comeBack();
    const state = await look(b, POWER_ANSWER_REAL_MS + 3 * SECOND);
    expect(state.jobCards).toHaveLength(1);
    expect(theCase(state).timeline.map((each) => each.text)).toContain("No readings, and no answer to 2 messages about the power.");
  });

  it("the same for a check that waits in silence after a yes", async () => {
    const { b, state } = await atMessage(1);
    // The area has power again, the station does not come back.
    await b.do({ type: "repair", faultId: "fault-1" });
    await b.do(answerPower(theCase(state), "yes"));
    const texts = (each: AppState): string[] => theCase(each).timeline.map((entry) => entry.text);
    const second = await look(b, 5 * MINUTE, (each) => texts(each).includes("No answer to the check. Asked again."));
    expect(texts(second)).toContain("No answer to the check. Asked again.");
    expect(theCase(second).currentCheck).not.toBeNull();
    later(5 * MINUTE);
    const back = await b.comeBack();
    expect(back.jobCards).toEqual([]);
    expect(theCase(back).currentCheck?.id).toBe(theCase(second).currentCheck?.id);
    expect((await look(b, POWER_ANSWER_REAL_MS + 3 * SECOND)).jobCards).toHaveLength(1);
  });

  it("coming back again and again writes little, and asks nothing where nothing is asked", async () => {
    const { b, state } = await atMessage(1);
    const before = state.events.used;
    for (let i = 0; i < 20; i += 1) await b.comeBack();
    expect((await b.state()).events.used).toBeLessThanOrEqual(before + 1);
    const calm = new Browser();
    const used = (await calm.state()).events.used;
    expect((await calm.comeBack()).events.used).toBe(used);
  });
});
