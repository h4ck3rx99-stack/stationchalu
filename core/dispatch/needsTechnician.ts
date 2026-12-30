import {
  MAX_CHECKS_PER_CASE,
  MAX_CHECKS_PER_ROUND,
  TOP_CAUSE_THRESHOLD,
  type HazardStatus,
  type RankedCause,
} from "../types";
import { CAUSE_DISPATCH, sortCauses } from "./causes";

/**
 * Our assumption: we wait for power only when an area power cut (C1) is at
 * least as likely as everything else together. A weaker C1 must not stop a
 * technician from being sent.
 */
export const C1_WAIT_MIN_PROBABILITY = 0.5;

export interface NeedsTechnicianInput {
  readonly hazardStatus: HazardStatus;
  readonly rankedCauses: readonly RankedCause[];
  readonly checksUsedInRound: number;
  readonly checksUsedInCase: number;
  /** False when no allowed check would teach us anything more. */
  readonly usefulCheckRemains: boolean;
  /** The gate failed after the partner tried a fix. */
  readonly verificationFailedAfterPartnerFix: boolean;
  readonly partnerRequested: boolean;
}

export type TechnicianNeededReason =
  | "hazard"
  | "partner_requested"
  | "failed_verification"
  | "partner_cannot_fix"
  | "checks_used_up";

export type NeedsTechnicianResult =
  | { readonly needed: true; readonly reason: TechnicianNeededReason; readonly detail: string }
  | {
      readonly needed: false;
      readonly reason: "wait_for_power" | "not_needed_yet";
      readonly detail: string;
    };

/** Reasons are checked in order; the first that applies is reported. */
export function needsTechnician(input: NeedsTechnicianInput): NeedsTechnicianResult {
  if (input.hazardStatus === "active") {
    return { needed: true, reason: "hazard", detail: "A hazard is active at the station." };
  }
  if (input.partnerRequested) {
    return { needed: true, reason: "partner_requested", detail: "The partner asked for a technician." };
  }

  const top = sortCauses(input.rankedCauses)[0];
  if (top?.causeId === "C1" && top.probability >= C1_WAIT_MIN_PROBABILITY) {
    return {
      needed: false,
      reason: "wait_for_power",
      detail: "The most likely cause is an area power cut. Watch for power to return.",
    };
  }
  if (input.verificationFailedAfterPartnerFix) {
    return {
      needed: true,
      reason: "failed_verification",
      detail: "The station still failed verification after the partner's fix.",
    };
  }

  const diagnosisDone =
    !input.usefulCheckRemains ||
    input.checksUsedInRound >= MAX_CHECKS_PER_ROUND ||
    input.checksUsedInCase >= MAX_CHECKS_PER_CASE ||
    (top !== undefined && top.probability >= TOP_CAUSE_THRESHOLD);
  const weakC1 = top?.causeId === "C1";
  if (diagnosisDone && top !== undefined && !weakC1 && !CAUSE_DISPATCH[top.causeId].partnerCanFix) {
    return {
      needed: true,
      reason: "partner_cannot_fix",
      detail: `The partner cannot fix the most likely cause (${top.causeId}) with approved checks.`,
    };
  }
  if (
    input.checksUsedInCase >= MAX_CHECKS_PER_CASE ||
    (diagnosisDone && (top === undefined || weakC1))
  ) {
    return {
      needed: true,
      reason: "checks_used_up",
      detail: `The checks are used up (${input.checksUsedInCase} in this case) without a clear fix.`,
    };
  }
  return {
    needed: false,
    reason: "not_needed_yet",
    detail: "The partner can continue with approved checks.",
  };
}
