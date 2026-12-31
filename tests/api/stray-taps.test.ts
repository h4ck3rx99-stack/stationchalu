import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../lib/db";
import { HAZARD_ITEMS } from "../../core/safety";
import { Browser, MINUTE, later, startServer, stopServer, theCase } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await startServer();
});
afterAll(() => stopServer(db));

/** The danger question is open since this very moment. */
async function asked(speed: number): Promise<Browser> {
  const b = new Browser();
  await b.state();
  await b.do({ type: "set_speed", speed });
  later(MINUTE);
  const state = await b.do({ type: "report", text: "batti jal rahi hai" });
  expect(theCase(state).hazard.status).toBe("asking");
  return b;
}

describe.each([1, 10, 60])("the danger question at speed %s", (speed) => {
  it.each([0, 150, 400, 900, 1_490])("a No after %s real ms is refused, and the question stays open", async (ms) => {
    const b = await asked(speed);
    later(ms);
    const reply = await b.send({ type: "answer_hazard_question", answer: "no" });
    expect(reply).toMatchObject({ ok: false, error: { code: "too_soon" } });
    expect(theCase(reply.state).hazard.status).toBe("asking");
    // The same person may answer once there was time to read.
    later(1_600 - ms);
    expect(theCase(await b.do({ type: "answer_hazard_question", answer: "no" })).hazard.status).toBe("none");
  });

  it.each(["yes", "not_sure", ...HAZARD_ITEMS.map((item) => item.id)])("%s counts at once", async (answer) => {
    const b = await asked(speed);
    expect(theCase(await b.do({ type: "answer_hazard_question", answer })).state).toBe("HAZARD");
  });
});

it("a second question starts the time again", async () => {
  const b = await asked(10);
  later(5_000);
  await b.do({ type: "answer_hazard_question", answer: "no" });
  await b.do({ type: "report", text: "batti jal rahi hai" });
  later(400);
  expect(await b.send({ type: "answer_hazard_question", answer: "no" })).toMatchObject({ ok: false, error: { code: "too_soon" } });
});
