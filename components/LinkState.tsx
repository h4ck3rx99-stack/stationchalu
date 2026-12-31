import { useEffect, useRef, type ReactNode } from "react";
import {
  EMERGENCY_NUMBER, HAZARD_ITEMS, HAZARD_NOT_SENT, HAZARD_QUESTION, HAZARD_TECHNICIAN, HAZARD_TECHNICIAN_HERE, MESSAGE_NOT_SENT,
} from "../core/safety/templates";
import type { DangerHelp, Snapshot } from "../lib/client/store";
import { INSTANT, guardTaps } from "../lib/client/taps";
import { LINK } from "../lib/i18n/link";
import { PHONE } from "../lib/i18n/phone";
import { wordsFor, type Lang, type Words } from "../lib/i18n/reasons";
import { CallIcon, HAZARD_ICONS, LeaveIcon, NoTouchIcon, WaitIcon, WarningIcon, WrenchIcon } from "./icons";
import { Listen } from "./Listen";

const Both = ({ words, gap = "block" }: { words: Words; gap?: "block" | "inline" }) => (
  <><span lang="hi" className={gap}>{words.hi}</span>{" "}<span lang="en" className={gap}>{words.en}</span></>
);

function Call112({ className }: { className: string }) {
  return (
    <a {...INSTANT} href={`tel:${EMERGENCY_NUMBER}`} className={`flex min-h-14 items-center justify-center gap-3 rounded-md px-3 text-xl font-extrabold ${className}`}>
      <CallIcon className="size-7 shrink-0" /><span><Both words={PHONE.call} gap="inline" /></span></a>
  );
}

/** Only stored lines, and only what is known about the technician. */
const HELP_LINES = { arranging: HAZARD_TECHNICIAN, here: HAZARD_TECHNICIAN_HERE, asking: null } as const;

/** Nobody has been told, so the partner has to call: that comes first, for the eye and for the voice. */
function UnsentDanger() {
  const { first, rest } = HAZARD_NOT_SENT;
  const speech = (lang: Lang): string => `${first[lang]} ${rest[lang]} ${PHONE.touchNothing[lang]}${lang === "hi" ? "।" : "."}`;
  return (
    <section role="alert" data-testid="outage-danger" className="bg-brick p-3 text-white">
      <div className="mx-auto max-w-2xl space-y-2.5">
        <h2 className="space-y-1 text-[27px] font-extrabold leading-[1.15]"><Both words={first} /></h2>
        <Call112 className="bg-white text-brick focus-visible:outline-white" />
        <p className="flex items-center gap-3 text-lg font-bold leading-tight"><NoTouchIcon className="size-8 shrink-0" /><span><Both words={PHONE.touchNothing} /></span></p>
        <p className="flex items-center gap-3 text-lg font-bold leading-tight"><LeaveIcon className="size-8 shrink-0" /><span><Both words={PHONE.moveAway} /></span></p>
        <p className="space-y-1 text-base font-semibold leading-tight"><Both words={rest} /></p>
        <div className="flex gap-2"><Listen text={speech("hi")} lang="hi" /><Listen text={speech("en")} lang="en" /></div>
      </div>
    </section>
  );
}

function DangerAdvice({ help }: { help: Exclude<DangerHelp, "unsaved"> }) {
  const line = HELP_LINES[help];
  return (
    <section role="alert" data-testid="outage-danger" className="bg-brick p-4 text-white">
      <div className="mx-auto max-w-2xl space-y-3">
        <h2 className="flex items-center gap-2 text-2xl font-extrabold leading-tight"><WarningIcon className="size-9 shrink-0" /><span><Both words={LINK.danger} /></span></h2>
        <p className="flex items-center gap-3 text-xl font-bold leading-tight"><LeaveIcon className="size-9 shrink-0" /><span><Both words={PHONE.moveAway} /></span></p>
        <p className="flex items-center gap-3 text-xl font-bold leading-tight"><NoTouchIcon className="size-9 shrink-0" /><span><Both words={PHONE.touchNothing} /></span></p>
        {line !== null && <p className="flex items-center gap-3 text-lg font-bold leading-tight"><WrenchIcon className="size-9 shrink-0" /><span><Both words={line} /></span></p>}
        <Call112 className="bg-white text-brick focus-visible:outline-white" />
      </div>
    </section>
  );
}

/** Words that nobody has judged yet. If they speak of a danger, one tap says so, and the number is there already. */
function UnsentMessage({ onDanger }: { onDanger: (item: Words) => void }) {
  const panel = useRef<HTMLElement>(null);
  // It appears under the finger that has just tapped "Send".
  useEffect(() => (panel.current === null ? undefined : guardTaps(panel.current)), []);
  return (
    <section ref={panel} role="alert" data-testid="unsent-message" className="bg-white p-4">
      <div data-offer="dangers" className="mx-auto max-w-2xl space-y-3">
        <p className="space-y-1 text-lg font-bold leading-tight"><Both words={MESSAGE_NOT_SENT} /></p>
        <Call112 className="bg-brick text-white" />
        <h2 className="space-y-1 text-lg font-bold leading-tight"><Both words={HAZARD_QUESTION} /></h2>
        <ul className="space-y-1.5">
          {HAZARD_ITEMS.map((item) => {
            const Icon = HAZARD_ICONS[item.id] ?? WarningIcon;
            return (
              <li key={item.id}><button type="button" onClick={() => onDanger(item)}
                className="flex min-h-12 w-full items-center gap-3 rounded-md border-2 border-brick bg-white px-3 py-1 text-left font-semibold leading-tight">
                <Icon className="size-7 shrink-0 text-brick" /><span><Both words={item} /></span></button></li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** True when nothing of the page may show: there is no data, or something important has not been sent. */
export const isCovered = ({ link, unsent }: Snapshot): boolean => link === "unreachable" || unsent !== null;

/** Takes the place of the whole screen: without data, nothing on it may pass for the station as it is. */
export function Outage({ snapshot, onRetry, onDanger }: { snapshot: Snapshot; onRetry: () => void; onDanger: (item: Words) => void }) {
  const { danger, link, unsent, retrying, waking } = snapshot;
  const help = danger ?? (unsent === "danger" ? "unsaved" : null);
  const why = link === "offline" ? "offline" : link === "unreachable" ? "data_unreachable" : null;
  return (
    <main data-testid="outage" className="min-h-0 flex-1 overflow-y-auto">
      {help === "unsaved" ? <UnsentDanger /> : help !== null && <DangerAdvice help={help} />}
      {help === null && unsent === "message" && <UnsentMessage onDanger={onDanger} />}
      {(why !== null || waking) && (
        <section role="alert" className="bg-white p-5">
          <div className="mx-auto max-w-2xl space-y-4">
            <p className="space-y-1.5 text-2xl font-bold leading-snug"><Both words={why === null ? LINK.waking : wordsFor(why)} /></p>
            {why !== null && <button type="button" aria-disabled={retrying || undefined} onClick={() => { if (!retrying) onRetry(); }}
              className="flex min-h-14 w-full items-center justify-center gap-2 rounded-md bg-marigold px-4 text-xl font-bold hover:brightness-95">
              {retrying && <WaitIcon className="size-6" />}<span><Both words={retrying ? LINK.trying : LINK.tryAgain} gap="inline" /></span></button>}
          </div>
        </section>
      )}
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
