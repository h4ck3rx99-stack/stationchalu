import type { SqlClient } from "./client";
import { createDb, type Db } from "./store";

export type { Db, EventRow, LoadedSession, Storage } from "./store";

/** Kept on globalThis, so a code reload in development does not open the database twice. */
const shared = globalThis as typeof globalThis & { stationChaluDb?: Promise<Db> };

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  const folder = process.env.NODE_ENV === "development" ? ".pglite" : undefined;
  let client: SqlClient;
  // Loaded only when needed: PGlite is large, and a deployment never uses it.
  if (url) client = (await import("./postgres")).postgresClient(url);
  else client = await (await import("./pglite")).pgliteClient(folder);
  const db = createDb(client, url || folder !== undefined ? "postgres" : "memory");
  await db.migrate();
  return db;
}

/**
 * The database for this process: Postgres with DATABASE_URL, otherwise PGlite.
 * PGlite keeps its data in `.pglite/` in development and in memory elsewhere,
 * so a deployment without DATABASE_URL loses its sessions at every restart.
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
