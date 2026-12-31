/**
 * Waiting for an answer that nothing else can replace. A power cut often takes
 * the router down too, so silence proves nothing: the partner is asked whether
 * the power is back. A trip at the station looks just like a power cut, with
 * readings and without, so after a "No" the partner is also asked whether the
 * neighbours have power. When nobody answers, a technician goes and looks. When
 * the partner cannot tell, a person at operations decides. A check that nothing
 * but its answer can move on gets the same two messages.
 */
import type { CaseView } from "../../core/case";
import type { PowerAnswer } from "../../core/safety";
import { pendingCheck, powerBack, saidOfNeighbours, stateChanges, stationPaused } from "./diagnosis";
import type { LogEvent, NewLogEvent, PowerQuestionAskedEvent, PowerQuestionClosedEvent, PowerTopic } from "./events";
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
/** This many times "not sure" about the neighbours, and operations have to decide. */
const MAX_UNSURE = 2;
/**
 * Our assumption: for this long "the neighbours are dark too" is believed. The
 * area may come back while the station does not, so then it is asked again.
 * Simulated time.
 */
const DARK_BELIEVED_MS = 30 * 60_000;
/** Taps closer together than this are written down once, so that they cannot fill the log. */
const SEEN_EVERY_MS = 10_000;

export interface OpenQuestion {
  readonly asked: PowerQuestionAskedEvent;
  /** Later than when it was asked if the partner did something meanwhile. */
  readonly deadlineServerTime: number;
}

interface PowerTalk {
  /** The question that waits for its answer, or null. */
  readonly open: OpenQuestion | null;
  /** What became of the earlier ones in this wait, oldest first. */
  readonly closed: readonly PowerQuestionClosedEvent[];
  /** The partner's last answer, with the reason why it was asked. */
  readonly last: { readonly answer: PowerQuestionClosedEvent; readonly why: PowerQuestionAskedEvent["why"] } | null;
  /** The messages in a row that stayed without an answer, up to now. */
  readonly unanswered: readonly { readonly simTime: number; readonly byReadings: boolean }[];
}

/**
 * True for a question that any new reading answers. No reading says anything
 * about the neighbours, and the others were asked in spite of readings.
 */
const byReadings = (asked: PowerQuestionAskedEvent): boolean => asked.why === "silent" && asked.about !== "neighbours";

const NO_TALK: PowerTalk = { open: null, closed: [], last: null, unanswered: [] };

function eventsSince(world: World, view: CaseView, seq: number): LogEvent[] {
  return world.events.filter((event) => event.seq > seq && "caseId" in event && event.caseId === view.caseId);
}

/** Everything asked since the present wait for power began. */
function talk(world: World, view: CaseView): PowerTalk {
  const began = stateChanges(view).findLast((change) => change.to === "WAITING_POWER")?.seq;
  if (view.state !== "WAITING_POWER" || began === undefined) return NO_TALK;
  return world.once(`power ${view.caseId}`, () => {
    let open: OpenQuestion | null = null;
    let last: PowerTalk["last"] = null;
    let unanswered: PowerTalk["unanswered"] = [];
    const closed: PowerQuestionClosedEvent[] = [];
    for (const event of eventsSince(world, view, began)) {
      if (event.type === "power_question_asked") open = { asked: event, deadlineServerTime: event.deadlineServerTime };
      if (event.type === "partner_seen") {
        unanswered = [];
        if (open !== null) open = { ...open, deadlineServerTime: event.deadlineServerTime };
      }
      if (event.type === "message_shown_again" && open !== null) open = { ...open, deadlineServerTime: event.deadlineServerTime };
      if (event.type === "power_question_closed") {
        closed.push(event);
        const why = open?.asked.why ?? "silent";
        if (event.actor === "partner") last = { answer: event, why };
        const counted = { simTime: event.simTime, byReadings: open === null || byReadings(open.asked) };
        unanswered = event.outcome === "unanswered" ? [...unanswered, counted] : [];
        open = null;
      }
    }
    return { open, closed, last, unanswered };
  });
}

