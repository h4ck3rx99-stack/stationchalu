import type { ReactNode } from "react";
import { EMERGENCY_NUMBER, HAZARD_TECHNICIAN, HAZARD_TECHNICIAN_HERE } from "../core/safety/templates";
import type { DangerHelp, Snapshot } from "../lib/client/store";
import { LINK } from "../lib/i18n/link";
import { PHONE } from "../lib/i18n/phone";
import { wordsFor, type Words } from "../lib/i18n/reasons";
import { CallIcon, LeaveIcon, NoTouchIcon, WaitIcon, WarningIcon, WrenchIcon } from "./icons";

const Both = ({ words, gap = "block" }: { words: Words; gap?: "block" | "inline" }) => (
  <><span lang="hi" className={gap}>{words.hi}</span>{" "}<span lang="en" className={gap}>{words.en}</span></>
);

/** Takes the place of the whole screen: without data, nothing on it may pass for the station as it is. */
export function Outage({ danger, retrying, onRetry }: { danger: DangerHelp | null; retrying: boolean; onRetry: () => void }) {
  return (
    <main data-testid="outage" className="min-h-0 flex-1 overflow-y-auto">
      {danger !== null && (
        <section role="alert" data-testid="outage-danger" className="bg-brick p-4 text-white">
          <div className="mx-auto max-w-2xl space-y-3">
            <h2 className="flex items-center gap-2 text-2xl font-extrabold leading-tight"><WarningIcon className="size-9 shrink-0" /><span><Both words={LINK.danger} /></span></h2>
            <p className="flex items-center gap-3 text-xl font-bold leading-tight"><LeaveIcon className="size-9 shrink-0" /><span><Both words={PHONE.moveAway} /></span></p>
            <p className="flex items-center gap-3 text-xl font-bold leading-tight"><NoTouchIcon className="size-9 shrink-0" /><span><Both words={PHONE.touchNothing} /></span></p>
            {/* Not for a danger that could not be saved: then nobody has been told. */}
            {danger !== "unsaved" && <p className="flex items-center gap-3 text-lg font-bold leading-tight"><WrenchIcon className="size-9 shrink-0" /><span><Both words={danger === "here" ? HAZARD_TECHNICIAN_HERE : HAZARD_TECHNICIAN} /></span></p>}
            <a href={`tel:${EMERGENCY_NUMBER}`} className="flex min-h-14 items-center justify-center gap-3 rounded-md bg-white px-3 text-xl font-extrabold text-brick focus-visible:outline-white">
              <CallIcon className="size-7 shrink-0" /><span><Both words={PHONE.call} gap="inline" /></span></a>
          </div>
        </section>
      )}
      <section role="alert" className="bg-white p-5">
        <div className="mx-auto max-w-2xl space-y-4">
          <p className="space-y-1.5 text-2xl font-bold leading-snug"><Both words={wordsFor("data_unreachable")} /></p>
          <button type="button" aria-disabled={retrying || undefined} onClick={() => { if (!retrying) onRetry(); }}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-md bg-marigold px-4 text-xl font-bold hover:brightness-95">
            {retrying && <WaitIcon className="size-6" />}<span><Both words={retrying ? LINK.trying : LINK.tryAgain} gap="inline" /></span></button>
        </div>
      </section>
    </main>
  );
}

/**
 * Exactly over the header, so that it covers no button of the page, half or
 * whole. Any touch resumes (lib/client/store.ts). The button is there for those
 * who look for one, and for the keyboard.
 */
export function Paused({ seen }: { seen: ReactNode }) {
  return (
    <div role="status" data-testid="paused" data-resume="" className="absolute inset-x-0 bottom-0 h-12">
      <button type="button" className="on-dark flex size-full items-center justify-center gap-x-2 bg-ink px-2 text-[14px] font-bold leading-tight text-white lg:gap-x-3 lg:text-lg">
        <WaitIcon className="size-6 shrink-0 text-marigold" />
        <span className="flex flex-col whitespace-nowrap text-left lg:flex-row lg:gap-3"><Both words={LINK.paused} gap="inline" /></span>
        {seen !== null && <span className="text-sm font-semibold max-lg:hidden">{seen}</span>}
        <span className="ml-auto rounded border-2 border-marigold px-1 text-[11px] font-semibold leading-tight text-marigold lg:ml-0">Simulated data</span>
      </button>
    </div>
  );
}

export function Waking({ seen }: { seen: ReactNode }) {
  return (
    <p role="status" data-testid="waking" className="flex flex-wrap items-center justify-center gap-x-3 bg-unknown px-3 py-1.5 font-semibold text-white">
      <WaitIcon className="size-5" /><Both words={LINK.waking} gap="inline" />{seen}</p>
  );
}

const SHOWN_CHANGES = 3;

/** `compact`: beside the advice for a danger, which must keep its room down to the button for 112. */
export function Away({ changes, compact = false, onClose }: { changes: NonNullable<Snapshot["away"]>; compact?: boolean; onClose: () => void }) {
  return (
    <div role="status" data-testid="away" className={`flex shrink-0 items-center gap-3 border-b-2 border-steel-deep bg-marigold-tint px-3 leading-tight ${compact ? "py-1 text-sm" : "py-2"}`}>
      <div className={`min-w-0 flex-1 ${compact ? "max-h-24 overflow-y-auto" : ""}`} {...(compact ? { tabIndex: 0, role: "region", "aria-label": LINK.away.en } : {})}>
        <p className="font-bold"><Both words={LINK.away} gap="inline" /></p>
        <ul>{changes.slice(0, SHOWN_CHANGES).map((words) => <li key={words.en} className={compact ? "" : "mt-1"}><Both words={words} /></li>)}</ul>
        {changes.length > SHOWN_CHANGES && <p className="mt-1 text-sm"><Both words={LINK.more} /></p>}
      </div>
      <button type="button" className="min-h-11 shrink-0 rounded-md bg-ink px-4 font-semibold text-white" onClick={onClose}><Both words={LINK.okay} /></button>
    </div>
  );
}
