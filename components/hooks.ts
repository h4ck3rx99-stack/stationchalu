import { useEffect, useState } from "react";
import type { Command, Sent } from "../lib/client/store";
import { replyWords, type Words } from "../lib/i18n/reasons";

/** The device's time, refreshed every `ms`. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** Undefined if another command is on its way: then the tap did nothing. */
export type Send = (command: Command) => Promise<Sent> | undefined;

/** Long enough to read. A refusal is about one tap, so it must not stay as if it still held. */
const REFUSAL_SHOWN_MS = 8_000;

/** A command whose refusal is shown beside its button for a while. */
export function useRefusal(send: Send): { refusal: Words | null; run: (command: Command) => Promise<Sent | undefined> } {
  const [refusal, setRefusal] = useState<Words | null>(null);
  useEffect(() => {
    if (refusal === null) return undefined;
    const timer = setTimeout(() => setRefusal(null), REFUSAL_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [refusal]);
  const run = async (command: Command): Promise<Sent | undefined> => {
    const sent = send(command);
    if (sent === undefined) return undefined;
    const reply = await sent;
    setRefusal(reply?.ok ? null : replyWords(reply));
    return reply;
  };
  return { refusal, run };
}
