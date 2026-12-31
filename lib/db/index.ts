import { DatabaseDown, type SqlClient } from "./client";
import { createDb, type Db, type Storage } from "./store";

export { DatabaseDown } from "./client";
export type { Db, EventRow, LoadedSession, Storage } from "./store";

/** Kept on globalThis, so a code reload in development does not open the database twice. */
const shared = globalThis as typeof globalThis & { stationChaluDb?: Promise<Db> };

/**
 * In production a session in memory would be lost, or split over several
 * servers, without a word. So it is refused there, except for the browser tests,
 * which ask for it. On the live host even that does not count.
 */
function mayUseMemory(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return process.env.ALLOW_MEMORY_STORAGE === "1" && !process.env.VERCEL;
}

async function connect(): Promise<{ client: SqlClient; storage: Storage }> {
  // The only database setting we read, whatever else the host puts beside it.
  const url = process.env.DATABASE_URL;
  // Loaded only when needed: PGlite is large, and a deployment never uses it.
  if (url) return { client: (await import("./postgres")).postgresClient(url), storage: "postgres" };
  if (!mayUseMemory()) throw new DatabaseDown("NOT_CONFIGURED");
  const folder = process.env.NODE_ENV === "development" ? ".pglite" : undefined;
  return { client: await (await import("./pglite")).pgliteClient(folder), storage: folder === undefined ? "memory" : "postgres" };
}

async function open(): Promise<Db> {
  const { client, storage } = await connect();
  const db = createDb(client, storage);
  try {
    await db.migrate();
  } catch (error) {
    // The next request opens a new one.
    void client.close().catch(() => undefined);
    throw error;
  }
  return db;
}

/**
 * The database for this process: Postgres with DATABASE_URL. Without it, PGlite
 * in `.pglite/` in development and in memory for tests. In production there is
 * no fallback: it throws `DatabaseDown`.
 */
export function getDb(): Promise<Db> {
  shared.stationChaluDb ??= open().catch((error: unknown) => {
    // Try again on the next request instead of failing for good.
    shared.stationChaluDb = undefined;
    throw error;
  });
  return shared.stationChaluDb;
}

/** For tests: use this database from now on. */
export function setDb(db: Db | null): void {
  shared.stationChaluDb = db === null ? undefined : Promise.resolve(db);
}
