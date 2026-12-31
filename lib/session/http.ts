/** The two API calls as plain Request and Response, so that tests need no server. */
import { wordsInBody, wordsInBrokenBody, type AppState, type HazardWords, type Reason } from "../engine";
import { DatabaseDown, getDb } from "../db";
import { parseCommand } from "./parse";
import { Busy, SESSION_LIFETIME_MS, createSession, deleteSession, withSession, type View } from "./service";

export const SESSION_COOKIE = "stationchalu_session";
/** The code for a missing or silent database. The screens know it. */
export const DATA_UNREACHABLE = "data_unreachable";
const MAX_BODY_BYTES = 8_000;
const NOTHING_ASKED = { command: null, words: null, cameBack: false, commandId: null } as const;
/** Sent by a screen with its first request after a pause. */
export const CAME_BACK_HEADER = "X-Came-Back";
/** The phone names every command, and uses the name again when it sends the same one again. */
export const COMMAND_ID_HEADER = "X-Command-Id";
const cameBack = (request: Request): boolean => request.headers.get(CAME_BACK_HEADER) === "1";

export interface ApiError {
  readonly code: string;
  readonly message: string;
}

export interface CommandReply {
  readonly ok: boolean;
  /** Something the person should know at once, such as why "fixed" is not yet accepted. English. */
  readonly notice: string | null;
  /** The code and values behind the notice or the error, to word it in any language. */
  readonly reason: Reason | null;
  readonly error: ApiError | null;
  readonly state: AppState;
  /** True if this very command had been saved before. Nothing was done again. */
  readonly repeated: boolean;
}

const HEADERS = { "Cache-Control": "private, no-cache", Vary: "Cookie" } as const;

function fail(status: number, code: string, message: string, more: { readonly danger?: true } = {}): Response {
  return Response.json({ ok: false, notice: null, reason: null, error: { code, message }, ...more }, { status, headers: { ...HEADERS, "Cache-Control": "no-store" } });
}

function sessionId(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === SESSION_COOKIE) return value ?? null;
  }
  return null;
}

function cookie(id: string): string {
  return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_LIFETIME_MS / 1000}`;
}

/** `danger` tells whether the request spoke of a danger, which then could not be recorded. */
async function guarded(work: () => Promise<Response>, danger: () => boolean = () => false): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Busy) return fail(503, "busy", "Too many requests at once. Please try again.");
    if (error instanceof DatabaseDown) {
      console.error("Database unavailable", error.code);
      return fail(503, DATA_UNREACHABLE, "We cannot reach the station data right now. Try again.", danger() ? { danger: true } : {});
    }
    console.error("API error", error);
    return fail(500, "internal", "Something went wrong on the server. Please try again.");
  }
}

/** Opens a new session and answers with its state. A client can never choose the id. */
async function openNew(answer: (view: View) => Promise<Response>): Promise<Response> {
  const id = await createSession();
  if (id === null) {
    return fail(429, "too_many_sessions", "Many people are opening this demo right now. Please try again in a minute.");
  }
  const response = await withSession(id, NOTHING_ASKED, answer);
  if (response === null) throw new Error("A new session was not found");
  response.headers.append("Set-Cookie", cookie(id));
  return response;
}

function sameTag(request: Request, etag: string): boolean {
  // A proxy may mark the tag as weak when it compresses the answer.
  const sent = (request.headers.get("if-none-match") ?? "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  return sent.includes(etag);
}

export function handleState(request: Request): Promise<Response> {
  return guarded(async () => {
    const answer = async (view: View): Promise<Response> => {
      const headers = { ...HEADERS, ETag: view.etag };
      if (sameTag(request, view.etag)) return new Response(null, { status: 304, headers });
      return Response.json(await view.state(), { headers });
    };
    return (await withSession(sessionId(request), { ...NOTHING_ASKED, cameBack: cameBack(request) }, answer)) ?? openNew(answer);
  });
}

/** Reads a body up to the limit and no further. `cut` means that there was more. */
async function readBody(request: Request): Promise<{ text: string; cut: boolean }> {
  const reader = request.body?.getReader();
  if (reader === undefined) return { text: "", cut: false };
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  let cut = Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { text: text + decoder.decode(), cut };
    text += decoder.decode(value.subarray(0, MAX_BODY_BYTES - size), { stream: true });
    size += value.length;
    cut ||= size > MAX_BODY_BYTES;
    if (cut) {
      await reader.cancel();
      return { text, cut };
    }
  }
}

/**
 * Refuses a request that holds no valid command. If it speaks of a danger, that
 * is recorded all the same, and the answer shows it.
 */
async function failWithWords(id: string | null, words: HazardWords | null, status: number, code: string, message: string, commandId: string | null): Promise<Response> {
  if (words === null) return fail(status, code, message);
  const response = await withSession(id, { ...NOTHING_ASKED, words, commandId }, async (view, _outcome, repeated) => {
    const reply: CommandReply = { ok: false, notice: null, reason: null, error: { code, message }, state: await view.state(), repeated };
    return Response.json(reply, { status, headers: { ...HEADERS, ETag: view.etag } });
  });
  return response ?? fail(status, code, message);
}

export function handleCommand(request: Request): Promise<Response> {
  let danger = false;
  return guarded(async () => {
    // Only a script on our own page can send this type, so other sites cannot send commands.
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return fail(415, "not_json", "Send the command as application/json.");
    }
    const id = sessionId(request);
    const commandId = request.headers.get(COMMAND_ID_HEADER);
    const { text, cut } = await readBody(request);
    danger = wordsInBrokenBody(text) !== null;
    if (cut) return failWithWords(id, wordsInBrokenBody(text), 413, "too_long", "The command is too long.", commandId);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return failWithWords(id, wordsInBrokenBody(text), 400, "bad_json", "The body is not valid JSON.", commandId);
    }
    // Before anything can refuse the command.
    const words = wordsInBody(body);
    danger = words !== null;
    // Also for a visitor without a session: "load the page again" would not help while there is no data.
    await getDb();
    const parsed = parseCommand(body);
    if (!parsed.ok) return failWithWords(id, words, 400, "bad_command", parsed.message, commandId);
    const { command } = parsed;

    if (command.type === "reset_session") {
      const response = await openNew(async (view) => {
        const reply: CommandReply = { ok: true, notice: null, reason: null, error: null, state: await view.state(), repeated: false };
        return Response.json(reply, { headers: { ...HEADERS, ETag: view.etag } });
      });
      // Only after the new one is there, so that a refusal does not lose the old one.
      if (response.ok && id !== null) await deleteSession(id);
      return response;
    }

    const response = await withSession(id, { command, words, cameBack: cameBack(request), commandId }, async (view, outcome, repeated) => {
      const refused = outcome !== null && !outcome.ok;
      const reply: CommandReply = {
        ok: !refused,
        notice: outcome?.ok ? (outcome.notice?.message ?? null) : null,
        reason: outcome === null ? null : outcome.ok ? outcome.notice : outcome.reason,
        error: refused ? { code: outcome.code, message: outcome.message } : null,
        state: await view.state(),
        repeated,
      };
      return Response.json(reply, { status: refused ? 409 : 200, headers: { ...HEADERS, ETag: view.etag } });
    });
    return response ?? fail(401, "no_session", "There is no session. Load the page again.");
  }, () => danger);
}
