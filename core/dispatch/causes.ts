import type { CauseId, PartId, RankedCause, TechnicianSkill } from "../types";

export interface CauseDispatchInfo {
  readonly skill: TechnicianSkill;
  /** Likely part; "none" = no part needed, null = we cannot say. */
  readonly part: PartId | null;
  /** Can the partner fix it using only the approved checks? */
  readonly partnerCanFix: boolean;
}

/** Our assumptions, in one table so they can be reviewed. */
export const CAUSE_DISPATCH: Readonly<Record<CauseId, CauseDispatchInfo>> = {
  // Something else: nothing approved fixes an unknown cause.
  C0: { skill: "general", part: null, partnerCanFix: false },
  // Area power cut: nobody on site can fix it. needsTechnician waits for power instead.
  C1: { skill: "electrical", part: "none", partnerCanFix: false },
  // Supply tripped: resetting a breaker is never allowed for a partner.
  C2: { skill: "electrical", part: "supply_unit", partnerCanFix: false },
  C3: { skill: "electrical", part: "supply_unit", partnerCanFix: false },
  C4: { skill: "charger", part: "charger_module", partnerCanFix: false },
  // Clearing the vents is an approved check.
  C5: { skill: "charger", part: "charger_module", partnerCanFix: true },
  // Reseating the connector is an approved check.
  C6: { skill: "charger", part: "connector", partnerCanFix: true },
  // C7 and C8: the partner moves the bad battery out and uses a good one.
  C7: { skill: "battery", part: "battery", partnerCanFix: true },
  C8: { skill: "battery", part: "battery", partnerCanFix: true },
  // Battery overheating: a hot battery must not be handled.
  C9: { skill: "battery", part: "battery", partnerCanFix: false },
  // Offline: the partner may only look at the router light.
  C10: { skill: "network", part: "router", partnerCanFix: false },
};

/** Highest probability first, without changing the input. Ties keep their order. */
export function sortCauses(causes: readonly RankedCause[]): readonly RankedCause[] {
  return [...causes].sort((a, b) => b.probability - a.probability);
}

/** Skill and part for the most likely cause; an empty ranking counts as C0. */
export function dispatchInfo(causes: readonly RankedCause[]): CauseDispatchInfo {
  return CAUSE_DISPATCH[sortCauses(causes)[0]?.causeId ?? "C0"];
}
