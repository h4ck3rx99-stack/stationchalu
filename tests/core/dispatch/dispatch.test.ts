import { describe, expect, it } from "vitest";
import { buildJobCard } from "../../../core/dispatch/buildJobCard";
import { choose } from "../../../core/dispatch/choose";
import { needsTechnician, type NeedsTechnicianInput } from "../../../core/dispatch/needsTechnician";
import type { CauseId, CheckRecord, RankedCause, Technician } from "../../../core/types";
import { north, ORIGIN } from "../reroute/helpers";

const cause = (causeId: CauseId, probability = 0.9): RankedCause => ({
  causeId,
  probability,
  evidence: [],
  unknowns: [],
});

const needs = (over: Partial<NeedsTechnicianInput>) => {
  const { needed, reason, detail } = needsTechnician({
    hazardStatus: "none",
    rankedCauses: [cause("C6")],
    checksUsedInRound: 1,
    checksUsedInCase: 1,
    usefulCheckRemains: true,
    verificationFailedAfterPartnerFix: false,
    partnerRequested: false,
    ...over,
  });
  expect(detail.length).toBeGreaterThan(0);
  return [needed, reason];
};

describe("needsTechnician", () => {
  it("is true with a reason for each trigger", () => {
    expect(needs({ hazardStatus: "active" })).toEqual([true, "hazard"]);
    expect(needs({ partnerRequested: true })).toEqual([true, "partner_requested"]);
    expect(needs({ verificationFailedAfterPartnerFix: true })).toEqual([true, "failed_verification"]);
    expect(needs({ checksUsedInCase: 6 })).toEqual([true, "checks_used_up"]);
    expect(needs({ rankedCauses: [], usefulCheckRemains: false })).toEqual([true, "checks_used_up"]);
  });

  it.each(["C0", "C2", "C3", "C4", "C9", "C10"] as const)("sends one for %s", (id) => {
    expect(needs({ rankedCauses: [cause(id)] })).toEqual([true, "partner_cannot_fix"]);
  });

  it.each(["C5", "C6", "C7", "C8"] as const)("lets the partner try first for %s", (id) => {
    expect(needs({ rankedCauses: [cause(id)] })).toEqual([false, "not_needed_yet"]);
  });

  it("does not act on an unsure ranking until the checks stop", () => {
    const rankedCauses = [cause("C6", 0.3), cause("C4", 0.5)];
    expect(needs({ rankedCauses })).toEqual([false, "not_needed_yet"]);
    expect(needs({ rankedCauses, checksUsedInRound: 4 })).toEqual([true, "partner_cannot_fix"]);
    expect(needs({ rankedCauses, usefulCheckRemains: false })).toEqual([true, "partner_cannot_fix"]);
  });

  it("waits for power on C1, unless there is a hazard or a partner request", () => {
    const c1 = { rankedCauses: [cause("C1")] };
    expect(needs(c1)).toEqual([false, "wait_for_power"]);
    expect(needs({ ...c1, checksUsedInRound: 4, checksUsedInCase: 6, usefulCheckRemains: false })).toEqual([
      false,
      "wait_for_power",
    ]);
    expect(needs({ ...c1, hazardStatus: "active" })).toEqual([true, "hazard"]);
    expect(needs({ ...c1, partnerRequested: true })).toEqual([true, "partner_requested"]);
  });
});

describe("C1 at the 0.5 limit", () => {
  const checksGone = { checksUsedInRound: 4, checksUsedInCase: 6, usefulCheckRemains: false };

  it("sends nobody at 0.5", () => {
    const rankedCauses = [cause("C1", 0.5), cause("C4", 0.5)];
    expect(needs({ rankedCauses, ...checksGone })).toEqual([false, "wait_for_power"]);
    expect(needs({ rankedCauses, verificationFailedAfterPartnerFix: true })).toEqual([false, "wait_for_power"]);
  });

  it("sends a technician at 0.49 once checks are used up or verification failed", () => {
    const rankedCauses = [cause("C1", 0.49), cause("C4", 0.3)];
    expect(needs({ rankedCauses })).toEqual([false, "not_needed_yet"]);
    expect(needs({ rankedCauses, ...checksGone })).toEqual([true, "checks_used_up"]);
    expect(needs({ rankedCauses, checksUsedInRound: 4 })).toEqual([true, "checks_used_up"]);
    expect(needs({ rankedCauses, usefulCheckRemains: false })).toEqual([true, "checks_used_up"]);
    expect(needs({ rankedCauses, verificationFailedAfterPartnerFix: true })).toEqual([true, "failed_verification"]);
  });
});

