/**
 * A wait for power without readings. A power cut often takes the router down
 * too, so silence proves nothing: the partner is asked whether the power is
 * back, and only when nobody answers does a technician go and look.
 */
import { stateChanges } from "./diagnosis";
import type { CaseView } from "../../core/case";
import type { PowerAnswer } from "../../core/safety";
import type { NewLogEvent, PowerQuestionAskedEvent, PowerQuestionClosedEvent } from "./events";
import type { World } from "./world";

/** After this long without readings the partner is asked, and asked again after each "No". Simulated time. */
export const ASK_AFTER_SILENCE_MS = 10 * 60_000;
/**
 * Our assumption: time enough to hear the phone, look outside and answer. Real
 * time, so that a fast clock does not shorten it.
 */
export const POWER_ANSWER_REAL_MS = 60_000;
/** Our assumption: how long a station needs to come back once it has power. Simulated time. */
export const STATION_START_MS = 2 * 60_000;
/** This many messages in a row without an answer, and a technician goes. */
const MAX_UNANSWERED = 2;

interface PowerTalk {
  /** The question that waits for its answer, or null. */
  readonly open: PowerQuestionAskedEvent | null;
  /** What became of the earlier ones in this wait, oldest first. */
  readonly closed: readonly PowerQuestionClosedEvent[];
}

/** Everything asked since the present wait for power began. */
function talk(world: World, view: CaseView): PowerTalk {
  const began = stateChanges(view).findLast((change) => change.to === "WAITING_POWER")?.seq;
  if (view.state !== "WAITING_POWER" || began === undefined) return { open: null, closed: [] };
  let open: PowerQuestionAskedEvent | null = null;
  const closed: PowerQuestionClosedEvent[] = [];
  for (const event of world.events) {
    if (event.seq <= began || !("caseId" in event) || event.caseId !== view.caseId) continue;
    if (event.type === "power_question_asked") open = event;
    if (event.type === "power_question_closed") {
      closed.push(event);
      open = null;
    }
  }
  return { open, closed };
}

export function openPowerQuestion(world: World, view: CaseView): PowerQuestionAskedEvent | null {
  return talk(world, view).open;
}

/** The partner said that the power is back, and nothing has been heard from the station since. */
export async function saidPowerIsBack(world: World, view: CaseView): Promise<boolean> {
  const last = talk(world, view).closed.findLast((each) => each.outcome !== "withdrawn");
  return last?.outcome === "yes" && ((await world.reading()).lastSeen ?? -Infinity) <= last.simTime;
}

export function closeQuestion(
  world: World,
  view: CaseView,
  outcome: PowerAnswer | "unanswered" | "withdrawn",
): NewLogEvent {
  const answered = outcome !== "unanswered" && outcome !== "withdrawn";
  return {
    type: "power_question_closed", simTime: world.now, sessionId: world.sessionId,
    actor: answered ? "partner" : "system", caseId: view.caseId, outcome,
  };
}

export type PowerStep =
  | { readonly type: "wait" }
  | { readonly type: "log"; readonly event: NewLogEvent }
  /** The partner says that the power is back, but the station stays silent. */
  | { readonly type: "diagnose" }
  /** Nobody answers. */
  | { readonly type: "send" };

/** What a case in WAITING_POWER needs now. `paused`: there may be a danger at the station, which comes first. */
export async function powerStep(world: World, view: CaseView, paused: boolean): Promise<PowerStep> {
  const { open, closed } = talk(world, view);
  const lastSeen = (await world.reading()).lastSeen ?? -Infinity;
  if (open !== null) {
    // New readings decide by themselves, whatever they show.
    if (paused || lastSeen > open.simTime) return { type: "log", event: closeQuestion(world, view, "withdrawn") };
    if (world.serverNow < open.deadlineServerTime) return { type: "wait" };
    return { type: "log", event: closeQuestion(world, view, "unanswered") };
  }
  if (paused) return { type: "wait" };

  if (await saidPowerIsBack(world, view)) {
    const said = closed.findLast((each) => each.outcome === "yes")?.simTime ?? world.now;
    return world.now - said >= STATION_START_MS ? { type: "diagnose" } : { type: "wait" };
  }
  const answeredAt = closed.findLastIndex((each) => each.outcome !== "unanswered");
  const unanswered = closed.slice(answeredAt + 1).filter((each) => each.simTime >= lastSeen).length;
  if (unanswered >= MAX_UNANSWERED) return { type: "send" };

  const began = stateChanges(view).at(-1)?.simTime ?? world.now;
  const answers = closed.filter((each) => each.actor === "partner").map((each) => each.simTime);
  const quietSince = Math.max(lastSeen, began, ...answers);
  // The second message follows the first at once: the partner has had the whole window already.
  if (unanswered === 0 && world.now - quietSince < ASK_AFTER_SILENCE_MS) return { type: "wait" };
  return {
    type: "log",
    event: {
      type: "power_question_asked", simTime: world.now, sessionId: world.sessionId, actor: "system",
      caseId: view.caseId, deadlineServerTime: world.serverNow + POWER_ANSWER_REAL_MS,
    },
  };
}
