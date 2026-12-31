import postgres from "postgres";
import type { SqlClient, SqlRunner } from "./client";

/** A real Postgres server, for deployment. TLS follows `sslmode` in the URL. */
export function postgresClient(url: string): SqlClient {
  const sql = postgres(url, {
    // One request at a time per instance is typical, and free tiers allow few connections.
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    // Free hosted Postgres sits behind a transaction pooler, which may not keep prepared statements.
    prepare: false,
    onnotice: () => undefined,
  });
  const runner = (source: Pick<typeof sql, "unsafe">): SqlRunner => ({
    query: async <Row>(text: string, params: readonly (string | number)[] = []) =>
      [...(await source.unsafe(text, [...params], { simple: false }))] as Row[],
  });
  return {
    ...runner(sql),
    transaction: async <Result>(work: (inner: SqlRunner) => Promise<Result>) =>
      (await sql.begin((inner) => work(runner(inner)))) as Result,
    close: () => sql.end({ timeout: 5 }),
  };
}
