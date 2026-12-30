/**
 * How to call diagnosis
 *
 * 1. `rank({ reading, history, affectedSlots, answers, failedFixes })`
 *    - `reading`: the live reading, always, also after batteries were swapped.
 *    - `history`: past readings. It MUST reach back to at least 30 s before the
 *      first swap check was asked, and to the last 3 minutes. If it is shorter,
 *      the slot's symptoms are lost and answers already found to be wrong are
 *      counted again as unconfirmed.
 *    - `answers`: every answer in the case, each with `askedAtSimTime` from its
 *      check_requested event. A swap answer without it is always unconfirmed,
 *      and the live reading is then taken to show the original battery.
 *    - `pendingSwapAskedAt`: set it while a swap check waits for its answer.
 * 2. `shouldStop(ranking, allowed, { currentRound, asked })`: if it says stop, act.
 * 3. Otherwise `nextCheck(...)` with the same arguments gives the check to ask.
 *    `allowed` comes from `allowedChecks` in core/safety.
 * 4. When a swap check is answered, call `confirmInCase` once and store its
 *    `outcome` with that ask in `asked`. Without it nothing is asked again.
 * 5. If the next check is a repeat, `swapFollowUp(asked, id)` says why. For
 *    "ask_again_not_full", tell the partner to use a battery that is not full.
 *
 * The case screen can show `evidence[].confirmation`: outcome, values, reason.
 */
export {
  rank,
  penalise,
  type AnswerObservation,
  type DiagnosedCause,
  type DiagnosisEvidence,
  type DiagnosisInput,
} from "./rank";
export {
  confirmInCase,
  confirmSwapAnswer,
  isSwapCheck,
  type ConfirmSwapInput,
  type SwapCheckId,
  type SwapConfirmation,
  type SwapMeasurement,
  type SwapOutcome,
} from "./confirm";
export {
  nextCheck,
  shouldStop,
  swapFollowUp,
  type AskedCheck,
  type CheckHistory,
  type StopDecision,
  type StopReason,
  type SwapFollowUp,
} from "./next-check";
export { extractFeatures, type Feature, type FeatureInput } from "./features";
export { LIKELIHOODS, PRIORS, isModelledAnswer } from "./likelihoods";
