/** Ties one visitor's session to the database and the engine. The server owns the time. */
import { createHash, randomBytes } from "node:crypto";
import { SIM_READ_GRID_MS, rebuildClock, simTimeAt } from "../../core/sim";
import { getDb, type Storage } from "../db";
import {
  SessionMemory,
  World,
  advance,
  apply,
  buildState,
  fromRow,
  isClear,
  nextDeadline,
  openingEvents,
  partnerSeen,
  raiseHazards,
  showAgain,
  toRow,
  type AppState,
  type EngineCommand,
  type HazardWords,
  type LogEvent,
  type Outcome,
} from "../engine";

/** Our assumptions, for a small demo on free hosting. */
export const MAX_EVENTS_PER_SESSION = 1_000;
/** Kept free for hazards: raising one, its technician, new plans for drivers, sign-off and the last check. */
export const RESERVED_EVENTS = 100;
/** What must still work in a full session, so that a hazard can be seen through. */
const HAZARD_COMMANDS: readonly EngineCommand["type"][] = [
  "answer_hazard_question",
  "request_technician",
  "technician_arrive",
  "sign_off",
];
export const MAX_NEW_SESSIONS_PER_MINUTE = 60;
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60_000;
const TOUCH_EVERY_MS = 10 * 60_000;
const MAX_ATTEMPTS = 6;
const MAX_REMEMBERED_SESSIONS = 100;

const SESSION_ID = /^[0-9a-f]{32}$/;

/** What this process remembers of a session. The database is the truth; this only saves work. */
interface Remembered {
  events: readonly LogEvent[];
  readonly memory: SessionMemory;
  /** The engine has nothing to do for this log until the next reading or this deadline. */
  settled: { readonly seq: number; readonly tick: number; readonly until: number } | null;
}

const remembered = new Map<string, Remembered>();
/** The last request of each session, so that requests to one session take turns in this process. */
const turns = new Map<string, Promise<unknown>>();

/** For tests: what a restarted server would remember. */
export function forgetEverything(): void {
  remembered.clear();
  turns.clear();
}

export class Busy extends Error {}

const lastSeq = (events: readonly LogEvent[]): number => events.at(-1)?.seq ?? 0;
const tickOf = (simTime: number): number => Math.floor(simTime / SIM_READ_GRID_MS) * SIM_READ_GRID_MS;

function simNow(events: readonly LogEvent[], serverNow: number): number {
  const clock = rebuildClock(events.filter((event) => event.type === "session_started" || event.type === "clock_speed_changed"));
  // Servers' clocks differ a little: time in a log never goes back.
  return Math.max(Math.floor(simTimeAt(clock, serverNow)), events.at(-1)?.simTime ?? 0);
}

async function inTurn<Result>(id: string, work: () => Promise<Result>): Promise<Result> {
  const before = turns.get(id) ?? Promise.resolve();
  const mine = before.then(work, work);
  turns.set(id, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(id) === mine) turns.delete(id);
  }
}

async function load(id: string): Promise<{ entry: Remembered; lastSeenAt: number } | null> {
  const db = await getDb();
  const known = remembered.get(id);
  const loaded = await db.loadSession(id, known === undefined ? 0 : lastSeq(known.events));
  if (loaded === null) {
    remembered.delete(id);
    return null;
  }
  const entry: Remembered = known ?? { events: [], memory: new SessionMemory(), settled: null };
  if (loaded.events.length > 0) entry.events = [...entry.events, ...loaded.events.map((row) => fromRow(row, id))];
  // Most recently used last.
  remembered.delete(id);
  remembered.set(id, entry);
  if (remembered.size > MAX_REMEMBERED_SESSIONS) {
    const oldest = remembered.keys().next();
    if (!oldest.done) remembered.delete(oldest.value);
  }
  return { entry, lastSeenAt: loaded.lastSeenAt };
}

/** What one request asks for. */
export interface Asked {
  /** Null if the request holds no valid command. */
  readonly command: EngineCommand | null;
  /** Hazard words anywhere in the request, valid or not. */
  readonly words: HazardWords | null;
  /** The first request of a screen that was paused or hidden, or has just been opened. */
  readonly cameBack: boolean;
}

/** Runs one command. If it is refused or impossible, the world is as it was before. */
async function tryCommand(world: World, command: EngineCommand, words: HazardWords | null): Promise<Outcome> {
  const room = MAX_EVENTS_PER_SESSION - (HAZARD_COMMANDS.includes(command.type) ? 0 : RESERVED_EVENTS);
  if (world.events.length >= room) {
    return { ok: false, code: "session_full", message: "This demo session is full. Please reset it to go on.", reason: null };
  }
  if (command.type === "sign_off" && isClear(words)) {
    const message = "The note describes a danger, so the hazard stays open.";
    return { ok: false, code: "hazard_in_note", message, reason: null };
  }
  const before = world.events.length;
  let outcome: Outcome;
  try {
    outcome = await apply(world, command);
    // One event that cannot be replayed would break every later read.
    if (outcome.ok) await world.reading();
  } catch (error) {
    console.error("Command failed", command.type, error);
    outcome = { ok: false, code: "not_possible", message: "This is not possible right now.", reason: null };
  }
  if (!outcome.ok) world.rollBack(before);
  return outcome;
}

