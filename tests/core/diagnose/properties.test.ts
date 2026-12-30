import { expect, it } from "vitest";
import {
  CAUSE_IDS, CHECK_IDS, SLOT_NUMBERS, SLOT_STATUSES,
  type SlotNumber, type StationReading,
} from "../../../core/types";
import { LIKELIHOODS, nextCheck, penalise, rank, shouldStop, type DiagnosisInput } from "../../../core/diagnose";
import { ALL_CHECKS, NOW, answer, station } from "./helpers";

/** Small seeded generator (mulberry32), so a failure can be repeated. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInput(next: () => number): DiagnosisInput {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const some = <T,>(list: readonly T[]): T[] => list.filter(() => next() < 0.3);
  const number = (max: number) => pick([null, 0, NaN, -5, next() * max, next() * max, next() * max]);
  const seen = () => pick([null, NOW, NOW, NOW - 90_000]);
  const reading = (readAt: number): StationReading =>
    station(
      Object.fromEntries(SLOT_NUMBERS.map((n) => [n, {
        voltage: number(60), current: number(15), soc: number(100), batteryTemp: number(90),
        chargerTemp: number(110), status: pick([null, ...SLOT_STATUSES]),
        errorCode: pick([null, "none", "E1"]), lastSeen: seen(),
        battery: pick([null, { id: "b", soc: number(100), inTest: false }]),
      }])),
      { readAt, lastSeen: seen(), supplyVoltage: number(300), supplyPresent: pick([null, true, false]), networkUp: pick([null, true, false]) },
    );
  return {
    reading: pick([null, reading(NOW), reading(NOW), reading(NOW)]),
    history: [reading(NOW - 20_000), reading(NOW - 10_000)],
    affectedSlots: some<SlotNumber>(SLOT_NUMBERS),
    answers: some([...CHECK_IDS, ...CHECK_IDS]).map((id) =>
      answer(id, pick(["not_sure", "unheard_of", ...Object.keys(LIKELIHOODS[id])]), { observedAtSimTime: NOW - Math.floor(next() * 5), askedAtSimTime: pick([undefined, NOW - 25_000, NOW - 15_000]) }),
    ),
    failedFixes: some([...CAUSE_IDS, ...CAUSE_IDS]),
  };
}

// 2,000 inputs in 8 parts, each with its own seed, so a busy machine does not hit the time limit.
it.each([1, 2, 3, 4, 5, 6, 7, 8])("keeps every ranking valid on 250 random inputs, part %s", (part) => {
  const next = random(20261231 + part);
  for (let run = 0; run < 250; run += 1) {
    const input = randomInput(next);
    const ranking = rank(input);
    for (const result of [ranking, penalise(ranking, CAUSE_IDS[run % CAUSE_IDS.length])]) {
      const sum = result.reduce((total, cause) => total + cause.probability, 0);
      const valid =
        new Set(result.map((c) => c.causeId)).size === CAUSE_IDS.length &&
        Math.abs(sum - 1) < 1e-9 &&
        result.every((c) => c.probability > 0 && c.probability < 1) &&
        result.every((c, i) => i === 0 || result[i - 1].probability >= c.probability - 1e-11) &&
        result.find((c) => c.causeId === "C0")!.probability >= 0.02 - 1e-12 &&
        result.every((c) => c.evidence.every((e) => Number.isFinite(e.likelihoodRatio) && e.likelihoodRatio! > 0));
      expect(valid, `run ${run}: ${JSON.stringify(input)}`).toBe(true);
    }
    expect(rank({ ...input, answers: [...input.answers].reverse(), history: [...(input.history ?? [])].reverse() })).toEqual(ranking);

    const history = { currentRound: 1, asked: [] };
    const allowed = ALL_CHECKS.filter(() => next() < 0.5);
    const chosen = nextCheck(ranking, allowed, history);
    expect(chosen === null || allowed.includes(chosen)).toBe(true);
    const stop = shouldStop(ranking, allowed, history);
    expect(stop.stop).toBe(ranking[0].probability >= 0.8 || chosen === null);
  }
});
