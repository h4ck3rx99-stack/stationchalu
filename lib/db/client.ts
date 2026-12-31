/** Postgres error code for a unique or primary key conflict. */
const UNIQUE_VIOLATION = "23505";

/** The little that we need from a SQL driver. Values always go in `params`, never in the text. */
export interface SqlRunner {
  query<Row>(text: string, params?: readonly (string | number)[]): Promise<Row[]>;
}

export interface SqlClient extends SqlRunner {
  /** Commits if `work` resolves and rolls back if it throws. */
  transaction<Result>(work: (sql: SqlRunner) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

/**
 * The database is missing, cannot be reached, or does not answer in time. It
 * carries a short code and never the driver's words, which can hold the address
 * or the user name.
 */
export class DatabaseDown extends Error {
  readonly code: string;
  constructor(error: unknown) {
    const code = typeof error === "string" ? error : typeof error === "object" && error !== null && "code" in error ? error.code : null;
    const safe = typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "UNKNOWN";
    super(`Database unavailable: ${safe}`);
    this.name = "DatabaseDown";
    this.code = safe;
  }
}

/** Two writers met. Without the driver's words, which repeat the values. */
export class Conflict extends Error {
  readonly code = UNIQUE_VIOLATION;
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === UNIQUE_VIOLATION;
}
