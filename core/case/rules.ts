import { isSwapCheck } from "../diagnose/confirm";
import { CAUSE_IDS, type CaseState, type CauseId, type CheckId, type NonClosedCaseState, type StationEvent } from "../types";

/**
 * Every allowed move, from SPEC.md section 5. CLOSED is not a target here:
 * only a `case_closed` event with evidence that stands up can reach it.
 */
export const ALLOWED_MOVES: Readonly<Record<CaseState, readonly NonClosedCaseState[]>> = {
  REPORTED: ["DIAGNOSING", "HAZARD"],
  DIAGNOSING: ["PARTNER_FIX", "WAITING_POWER", "TECHNICIAN", "HAZARD"],
  PARTNER_FIX: ["WAITING_POWER", "VERIFYING", "TECHNICIAN", "HAZARD"],
  WAITING_POWER: ["DIAGNOSING", "VERIFYING", "TECHNICIAN", "HAZARD"],
  TECHNICIAN: ["VERIFYING", "HAZARD"],
  VERIFYING: ["DIAGNOSING", "WAITING_POWER", "TECHNICIAN", "HAZARD"],
  HAZARD: ["VERIFYING"],
  CLOSED: ["REOPENED"],
  REOPENED: ["DIAGNOSING", "HAZARD"],
};

type WithoutSeq<T> = T extends unknown ? Omit<T, "seq"> : never;
/** An event ready to append. The event log assigns `seq`. */
export type NewEvent = WithoutSeq<StationEvent>;

/**
 * Why a check may not be asked again in a round it was already asked in, or
 * null if it may. Only the two battery swaps can be repeated, once each per case.
 * `check_requested` has no field for a repeat: in the log, a repeat is a second
 * request for the same check with the same `round`.
 */
export function repeatProblem(
  checkId: CheckId,
  asked: readonly { readonly checkId: CheckId; readonly repeat: boolean }[],
): string | null {
  if (!isSwapCheck(checkId)) return "This check was already asked in this round.";
  return asked.some((check) => check.checkId === checkId && check.repeat)
    ? "This check was already repeated once in this case."
    : null;
}

/**
 * Starts the `reason` of a move back to diagnosis when the readings could not
 * show whether a fix worked. Such a move blames no cause.
 */
export const CANNOT_VERIFY = "Cannot verify:";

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
