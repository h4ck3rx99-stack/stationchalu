/** The two API calls as plain Request and Response, so that tests need no server. */
import type { AppState, Reason } from "../engine";
import { parseCommand } from "./parse";
import { Busy, SESSION_LIFETIME_MS, createSession, deleteSession, withSession, type View } from "./service";

export const SESSION_COOKIE = "stationchalu_session";
const MAX_BODY_LENGTH = 8_000;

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
}

const HEADERS = { "Cache-Control": "private, no-cache", Vary: "Cookie" } as const;

function fail(status: number, code: string, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: { ...HEADERS, "Cache-Control": "no-store" } });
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

async function guarded(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Busy) return fail(503, "busy", "Too many requests at once. Please try again.");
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
  const response = await withSession(id, null, answer);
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
    return (await withSession(sessionId(request), null, answer)) ?? openNew(answer);
  });
}

export function handleCommand(request: Request): Promise<Response> {
  return guarded(async () => {
    // Only a script on our own page can send this type, so other sites cannot send commands.
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return fail(415, "not_json", "Send the command as application/json.");
    }
    const text = await request.text();
    if (text.length > MAX_BODY_LENGTH) return fail(413, "too_long", "The command is too long.");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return fail(400, "bad_json", "The body is not valid JSON.");
    }
    const parsed = parseCommand(body);
    if (!parsed.ok) return fail(400, "bad_command", parsed.message);
    const { command } = parsed;
    const id = sessionId(request);

    if (command.type === "reset_session") {
      const response = await openNew(async (view) => {
        const reply: CommandReply = { ok: true, notice: null, reason: null, error: null, state: await view.state() };
        return Response.json(reply, { headers: { ...HEADERS, ETag: view.etag } });
      });
      // Only after the new one is there, so that a refusal does not lose the old one.
      if (response.ok && id !== null) await deleteSession(id);
      return response;
    }

    const response = await withSession(id, command, async (view, outcome) => {
      const refused = outcome !== null && !outcome.ok;
      const reply: CommandReply = {
        ok: !refused,
        notice: outcome?.ok ? (outcome.notice?.message ?? null) : null,
        reason: outcome === null ? null : outcome.ok ? outcome.notice : outcome.reason,
        error: refused ? { code: outcome.code, message: outcome.message } : null,
        state: await view.state(),
      };
      return Response.json(reply, { status: refused ? 409 : 200, headers: { ...HEADERS, ETag: view.etag } });
    });
    return response ?? fail(401, "no_session", "There is no session. Load the page again.");
  });
}
