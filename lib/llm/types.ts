/**
 * Shared LLM contract. Types only: no client, no env reads and no close path.
 *
 * The LLM may extract report facts, write greetings/acknowledgements and
 * summarise recorded facts. Code owns checks, ranking, safety and closure.
 * Every LLM output must still pass the safety filter before it is shown; on
 * any failure the app falls back quietly to stored templates ("basic mode").
 */

export const LLM_MODES = ["basic", "llm"] as const;
export type LlmMode = (typeof LLM_MODES)[number];

export const LLM_CAPABILITIES = ["text", "hindi", "images"] as const;
export type LlmCapability = (typeof LLM_CAPABILITIES)[number];

export const LLM_TASKS = [
  "extract_report_facts",
  "greeting",
  "acknowledgement",
  "case_summary",
  "technician_summary",
] as const;
export type LlmTask = (typeof LLM_TASKS)[number];

export type LlmLocale = "hi" | "en";

export interface LlmRequest {
  readonly task: LlmTask;
  readonly locale: LlmLocale;
  readonly text: string;
  /** Inline image data URLs or references, when the task accepts photos. */
  readonly images?: readonly string[];
  /** Recorded facts only; summaries may not introduce new facts. */
  readonly facts?: Readonly<Record<string, string | number | boolean | null>>;
  readonly timeoutMs?: number;
}

export type LlmFallbackReason =
  | "disabled"
  | "missing_key"
  | "timeout"
  | "rate_limited"
  | "safety_filter"
  | "error";

export interface LlmSuccess {
  readonly ok: true;
  readonly providerId: string;
  readonly text: string;
}

export interface LlmFailure {
  readonly ok: false;
  readonly providerId: string;
  readonly reason: LlmFallbackReason;
}

export type LlmResult = LlmSuccess | LlmFailure;

export interface LlmProvider {
  readonly id: string;
  readonly capabilities: readonly LlmCapability[];
  complete(request: LlmRequest): Promise<LlmResult>;
}
