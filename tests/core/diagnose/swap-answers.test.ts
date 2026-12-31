import { describe, expect, it } from "vitest";
import { nextCheck, rank, shouldStop, swapFollowUp, type AskedCheck } from "../../../core/diagnose";
import type { StationReading } from "../../../core/types";
import { ALL_CHECKS, ASKED, DEAD, SPARE, answer, check, p, spareCharges, spareFails, station, timeline } from "./helpers";

describe("a swap answer in the ranking", () => {
  const input = { reading: station({ 3: DEAD }, { readAt: ASKED, lastSeen: ASKED }, { lastSeen: ASKED }), affectedSlots: [3] as const };
  const put = (value: string, asked: number | undefined = ASKED) =>
    answer("put_good_battery_in_bad_slot", value, { askedAtSimTime: asked });
  const ranked = (value: string, history: StationReading[], asked?: number) =>
    rank({ ...input, history, answers: [put(value, asked)] });
  const evidence = (ranking: ReturnType<typeof rank>) =>
    ranking[0].evidence.find((e) => e.confirmation !== undefined);

  it("does not count a conflict either way, but shows it", () => {
    const without = rank({ ...input, history: spareCharges, answers: [] });
    const ranking = ranked("does_not_charge", spareCharges);
    expect(ranking.map((c) => [c.causeId, c.probability])).toEqual(without.map((c) => [c.causeId, c.probability]));
    expect(evidence(ranking)).toMatchObject({ effect: "neutral", likelihoodRatio: 1, confirmation: { outcome: "conflict" } });
    expect(evidence(ranking)?.summary).toMatch(/^Not counted: Slot 3 is charging/);
  });

  it("counts a confirmed answer more than an unconfirmed one, and labels both", () => {
    const start = p(rank({ ...input, history: spareFails, answers: [] }), "C4");
    const confirmed = ranked("does_not_charge", spareFails);
    const unconfirmed = rank({ ...input, history: spareFails, answers: [answer("put_good_battery_in_bad_slot", "does_not_charge")] });
    expect(p(unconfirmed, "C4")).toBeGreaterThan(start);
    expect(p(confirmed, "C4")).toBeGreaterThan(p(unconfirmed, "C4"));
    expect(evidence(confirmed)?.summary).toMatch(/^Confirmed by the readings: /);
    expect(evidence(unconfirmed)).toMatchObject({ confirmation: { outcome: "unconfirmed" } });
    expect(evidence(unconfirmed)?.summary).toMatch(/^Partner-reported, not confirmed: /);
  });

  it("gives an answer about a full battery no weight, and says why", () => {
    const history = timeline({ 3: DEAD }, () => ({ 3: { current: 0, soc: 100, status: "full", battery: SPARE } }));
    const without = rank({ ...input, history, answers: [], pendingSwapAskedAt: ASKED });
    const ranking = ranked("does_not_charge", history);
    expect(ranking.map((c) => c.probability)).toEqual(without.map((c) => c.probability));
    expect(evidence(ranking)).toMatchObject({ effect: "neutral", confirmation: { outcome: "battery_full" } });
    expect(evidence(ranking)?.summary).toMatch(/^Partner-reported, not confirmed: the battery is full/);
  });

  it("leaves reseat answers alone", () => {
    const ranking = rank({ ...input, history: spareFails, answers: [answer("reseat_connector", "charges", { askedAtSimTime: ASKED })] });
    expect(evidence(ranking)).toBeUndefined();
  });
});

describe("asking again", () => {
  const id = "put_good_battery_in_bad_slot";
  const ask = (outcome: AskedCheck["outcome"], round = 1): AskedCheck => ({ checkId: id, round, answer: "charges", outcome });
  const ranking = rank({ reading: station({ 3: DEAD }), affectedSlots: [3], answers: [] });
  const next = (asked: AskedCheck[], currentRound = 1) => nextCheck(ranking, ALL_CHECKS, { currentRound, asked })?.id;

  it("asks the same check again once, then never in this case", () => {
    expect(swapFollowUp([ask("conflict")], id)).toBe("ask_again");
    expect(next([ask("conflict")])).toBe(id);
    expect(swapFollowUp([ask("conflict"), ask("conflict")], id)).toBe("use_readings");
    expect(next([ask("conflict"), ask("conflict")])).not.toBe(id);
    const onlyThis = { currentRound: 2, asked: [ask("conflict"), ask("conflict")] };
    expect(nextCheck(ranking, [check(id)], onlyThis)).toBeNull();
  });

  it("does not ask again after a confirmed or unconfirmed answer", () => {
    for (const outcome of ["confirmed", "unconfirmed"] as const) {
      expect(swapFollowUp([ask(outcome)], id)).toBeNull();
      expect(next([ask(outcome)])).not.toBe(id);
      expect(next([ask("conflict"), ask(outcome)])).not.toBe(id);
    }
  });

  it("asks again once with a battery that is not full, sharing the one repeat with conflicts", () => {
    expect(swapFollowUp([ask("battery_full")], id)).toBe("ask_again_not_full");
    expect(next([ask("battery_full")])).toBe(id);
    for (const pair of [["battery_full", "battery_full"], ["conflict", "battery_full"], ["battery_full", "conflict"]] as const) {
      const asked = pair.map((outcome) => ask(outcome));
      expect(swapFollowUp(asked, id)).toBe("use_readings");
      expect(next(asked)).not.toBe(id);
      expect(next(asked, 2)).not.toBe(id);
    }
  });

  it("does not ask to move the suspect battery again when that battery is full", () => {
    const move: AskedCheck = { ...ask("battery_full"), checkId: "move_battery_to_good_slot" };
    expect(swapFollowUp([move], move.checkId)).toBe("use_readings");
    expect(next([move])).not.toBe(move.checkId);
  });

  it("only repeats a check that is still allowed, and counts it towards the limits", () => {
    expect(nextCheck(ranking, [], { currentRound: 1, asked: [ask("conflict")] })).toBeNull();
    const four = [ask("unconfirmed"), ask("unconfirmed"), ask("unconfirmed"), ask("conflict")];
    expect(shouldStop(ranking, ALL_CHECKS, { currentRound: 1, asked: four }).reason).toBe("round_limit");
  });
});
