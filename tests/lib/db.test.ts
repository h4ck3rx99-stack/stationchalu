import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { EventRow } from "../../lib/db";
import { pgliteClient } from "../../lib/db/pglite";
import { postgresClient } from "../../lib/db/postgres";
import { createDb, type Db } from "../../lib/db/store";

const row = (seq: number, payload: Record<string, unknown> = {}): EventRow => ({
  seq, simTime: seq * 1000, serverTime: 1_800_000_000_000 + seq, type: "test", payload,
});

const backends: [string, () => Promise<{ db: Db; stop: () => Promise<void> }>][] = [
  ["PGlite", async () => {
    const db = createDb(await pgliteClient(), "memory");
    return { db, stop: () => db.close() };
  }],
  // The real Postgres driver over a real socket, with PGlite as the server.
  ["Postgres driver", async () => {
    const server = await PGlite.create();
    const socket = new PGLiteSocketServer({ db: server, port: 0, host: "127.0.0.1", maxConnections: 5 });
    await socket.start();
    const db = createDb(postgresClient(`postgres://postgres@${socket.getServerConn()}/postgres?sslmode=disable`), "postgres");
    return {
      db,
      stop: async () => {
        await db.close();
        await socket.stop();
        await server.close();
      },
    };
  }],
];

describe.each(backends)("%s", (_name, start) => {
  let db: Db;
  let stop: () => Promise<void>;
  beforeAll(async () => {
    ({ db, stop } = await start());
    await db.migrate();
  });
  afterAll(() => stop());

  it("migrates twice, also at the same time", async () => {
    await Promise.all([db.migrate(), db.migrate()]);
  });

  it("gives events back exactly as they were stored", async () => {
    const payload = { text: "चार्ज नहीं हो रहा '; drop table events; --", nested: { a: [1, null, true, 0.1] }, none: null };
    await db.createSession("a", 1000, [row(1, payload), row(2)], 1000);
    expect(await db.loadSession("a", 0)).toEqual({ lastSeenAt: 1000, events: [row(1, payload), row(2)] });
    expect((await db.loadSession("a", 1))?.events).toEqual([row(2)]);
    expect((await db.loadSession("a", 2))?.events).toEqual([]);
  });

  it("keeps sessions apart, and treats an id as a value, not as SQL", async () => {
    await db.createSession("b", 1000, [row(1, { mine: "b" })], 1000);
    expect((await db.loadSession("b", 0))?.events).toHaveLength(1);
    for (const id of ["nobody", "a' or '1'='1", "%"]) {
      expect(await db.loadSession(id, 0)).toBeNull();
      expect(await db.append(id, 0, [row(1)], 2000)).toBe(false);
    }
  });

  it("appends only at the expected end of the log, all or nothing", async () => {
    await db.createSession("c", 1000, [row(1)], 1000);
    expect(await db.append("c", 0, [row(1)], 2000)).toBe(false);
    expect(await db.append("c", 1, [row(2), row(3)], 2000)).toBe(true);
    // A repeated seq inside one batch fails as a whole.
    expect(await db.append("c", 3, [row(4), row(4)], 3000)).toBe(false);
    expect(await db.loadSession("c", 0)).toMatchObject({ lastSeenAt: 2000, events: [{ seq: 1 }, { seq: 2 }, { seq: 3 }] });
  });

  it("lets exactly one of many appends at the same time through", async () => {
    await db.createSession("d", 1000, [row(1)], 1000);
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => db.append("d", 1, [row(2, { from: i })], 2000)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await db.loadSession("d", 0))?.events).toHaveLength(2);
  });

  it("limits new sessions per minute, and deletes old ones with their events", async () => {
    const minute = 50_000_000;
    expect(await db.createSession("e1", minute, [row(1)], 2)).toBe(true);
    expect(await db.createSession("e2", minute + 1, [row(1)], 2)).toBe(true);
    expect(await db.createSession("e3", minute + 2, [row(1)], 2)).toBe(false);
    expect(await db.loadSession("e3", 0)).toBeNull();
    expect(await db.createSession("e3", minute + 60_001, [row(1)], 2)).toBe(true);

    await db.touchSession("e1", minute + 100_000);
    expect(await db.deleteOldSessions(minute + 60_000)).toBeGreaterThanOrEqual(1);
    expect(await db.loadSession("e2", 0)).toBeNull();
    expect((await db.loadSession("e1", 0))?.events).toHaveLength(1);
    await db.deleteSession("e1");
    expect(await db.loadSession("e1", 0)).toBeNull();
  });
});

it("keeps its data on disk when the server restarts", async () => {
  const folder = await mkdtemp(join(tmpdir(), "stationchalu-"));
  try {
    const first = createDb(await pgliteClient(join(folder, "db")), "postgres");
    await first.migrate();
    await first.createSession("a", 1000, [row(1, { kept: true })], 10);
    await first.close();
    const second = createDb(await pgliteClient(join(folder, "db")), "postgres");
    await second.migrate();
    expect((await second.loadSession("a", 0))?.events).toEqual([row(1, { kept: true })]);
    await second.close();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}, 30_000);