const technician = (id: string, over: Partial<Technician> = {}): Technician => ({
  id,
  name: id,
  location: ORIGIN,
  skills: ["charger"],
  vanParts: ["charger_module"],
  available: true,
  ...over,
});

const pick = (technicians: readonly Technician[], hazard = false, causes = [cause("C4")]) =>
  choose({ technicians, causes, station: { location: ORIGIN }, hazard });

const order = (...args: Parameters<typeof pick>) => pick(...args).ranked.map((r) => r.technician.id);

describe("choose", () => {
  const team = [
    technician("wrong-skill", { skills: ["network"] }),
    technician("generalist", { skills: ["general"] }),
    technician("near-no-part", { location: north(1), vanParts: [] }),
    technician("far-with-part", { location: north(8) }),
    technician("farther-with-part", { location: north(9) }),
  ];

  it("ranks by skill, then part, then travel time", () => {
    expect(order(team)).toEqual([
      "far-with-part",
      "farther-with-part",
      "near-no-part",
      "generalist",
      "wrong-skill",
    ]);
    const result = pick(team);
    expect(result.status === "chosen" && result.technician.id).toBe("far-with-part");
    expect(result.ranked[0].reasons).toEqual([
      "Has the charger skill",
      "Has the likely part in the van (charger_module)",
      "About 25 min away",
    ]);
  });

  it("puts travel time right after skill in a hazard", () => {
    expect(order(team, true).slice(0, 3)).toEqual(["near-no-part", "far-with-part", "farther-with-part"]);
    const tied = [technician("a", { vanParts: [] }), technician("b")];
    expect(order(tied, true)).toEqual(["b", "a"]);
  });

  it("uses the most likely cause and ignores parts when the cause is unknown", () => {
    const network = technician("net", { skills: ["network"], vanParts: ["router"] });
    expect(order([technician("a"), network], false, [cause("C4", 0.2), cause("C10", 0.7)])[0]).toBe("net");
    const unknown = pick([technician("a")], false, []);
    expect(unknown.ranked[0]).toMatchObject({ skillMatch: "none", hasLikelyPart: null });
    expect(unknown.ranked[0].reasons).toContain("Likely part is not known");
  });

  it("breaks ties by id and skips unavailable technicians", () => {
    expect(order([technician("b"), technician("a"), technician("0", { available: false })])).toEqual(["a", "b"]);
  });

  it("says clearly when nobody is available", () => {
    for (const technicians of [[], [technician("a", { available: false })]]) {
      const result = pick(technicians);
      expect(result).toMatchObject({ status: "nobody_available", ranked: [] });
      expect(result.status === "nobody_available" && result.reason).toMatch(/^Nobody available/);
    }
  });
});

describe("buildJobCard", () => {
  const base = {
    id: "job-1",
    caseId: "case-1",
    stationId: "s1",
    technicianId: "t1",
    now: 5000,
    affectedSlots: [3],
    readings: null,
    hazardActive: false,
  } as const;

  it("carries ranked causes, checks with answers, readings and the suggested part", () => {
    const checks: CheckRecord[] = [
      { checkId: "look_slot_light", slot: 3, answer: "not_sure", detail: null, answeredAtSimTime: 4000 },
    ];
    const causes = [cause("C6", 0.1), cause("C4", 0.85)];
    const card = buildJobCard({ ...base, causes, checks });
    expect(card).toMatchObject({
      id: "job-1",
      status: "assigned",
      createdAtSimTime: 5000,
      affectedSlots: [3],
      checksDone: checks,
      readings: null,
      suggestedPart: "charger_module",
      hazardActive: false,
    });
    expect(card.rankedCauses.map((c) => c.causeId)).toEqual(["C4", "C6"]);
    expect(causes[0].causeId).toBe("C6");
  });

  it("does not invent a part when the cause is unknown", () => {
    expect(buildJobCard({ ...base, causes: [], checks: [] }).suggestedPart).toBeNull();
    expect(buildJobCard({ ...base, causes: [cause("C0")], checks: [] }).suggestedPart).toBeNull();
  });
});
