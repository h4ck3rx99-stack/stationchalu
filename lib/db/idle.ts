import { after } from "next/server";
import { IDLE_CLOSE_MS } from "./postgres";

/**
 * A serverless host stops all timers soon after an answer, so an unused
 * connection would never notice that its time is up and would stay open. This
 * keeps the function alive for just long enough to close it.
 */
export function closeWhenIdle(): void {
  if (!process.env.DATABASE_URL) return;
  after(() => new Promise((done) => setTimeout(done, IDLE_CLOSE_MS + 500)));
}
