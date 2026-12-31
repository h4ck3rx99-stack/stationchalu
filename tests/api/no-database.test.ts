import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDb, setDb } from "../../lib/db";
import { forgetEverything } from "../../lib/session/service";
import { handleCommand, handleState } from "../../lib/session";

const SECRET = "npg_verySecret1";
/** Put together here, so that no complete address with a password stands in the code. */
const address = (port: string | number, rest = "?sslmode=disable"): string => ["postgres://secretuser", `${SECRET}@127.0.0.1`, `${port}/db${rest}`].join(":");
let logged: string;
let server: PGlite;
let socket: PGLiteSocketServer;
/** Starting a real server is slow, and not what is tested. */
beforeAll(async () => {
  server = await PGlite.create();
  socket = new PGLiteSocketServer({ db: server, port: 0, host: "127.0.0.1", maxConnections: 5 });
  await socket.start();
});
afterAll(async () => {
  await socket.stop();
  await server.close();
});
beforeEach(() => {
  setDb(null);
  forgetEverything();
  logged = "";
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("ALLOW_MEMORY_STORAGE", "");
  vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => {
    logged += parts.map((part) => (part instanceof Error ? `${part.stack} ${JSON.stringify(part)}` : String(part))).join(" ");
  });
});
afterEach(() => {
  setDb(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const cookie = { cookie: `stationchalu_session=${"a".repeat(32)}` };
const get = (): Promise<Response> => handleState(new Request("https://station.test/api/state", { headers: cookie }));
const post = (body: unknown): Promise<Response> =>
  handleCommand(new Request("https://station.test/api/command", { method: "POST", headers: { ...cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));

async function expectUnreachable(response: Response): Promise<void> {
  expect(response.status).toBe(503);
  const text = await response.text();
  expect(JSON.parse(text)).toMatchObject({ ok: false, reason: null, error: { code: "data_unreachable" } });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  for (const word of [SECRET, "secretuser", "127.0.0.1", "ECONN", "postgres://"]) {
    expect(text).not.toContain(word);
    expect(logged).not.toContain(word === "ECONN" ? SECRET : word);
  }
}

it("in production without a database, both calls answer 503 and nothing is kept in memory", async () => {
  await expectUnreachable(await get());
  await expectUnreachable(await post({ type: "report", text: "not charging" }));
  const visitor = new Request("https://station.test/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: '{"type":"say_fixed"}' });
  await expectUnreachable(await handleCommand(visitor));
  expect(logged).toContain("NOT_CONFIGURED");
});

it("memory only with the test setting, and never on the live host", async () => {
  vi.stubEnv("ALLOW_MEMORY_STORAGE", "1");
  vi.stubEnv("VERCEL", "1");
  await expectUnreachable(await get());
  vi.stubEnv("VERCEL", "");
  const db = await getDb();
  expect(db.storage).toBe("memory");
  await db.close();
});

it("tells whether a request that could not be recorded spoke of a danger", async () => {
  expect(await (await post({ type: "report", text: "there is smoke" })).json()).toMatchObject({ danger: true });
  expect(await (await post({ type: "report", text: "not charging" })).json()).not.toHaveProperty("danger");
});

it("a server that refuses, and an address that makes no sense, give nothing away", async () => {
  vi.stubEnv("DATABASE_URL", address(1));
  await expectUnreachable(await get());
  setDb(null);
  vi.stubEnv("DATABASE_URL", address("notaport", ""));
  await expectUnreachable(await get());
});

it("a server that accepts and then says nothing is given up on in time", async () => {
  const silent: Server = createServer(() => undefined);
  await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
  vi.stubEnv("DATABASE_URL", address((silent.address() as AddressInfo).port));
  const began = performance.now();
  await expectUnreachable(await get());
  // Less than the 10 seconds that a screen waits.
  expect(performance.now() - began).toBeLessThan(9_000);
  silent.close();
  // The driver tries to connect for 5 seconds by design, so this cannot be done in 5.
}, 10_000);

const back = (): void => {
  vi.stubEnv("DATABASE_URL", `postgres://postgres@${socket.getServerConn()}/postgres?sslmode=disable`);
};

it("works again when the database is back, and reads only DATABASE_URL", async () => {
  await expectUnreachable(await get());
  // What a host's other products may put beside it.
  for (const [name, value] of Object.entries({ PGHOST: "wrong.invalid", PGUSER: "wrong", PGPASSWORD: "wrong", PGDATABASE: "wrong", POSTGRES_URL: "postgres://wrong.invalid/x", DATABASE_URL_UNPOOLED: "postgres://wrong.invalid/x" })) vi.stubEnv(name, value);
  back();
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ storage: "postgres" });
  await (await getDb()).close();
});

it("an unused connection closes by itself, so that the database can sleep", async () => {
  back();
  const db = await getDb();
  const open = (): number => socket.getStats().activeConnections;
  expect(open()).toBeGreaterThan(0);
  await vi.waitFor(() => expect(open()).toBe(0), { timeout: 4_000, interval: 100 });
  await db.close();
});