export function openPowerQuestion(world: World, view: CaseView): OpenQuestion | null {
  return talk(world, view).open;
}

/** The partner's last word is that the power is back, and no reading since has said otherwise. */
export async function saidPowerIsBack(world: World, view: CaseView): Promise<boolean> {
  const { last } = talk(world, view);
  if (last?.answer.outcome !== "yes" || last.answer.about === "neighbours") return false;
  // Asked in spite of readings that show no supply, so more of the same says nothing new.
  return last.why === "unconfirmed" || ((await world.reading()).lastSeen ?? -Infinity) <= last.answer.simTime;
}

/** What the open question is about. */
export function topic(open: OpenQuestion): PowerTopic {
  return open.asked.about ?? "power";
}

/** Closes the question that is open now. */
export function closeQuestion(
  world: World,
  view: CaseView,
  outcome: PowerAnswer | "unanswered" | "withdrawn",
  text: string | null = null,
): NewLogEvent {
  const answered = outcome !== "unanswered" && outcome !== "withdrawn";
  const open = openPowerQuestion(world, view);
  return {
    type: "power_question_closed", simTime: world.now, sessionId: world.sessionId,
    actor: answered ? "partner" : "system", caseId: view.caseId, outcome, text,
    about: open === null ? "power" : topic(open),
  };
}

export type PowerStep =
  | { readonly type: "wait" }
  | { readonly type: "log"; readonly event: NewLogEvent }
  /** The power is said to be back, but the station is not. */
  | { readonly type: "diagnose"; readonly reason: string }
  /** The fault is at the station, or nobody answers. */
  | { readonly type: "send"; readonly reason: string };

const WAIT: PowerStep = { type: "wait" };

interface NeighbourWord {
  /** The last clear answer, and when it was given. */
  readonly last: { readonly lit: boolean; readonly at: number } | null;
  /** When the partner was not sure, since the last clear answer. */
  readonly unsureAt: readonly number[];
}

/** What the partner said about power at the neighbours in this case, since the supply went. */
async function neighbours(world: World, view: CaseView): Promise<NeighbourWord> {
  let last: NeighbourWord["last"] = null;
  let unsureAt: readonly number[] = [];
  for (const { answer, observedAtSimTime: at } of await saidOfNeighbours(world, view)) {
    if (answer === "not_sure") unsureAt = [...unsureAt, at];
    else {
      unsureAt = [];
      last = { lit: answer === "yes", at };
    }
  }
  return { last, unsureAt };
}

/**
 * Since when a person at operations has to decide, or null. The partner was
 * twice not sure whether the neighbours have power. Nobody is sent for that
 * alone, the partner is still asked, and a clear answer ends it.
 */
export async function needsDecisionSince(world: World, view: CaseView): Promise<number | null> {
  if (view.state !== "WAITING_POWER") return null;
  return (await neighbours(world, view)).unsureAt[MAX_UNSURE - 1] ?? null;
}

