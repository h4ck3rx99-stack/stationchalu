import { describe, expect, it } from "vitest";
import type { CaseView } from "../../core/case";
import { closeCase } from "../../core/verify";
import { SessionMemory, World } from "../../lib/engine";
import { gateHistory } from "../../lib/engine/advance";
import type { LogEvent } from "../../lib/engine/events";
import { CASE, MINUTE, Session, STATION } from "../core/case/helpers";

const HOUR = 60 * MINUTE;

/** The power is back, and slot 8 still holds its full battery. */
function verifyingAfterPowerCut(): Session {
  const s = new Session();
  s.wait(MINUTE).toTechnician("C2", []);
  s.do({ type: "technician_sign_off", technicianId: "tech-1", note: null });
  return s;
}
function look(s: Session): { world: World; view: CaseView } {
  const world = new World("s1", s.events as readonly LogEvent[], s.now, 0, new SessionMemory());
  const view = world.findCase(CASE);
  if (view === undefined) throw new Error("no case");
  return { world, view };
}
const spacing = (times: number[]): Set<number> => new Set(times.slice(1).map((time, i) => time - times[i]));

describe("the readings that the gate gets", () => {
  it.each([4, 30, 59])("reach back to before the check began after %s minutes, with none left out", async (minutes) => {
    const s = verifyingAfterPowerCut();
    const { verifyingSince } = s.view();
    s.wait(minutes * MINUTE);
    const { world, view } = look(s);
    const times = (await gateHistory(world, view)).map((reading) => reading.readAt);
    expect(times[0]).toBeLessThanOrEqual(verifyingSince ?? 0);
    expect(times.at(-1)).toBe(s.now);
    expect(spacing(times)).toEqual(new Set([5_000]));
  });

  it("after hours of silence, reach back to the last word about every battery", async () => {
    const s = verifyingAfterPowerCut();
    s.wait(HOUR).inject("C10", null);
    const silentSince = s.now;
    s.wait(5 * HOUR);
    const { world, view } = look(s);
    const history = await gateHistory(world, view);
    const spoken = history.filter((reading) => reading.slots[8].soc !== null);
    expect(spoken.length).toBeGreaterThan(0);
    expect(history[0].readAt).toBeLessThan(silentSince);
    expect(spacing(history.map((reading) => reading.readAt))).toEqual(new Set([5_000]));
  });

  it("give the same verdict as every reading since the check began, and stay cheap for 10 hours", async () => {
    const s = verifyingAfterPowerCut();
    s.wait(10 * HOUR);
    const { world, view } = look(s);
    const used = await gateHistory(world, view);
    expect(used.length).toBeLessThan(800);
    const all = await world.history(view.verifyingSince ?? 0);
    expect(all.length).toBeGreaterThan(7_000);
    const verdict = (history: typeof all) => {
      const { report } = closeCase({ events: s.events, caseId: CASE, history, now: s.now });
      return { outcome: report?.outcome, actions: report?.actions, failures: report?.failures, conditions: report?.conditions };
    };
    expect(verdict(used)).toEqual(verdict(all));
    expect(verdict(used)).toMatchObject({ outcome: "needs_action" });
    expect(used[0].stationId).toBe(STATION);
  }, 20_000);
});
