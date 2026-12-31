import type { ComponentProps } from "react";

const KINDS = {
  /** Marigold: the one thing to do now. */
  act: "bg-marigold text-ink hover:brightness-95",
  plain: "border-2 border-ink bg-white text-ink hover:bg-steel",
  bench: "bg-steel text-ink hover:bg-white",
  danger: "bg-brick text-white hover:brightness-90",
} as const;

export function Button({ kind = "plain", className = "", ...rest }: ComponentProps<"button"> & { kind?: keyof typeof KINDS }) {
  return (
    <button type="button" {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-semibold leading-tight disabled:opacity-60 ${KINDS[kind]} ${className}`} />
  );
}
