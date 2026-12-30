import { CAUSE_IDS, type CaseState, type CauseId, type NonClosedCaseState, type StationEvent } from "../types";

/**
 * Every allowed move, from SPEC.md section 5. CLOSED is not a target here:
 * only a `case_closed` event with evidence that stands up can reach it.
 */
export const ALLOWED_MOVES: Readonly<Record<CaseState, readonly NonClosedCaseState[]>> = {
  REPORTED: ["DIAGNOSING", "HAZARD"],
  DIAGNOSING: ["PARTNER_FIX", "WAITING_POWER", "TECHNICIAN", "HAZARD"],
  PARTNER_FIX: ["VERIFYING", "TECHNICIAN", "HAZARD"],
  WAITING_POWER: ["VERIFYING", "TECHNICIAN", "HAZARD"],
  TECHNICIAN: ["VERIFYING", "HAZARD"],
  VERIFYING: ["DIAGNOSING", "HAZARD"],
  HAZARD: ["VERIFYING"],
  CLOSED: ["REOPENED"],
  REOPENED: ["DIAGNOSING", "HAZARD"],
};

type WithoutSeq<T> = T extends unknown ? Omit<T, "seq"> : never;
/** An event ready to append. The event log assigns `seq`. */
export type NewEvent = WithoutSeq<StationEvent>;

/**
 * `case_state_changed` has no field for the cause being acted on, so it is
 * written at the start of `reason`, for example "C4: technician sent".
 */
export function causeReason(causeId: CauseId | null, text: string): string {
  return causeId === null ? text : `${causeId}: ${text}`;
}

export function causeFromReason(reason: string | null): CauseId | null {
  const found = /^(C\d+): /.exec(reason ?? "")?.[1];
  return CAUSE_IDS.find((id) => id === found) ?? null;
}
