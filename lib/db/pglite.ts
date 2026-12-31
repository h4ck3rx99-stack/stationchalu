import { PGlite } from "@electric-sql/pglite";
import type { SqlClient, SqlRunner } from "./client";

/** Postgres inside this process, for local work and tests. No folder means in memory. `copyOf`: start from a saved database. */
export async function pgliteClient(folder?: string, copyOf?: Blob): Promise<SqlClient> {
  const db = await PGlite.create({ dataDir: folder, loadDataDir: copyOf });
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
