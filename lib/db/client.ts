/** The little that we need from a SQL driver. Values always go in `params`, never in the text. */
export interface SqlRunner {
  query<Row>(text: string, params?: readonly (string | number)[]): Promise<Row[]>;
}

export interface SqlClient extends SqlRunner {
  /** Commits if `work` resolves and rolls back if it throws. */
  transaction<Result>(work: (sql: SqlRunner) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

/** Postgres error code for a unique or primary key conflict. */
const UNIQUE_VIOLATION = "23505";

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === UNIQUE_VIOLATION;
}