/** What a case in WAITING_POWER needs now. `paused`: there may be a danger at the station, which comes first. */
export async function powerStep(world: World, view: CaseView, paused: boolean): Promise<PowerStep> {
  const { open, closed, last, unanswered } = talk(world, view);
  const { lastSeen, supplyPresent } = await world.reading();
  const heard = lastSeen ?? -Infinity;
  const log = (event: NewLogEvent): PowerStep => ({ type: "log", event });
  if (open !== null) {
    // New readings decide by themselves, whatever they show.
    const decided = byReadings(open.asked) ? heard > open.asked.simTime : supplyPresent === true;
    if (paused || decided) return log(closeQuestion(world, view, "withdrawn"));
    return world.serverNow < open.deadlineServerTime ? WAIT : log(closeQuestion(world, view, "unanswered"));
  }
  if (paused) return WAIT;

  const missing = supplyPresent === null ? "sends no readings" : "has no supply";
  if (await saidPowerIsBack(world, view)) {
    const said = last?.answer.simTime ?? world.now;
    if (world.now - said < STATION_START_MS) return WAIT;
    return { type: "diagnose", reason: `The partner says the power is back, but the station still ${missing}.` };
  }
  // What counts is the last question that ran its course. One that a danger took away is asked again.
  const previous = closed.findLast((each) => each.outcome !== "withdrawn");
  const saidNo = previous?.actor === "partner" && previous.about !== "neighbours" && previous.outcome !== "yes";
  const known = await neighbours(world, view);
  const believed = known.last !== null && saidNo && previous.simTime - known.last.at < DARK_BELIEVED_MS;
  if ((last?.answer.about === "neighbours" && last.answer.outcome === "yes") || (believed && known.last?.lit)) {
    return { type: "send", reason: `The neighbours have power, but the station still ${missing}.` };
  }
  // Readings that came after a silent message answered it. They cannot tell a trip from a power cut.
  const ignored = unanswered.filter((each) => !each.byReadings || each.simTime >= heard).length;
  if (ignored >= MAX_UNANSWERED) {
    return { type: "send", reason: `${supplyPresent === null ? "No readings, and no" : "No"} answer to 2 messages about the power.` };
  }

  const ask = (about: PowerTopic): PowerStep =>
    log({
      type: "power_question_asked", simTime: world.now, sessionId: world.sessionId, actor: "system", caseId: view.caseId,
      deadlineServerTime: world.serverNow + POWER_ANSWER_REAL_MS, why: supplyPresent === null ? "silent" : "unconfirmed", about,
    });
  // The second message follows the first at once: the partner has had the whole window already.
  if (ignored > 0) return ask(previous?.about ?? "power");
  // Whoever says that there is no power may mean the station, and only the neighbours can tell.
  if (saidNo && !believed) return ask("neighbours");

  const began = stateChanges(view).at(-1)?.simTime ?? world.now;
  // Without readings, the 10 minutes begin with the last one, and a question that was taken back does not count.
  const asked = supplyPresent === false ? closed : closed.filter((each) => each.actor === "partner");
  const quietSince = Math.max(began, supplyPresent === false ? began : heard, ...asked.map((each) => each.simTime));
  if (world.now - quietSince < ASK_AFTER_SILENCE_MS) return WAIT;
  // Not sure once: that is asked again. After the second time the power comes first, as always.
  const unsure = known.unsureAt.length;
  return ask(unsure > 0 && unsure < MAX_UNSURE ? "neighbours" : "power");
}

interface CheckTalk {
  readonly message: number;
  readonly deadlineServerTime: number;
}

/** The messages about the check that is open now, in the present silence. Null if there are none. */
function checkTalk(world: World, view: CaseView, heard: number): CheckTalk | null {
  const asked = view.timeline.findLast(({ event, accepted }) => accepted && event.type === "check_requested")?.event.seq ?? 0;
  let found: CheckTalk | null = null;
  for (const event of eventsSince(world, view, asked)) {
    if (event.simTime < heard) continue;
    if (event.type === "check_message") found = { message: event.message, deadlineServerTime: event.deadlineServerTime };
    if (event.type === "message_shown_again" && found !== null) found = { ...found, deadlineServerTime: event.deadlineServerTime };
    if (event.type === "partner_seen" && found !== null) found = { message: 1, deadlineServerTime: event.deadlineServerTime };
  }
  return found;
}

/**
 * An unanswered check that nothing but its answer can move on: the power is said
 * to be back and no reading comes, or there has been no known supply since the
 * check was asked 10 minutes ago.
 */
