import postgres from "postgres";
import { Conflict, DatabaseDown, isUniqueViolation, type SqlClient, type SqlRunner } from "./client";

/** An unused connection closes after this. Short, because free tiers allow few. */
export const IDLE_CLOSE_MS = 3_000;
/** Our assumptions, in seconds. Waking a sleeping database takes well under this. */
const CONNECT_S = 5;
const ANSWER_S = 6;

/** Nothing from the driver leaves this file: its messages can name the server and the user. */
function clean(error: unknown): Error {
  if (error instanceof DatabaseDown || error instanceof Conflict) return error;
  return isUniqueViolation(error) ? new Conflict("Already there") : new DatabaseDown(error);
}

async function guarded<Result>(work: () => PromiseLike<Result>): Promise<Result> {
  try {
    return await work();
  } catch (error) {
    throw clean(error);
  }
}

/** A real Postgres server, for deployment. TLS follows `sslmode` in the URL. */
export function postgresClient(url: string): SqlClient {
  let sql: ReturnType<typeof postgres>;
  try {
    sql = postgres(url, {
      // One request at a time per instance is typical, and free tiers allow few connections.
      max: 3,
      idle_timeout: IDLE_CLOSE_MS / 1_000,
      connect_timeout: CONNECT_S,
      queue_timeout: ANSWER_S,
      query_timeout: ANSWER_S,
      cancel_timeout: 1,
      // Nothing may keep a connection busy that nobody uses.
      keep_alive: null,
      // Free hosted Postgres sits behind a transaction pooler, which may not keep prepared statements.
      prepare: false,
      // We use no array or custom types, so it need not ask for them.
      fetch_types: false,
      onnotice: () => undefined,
    });
  } catch (error) {
    // The error for a malformed URL repeats the URL.
    throw clean(error);
  }
  const runner = (source: Pick<typeof sql, "unsafe">): SqlRunner => ({
    query: <Row>(text: string, params: readonly (string | number)[] = []) =>
      guarded(async () => [...(await source.unsafe(text, [...params], { simple: false }))] as Row[]),
  });
  return {
    ...runner(sql),
    transaction: <Result>(work: (inner: SqlRunner) => Promise<Result>) =>
      guarded(async () => (await sql.begin((inner) => work(runner(inner)))) as Result),
    close: () => sql.end({ timeout: 5 }),
  };
}
