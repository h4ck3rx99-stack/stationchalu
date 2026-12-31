import { createContext, useContext, type ComponentProps } from "react";

const KINDS = {
  /** Marigold: the one thing to do now. */
  act: "bg-marigold text-ink hover:brightness-95",
  plain: "border-2 border-ink bg-white text-ink hover:bg-steel",
  bench: "bg-steel text-ink hover:bg-white",
  danger: "bg-brick text-white hover:brightness-90",
} as const;

/** True while a command is on its way: then no button sends another. */
export const Sending = createContext(false);

interface Props extends ComponentProps<"button"> {
  readonly kind?: keyof typeof KINDS;
  /** Sends no command, so it always works. */
  readonly local?: boolean;
}

/**
 * While a command is on its way a button is `aria-disabled` and not `disabled`,
 * so that somebody using the keyboard does not lose their place.
 */
export function Button({ kind = "plain", local = false, className = "", onClick, ...rest }: Props) {
  const off = useContext(Sending) && !local;
  return (
    <button type="button" {...rest} aria-disabled={off || undefined}
      onClick={(event) => { if (off) event.preventDefault(); else onClick?.(event); }}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-semibold leading-tight disabled:opacity-60 ${KINDS[kind]} ${className}`} />
  );
}