/**
 * Brings a session up to date and applies a command, if there is one. All new
 * events are saved together, and only if nobody else added any meanwhile.
 * Otherwise everything is decided again on the new log, so that two requests
 * can never both apply the same due thing.
 */
async function update(id: string, { command, words, cameBack }: Asked): Promise<{ entry: Remembered; outcome: Outcome | null } | null> {
  const db = await getDb();
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const loaded = await load(id);
    if (loaded === null) return null;
    const { entry, lastSeenAt } = loaded;
    const serverNow = Date.now();
    const now = simNow(entry.events, serverNow);
    const { settled } = entry;
    const nothingDue =
      settled !== null && settled.seq === lastSeq(entry.events) && settled.tick === tickOf(now) && now < settled.until;
    if (nothingDue && command === null && words === null && !cameBack) return { entry, outcome: null };

    const world = new World(id, entry.events, now, serverNow, entry.memory);
    let outcome: Outcome | null = null;
    try {
      // First of all, or a message that ran out unseen would count.
      if (cameBack && world.events.length < MAX_EVENTS_PER_SESSION - RESERVED_EVENTS) await showAgain(world);
      if (!nothingDue || world.added.length > 0) await advance(world);
      if (command !== null) outcome = await tryCommand(world, command, words);
      // Whatever became of the command, and however full the session is.
      if (words !== null) raiseHazards(world, words, outcome?.ok ? (outcome.caseId ?? null) : null);
      const roomLeft = world.events.length < MAX_EVENTS_PER_SESSION - RESERVED_EVENTS;
      if (command !== null && roomLeft) await partnerSeen(world, command.type);
      if (outcome?.ok || words !== null) await advance(world);
      if (world.added.length > 0) {
        const saved = await db.append(id, lastSeq(entry.events), world.added.map((event) => toRow(event, serverNow)), serverNow);
        if (!saved) {
          remembered.delete(id);
          continue;
        }
        entry.events = [...world.events];
      } else if (serverNow - lastSeenAt > TOUCH_EVERY_MS) {
        await db.touchSession(id, serverNow);
      }
    } catch (error) {
      // The memory may hold readings of events that were never saved.
      remembered.delete(id);
      throw error;
    }
    entry.settled = { seq: lastSeq(entry.events), tick: tickOf(now), until: nextDeadline(world) };
    return { entry, outcome };
  }
  throw new Busy("Too many requests at once for this session");
}

export interface View {
  /** Changes whenever the state does, and never tells two sessions' states apart wrongly. */
  readonly etag: string;
  readonly state: () => Promise<AppState>;
}

function view(id: string, entry: Remembered, basicMode: boolean, storage: Storage): View {
  const serverNow = Date.now();
  // The state is taken at the last reading, or at the last event if that is later.
  const at = Math.max(tickOf(simNow(entry.events, serverNow)), entry.events.at(-1)?.simTime ?? 0);
  const who = createHash("sha256").update(id).digest("hex").slice(0, 12);
  return {
    etag: `"5-${who}-${lastSeq(entry.events)}-${at}-${basicMode ? "b" : "l"}${storage[0]}"`,
    state: () =>
      buildState(new World(id, entry.events, at, serverNow, entry.memory), { basicMode, storage, maxEvents: MAX_EVENTS_PER_SESSION, reservedEvents: RESERVED_EVENTS }),
  };
}

/** No LLM settings means basic mode: stored texts only. */
function isBasicMode(): boolean {
  return !process.env.LLM_PROVIDER || !process.env.LLM_API_KEY;
}

/** A new session with an id that only the server chooses. Null if too many are being opened. */
export async function createSession(): Promise<string | null> {
  const db = await getDb();
  const now = Date.now();
  const id = randomBytes(16).toString("hex");
  const seed = randomBytes(8).toString("hex");
  const rows = openingEvents(id, seed, now).map((event, index) => toRow({ ...event, seq: index + 1 } as LogEvent, now));
  if (!(await db.createSession(id, now, rows, MAX_NEW_SESSIONS_PER_MINUTE))) return null;
  await db.deleteOldSessions(now - SESSION_LIFETIME_MS);
  return id;
}

export async function deleteSession(id: string): Promise<void> {
  await inTurn(id, async () => {
    remembered.delete(id);
    await (await getDb()).deleteSession(id);
  });
}

/** Brings the session up to date and calls `use` with it. Null if there is no such session. */
export async function withSession<Result>(
  id: string | null,
  asked: Asked,
  use: (view: View, outcome: Outcome | null) => Promise<Result>,
): Promise<Result | null> {
  if (id === null || !SESSION_ID.test(id)) return null;
  return inTurn(id, async () => {
    const updated = await update(id, asked);
    return updated === null ? null : use(view(id, updated.entry, isBasicMode(), (await getDb()).storage), updated.outcome);
  });
}
