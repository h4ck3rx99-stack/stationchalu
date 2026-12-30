import { isUniqueViolation, type SqlClient, type SqlRunner } from "./client";

/** One row of the event log. `payload` holds the fields that have no column. */
export interface EventRow {
  readonly seq: number;
  readonly simTime: number;
  readonly serverTime: number;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface LoadedSession {
  readonly lastSeenAt: number;
  /** Events after the asked `seq`, in order. */
  readonly events: readonly EventRow[];
}

/**
 * `memory` means that everything is lost when this server stops. A database on
 * disk, also a local one, is `postgres`.
 */
export type Storage = "memory" | "postgres";

/** Every method that touches events takes a session id: nothing reads across sessions. */
export interface Db {
  readonly storage: Storage;
  /** Safe to run again, and safe if two servers start together. */
  migrate(): Promise<void>;
  /**
   * False if `maxPerMinute` new sessions already started in the last minute.
   * Throws if the id is taken.
   */
  createSession(id: string, now: number, events: readonly EventRow[], maxPerMinute: number): Promise<boolean>;
  loadSession(id: string, afterSeq: number): Promise<LoadedSession | null>;
  /**
   * Adds events only if the log still ends at `expectedSeq`. False means that
   * someone else got there first, or the session is gone: nothing was written.
   */
  append(id: string, expectedSeq: number, events: readonly EventRow[], now: number): Promise<boolean>;
  touchSession(id: string, now: number): Promise<void>;
  deleteSession(id: string): Promise<void>;
  /** Deletes sessions not seen since `before`. Returns how many. */
  deleteOldSessions(before: number): Promise<number>;
  close(): Promise<void>;
}

const MIGRATIONS = [
  `create table if not exists sessions (
    id text primary key,
    created_at bigint not null,
    last_seen_at bigint not null
  )`,
  `create index if not exists sessions_created_at on sessions (created_at)`,
  `create index if not exists sessions_last_seen_at on sessions (last_seen_at)`,
  `create table if not exists events (
    session_id text not null references sessions (id) on delete cascade,
    seq integer not null,
    sim_time bigint not null,
    server_time bigint not null,
    type text not null,
    payload jsonb not null,
    primary key (session_id, seq)
  )`,
];

/** Arbitrary numbers that name our locks. */
const MIGRATION_LOCK = 7_301_001;
const NEW_SESSION_LOCK = 7_301_002;

async function insertEvents(sql: SqlRunner, id: string, events: readonly EventRow[]): Promise<void> {
  if (events.length === 0) return;
  const rows = events.map((e) => ({
    seq: e.seq, sim_time: e.simTime, server_time: e.serverTime, type: e.type, payload: e.payload,
  }));
  // Sent as text and cast, so that every driver passes the same JSON on unchanged.
  await sql.query(
    `insert into events (session_id, seq, sim_time, server_time, type, payload)
     select $1, seq, sim_time, server_time, type, payload
     from jsonb_to_recordset($2::text::jsonb)
       as row(seq integer, sim_time bigint, server_time bigint, type text, payload jsonb)`,
    [id, JSON.stringify(rows)],
  );
}

export function createDb(client: SqlClient, storage: Storage): Db {
  return {
    storage,

    migrate: () =>
      client.transaction(async (sql) => {
        await sql.query(`select pg_advisory_xact_lock(${MIGRATION_LOCK})`);
        for (const statement of MIGRATIONS) await sql.query(statement);
      }),

    createSession: (id, now, events, maxPerMinute) =>
      client.transaction(async (sql) => {
        await sql.query(`select pg_advisory_xact_lock(${NEW_SESSION_LOCK})`);
        const [{ recent }] = await sql.query<{ recent: number }>(
          "select count(*)::int as recent from sessions where created_at > $1::bigint",
          [now - 60_000],
        );
        if (recent >= maxPerMinute) return false;
        await sql.query(
          "insert into sessions (id, created_at, last_seen_at) values ($1, $2::bigint, $2::bigint)",
          [id, now],
        );
        await insertEvents(sql, id, events);
        return true;
      }),

    async loadSession(id, afterSeq) {
      // One query, so the session and its events are from the same moment.
      const rows = await client.query<{
        last_seen_at: number;
        seq: number | null;
        sim_time: number;
        server_time: number;
        type: string;
        payload: Record<string, unknown>;
      }>(
        `select s.last_seen_at::float8 as last_seen_at, e.seq, e.sim_time::float8 as sim_time,
                e.server_time::float8 as server_time, e.type, e.payload
         from sessions s
         left join events e on e.session_id = s.id and e.seq > $2::int
         where s.id = $1
         order by e.seq`,
        [id, afterSeq],
      );
      if (rows.length === 0) return null;
      return {
        lastSeenAt: rows[0].last_seen_at,
        events: rows.flatMap((row) =>
          row.seq === null
            ? []
            : [{ seq: row.seq, simTime: row.sim_time, serverTime: row.server_time, type: row.type, payload: row.payload }],
        ),
      };
    },

    async append(id, expectedSeq, events, now) {
      try {
        return await client.transaction(async (sql) => {
          // Locks the session row, so appends to one session go one after the other.
          const found = await sql.query("select id from sessions where id = $1 for update", [id]);
          if (found.length === 0) return false;
          const [{ last }] = await sql.query<{ last: number }>(
            "select coalesce(max(seq), 0)::int as last from events where session_id = $1",
            [id],
          );
          if (last !== expectedSeq) return false;
          await insertEvents(sql, id, events);
          await sql.query("update sessions set last_seen_at = $2::bigint where id = $1", [id, now]);
          return true;
        });
      } catch (error) {
        if (isUniqueViolation(error)) return false;
        throw error;
      }
    },

    async touchSession(id, now) {
      await client.query("update sessions set last_seen_at = $2::bigint where id = $1", [id, now]);
    },

    async deleteSession(id) {
      await client.query("delete from sessions where id = $1", [id]);
    },

    async deleteOldSessions(before) {
      const gone = await client.query("delete from sessions where last_seen_at < $1::bigint returning id", [before]);
      return gone.length;
    },

    close: () => client.close(),
  };
}