async function checkInSilence(world: World, view: CaseView): Promise<{ readonly talk: CheckTalk | null } | null> {
  if (pendingCheck(view) === null || view.hazardStatus === "asking") return null;
  const { lastSeen, supplyPresent } = await world.reading();
  if (supplyPresent === true) return null;
  const heard = lastSeen ?? -Infinity;
  const back = powerBack(world, view);
  const saidBack = back !== null && !(heard > back.simTime && world.now - heard < ASK_AFTER_SILENCE_MS);
  const askedAt = view.timeline.findLast(({ event, accepted }) => accepted && event.type === "check_requested")?.event.simTime ?? world.now;
  if (!saidBack && world.now - askedAt < ASK_AFTER_SILENCE_MS) return null;
  // Readings without supply do not answer the check, so they do not start the count again.
  return { talk: checkTalk(world, view, supplyPresent === false ? -Infinity : heard) };
}

/** The rule of two messages for such a check. */
export async function checkStep(world: World, view: CaseView): Promise<PowerStep> {
  const open = await checkInSilence(world, view);
  if (open === null || (open.talk !== null && world.serverNow < open.talk.deadlineServerTime)) return WAIT;
  if (open.talk !== null && open.talk.message >= MAX_UNANSWERED) {
    const missing = (await world.reading()).supplyPresent === null ? "readings" : "supply";
    return { type: "send", reason: `no ${missing}, and no answer to 2 messages about the check.` };
  }
  return {
    type: "log",
    event: {
      type: "check_message", simTime: world.now, sessionId: world.sessionId, actor: "system", caseId: view.caseId,
      message: open.talk === null ? 1 : 2, deadlineServerTime: world.serverNow + POWER_ANSWER_REAL_MS,
    },
  };
}

/** Server time at which this case stops waiting for the partner, or null if it does not wait like that. */
export function replyDeadline(world: World, view: CaseView): number | null {
  const open = openPowerQuestion(world, view);
  if (open !== null) return open.deadlineServerTime;
  return pendingCheck(view) === null ? null : (checkTalk(world, view, -Infinity)?.deadlineServerTime ?? null);
}

/** What only somebody with the phone does, whether or not it is accepted. */
const BY_THE_PARTNER: ReadonlySet<string> = new Set([
  "report", "answer_check", "answer_hazard_question", "answer_power_question", "say_fixed", "request_technician", "place_battery",
]);

/** Any message or tap shows that the partner is there: the count starts again, and what is open stays open. */
export async function partnerSeen(world: World, commandType: string): Promise<void> {
  if (!BY_THE_PARTNER.has(commandType) || stationPaused(world)) return;
  for (const view of world.openCases) {
    const power = talk(world, view);
    const check = (await checkInSilence(world, view))?.talk ?? null;
    const deadline = power.open?.deadlineServerTime ?? check?.deadlineServerTime;
    if (deadline === undefined) continue;
    const counted = power.unanswered.length > 0 || (check?.message ?? 1) > 1;
    const renewed = world.serverNow + POWER_ANSWER_REAL_MS;
    if (!counted && renewed - deadline < SEEN_EVERY_MS) continue;
    world.append([
      { type: "partner_seen", simTime: world.now, sessionId: world.sessionId, actor: "partner", caseId: view.caseId, deadlineServerTime: renewed },
    ]);
  }
}

/**
 * A screen was paused or hidden and asks again. Nothing runs between requests,
 * so a message may have run out while nobody could see it, and must not count as
 * unanswered. It gets its whole time again; the count of messages stays. Call
 * this before anything that is due.
 */
export async function showAgain(world: World): Promise<void> {
  if (stationPaused(world)) return;
  const renewed = world.serverNow + POWER_ANSWER_REAL_MS;
  for (const view of world.openCases) {
    const deadline = openPowerQuestion(world, view)?.deadlineServerTime ?? (await checkInSilence(world, view))?.talk?.deadlineServerTime;
    if (deadline === undefined || renewed - deadline < SEEN_EVERY_MS) continue;
    world.append([
      { type: "message_shown_again", simTime: world.now, sessionId: world.sessionId, actor: "system", caseId: view.caseId, deadlineServerTime: renewed },
    ]);
  }
}
