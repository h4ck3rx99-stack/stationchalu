import { PGlite } from "@electric-sql/pglite";
import type { SqlClient, SqlRunner } from "./client";

/** Postgres inside this process, for local work and tests. No folder means in memory. */
export async function pgliteClient(folder?: string): Promise<SqlClient> {
  const db = await PGlite.create(folder);
  const runner = (source: Pick<PGlite, "query">): SqlRunner => ({
    query: async <Row>(text: string, params: readonly (string | number)[] = []) =>
      (await source.query<Row>(text, [...params])).rows,
  });
  return {
    ...runner(db),
    transaction: (work) => db.transaction((inner) => work(runner(inner))),
    close: () => db.close(),
  };
}
