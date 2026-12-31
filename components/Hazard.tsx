import { useEffect, useRef, useState } from "react";
import { THRESHOLDS } from "../core/types";
import type { AppState, CaseStateView } from "../lib/engine";
import { INSTANT } from "../lib/client/taps";
import { PHONE } from "../lib/i18n/phone";
import type { Lang, Words } from "../lib/i18n/reasons";
import { useNow } from "./hooks";
import { CallIcon, HAZARD_ICONS, LeaveIcon, NoTouchIcon, WarningIcon, WrenchIcon } from "./icons";
import { Button } from "./ui";

/** Shares of a row of twelve, so that the list keeps its order, has no holes and stays short. */
const WIDTHS: Readonly<Record<string, string>> = { sparks: "col-span-5", swollen_or_hot: "col-span-7", electric_shock: "col-span-12" };
/** How long the question has to be in place before Yes, Not sure and No work. The server checks "No" again. */
const HAZARD_SETTLE_MS = 1_500;
/** "Send" and the countdown are equally wide, so "No" can never lie where "Send" was. */
export const SEND_WIDTH = "w-20 shrink-0";
/** The time there is to answer. Two clocks never agree to the second, so never show more. */
const LONGEST = THRESHOLDS.hazardQuestionTimeoutMs / 1000;

interface QuestionProps {
  readonly view: CaseStateView;
  readonly texts: AppState["hazardTexts"];
  readonly lang: Lang;
  readonly clockOffset: number;
  /** Why the last answer was not taken, or null. */
  readonly notice: Words | null;
  readonly onAnswer: (answer: string) => void;
}

/** The stored list. `instant`: counts at once, because a danger tapped by mistake is the safe mistake. */
function DangerItems({ items, lang, onPick, instant = false }: {
  items: AppState["hazardTexts"]["items"]; lang: Lang; onPick: (item: AppState["hazardTexts"]["items"][number]) => void; instant?: boolean;
}) {
  return items.map((item) => {
    const Icon = HAZARD_ICONS[item.id] ?? WarningIcon;
    return (
      <li key={item.id} id={`hazard-${item.id}`} className={WIDTHS[item.id] ?? "col-span-6"}>
        <button type="button" {...(instant ? INSTANT : {})} onClick={() => onPick(item)}
          className="flex h-full min-h-12 w-full items-center gap-2 rounded-md border-2 border-brick bg-white px-2 py-0.5 text-left font-semibold leading-tight hover:bg-brick-tint">
          <Icon className="size-6 shrink-0 text-brick" />
          <span className="first-letter:uppercase">{item[lang]}</span>
        </button>
      </li>
    );
  });
}

/** Opened by the partner, at any time. Here nothing was asked, so a tap needs the usual moment, and there is a way back. */
export function DangerList({ texts, lang, onPick, onClose }: { texts: AppState["hazardTexts"]; lang: Lang; onPick: (item: Words) => void; onClose: () => void }) {
  return (
    <div data-testid="danger-list" role="region" aria-label={PHONE.reportDanger[lang]} className="absolute inset-0 z-10 flex flex-col gap-2.5 overflow-y-auto border-[6px] border-brick bg-brick-tint p-3">
      <h3 className="flex items-start gap-2 text-xl font-bold leading-snug"><WarningIcon className="mt-0.5 size-7 shrink-0 text-brick" />{PHONE.tapWhatHappened[lang]}</h3>
      <ul className="grid grid-cols-12 gap-1.5"><DangerItems items={texts.items} lang={lang} onPick={onPick} /></ul>
      <Button always className="mt-auto min-h-12 text-lg" onClick={onClose}>{PHONE.back[lang]}</Button>
    </div>
  );
}

/**
 * The stored danger question. "No" clears a danger, so it works only once every
 * item of the list has been fully on the screen.
 */
export function HazardQuestion({ view, texts, lang, clockOffset, notice, onAnswer }: QuestionProps) {
  const now = useNow(250);
  const list = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const items = [...(list.current?.children ?? [])];
    const watcher = new IntersectionObserver(
      (entries) => {
        const shown = entries.filter((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.98);
        if (shown.length === 0) return;
        setSeen((known) => new Set([...known, ...shown.map((entry) => entry.target.id)]));
      },
      { threshold: [0.98, 1] },
    );
    for (const item of items) watcher.observe(item);
    return () => watcher.disconnect();
  }, []);

  const allSeen = texts.items.every((item) => seen.has(`hazard-${item.id}`));
  const deadline = view.hazard.deadlineServerTime;
  const left = deadline === null ? null : Math.min(LONGEST, Math.max(0, Math.ceil((deadline - now - clockOffset) / 1000)));
  const answer = (id: string) => texts.answers.find((each) => each.id === id)?.[lang] ?? id;
  const notReady = notice ?? (allSeen ? null : PHONE.seeAllFirst);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="hazard-question" data-settle-ms={HAZARD_SETTLE_MS}>
      <div data-scrolls="" tabIndex={0} role="region" aria-label={PHONE.danger[lang]} className="relative min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
        <div className="flex items-start gap-2">
          <WarningIcon className="mt-0.5 size-7 shrink-0 text-brick" />
          <h3 className="flex-1 text-xl font-bold leading-snug">{texts.question[lang]}</h3>
        </div>
        <p id="hazard-hint" className={notReady === null ? "text-ink-soft" : "font-semibold text-brick"}>{(notReady ?? PHONE.tapWhatHappened)[lang]}</p>
        <ul ref={list} className="grid grid-cols-12 gap-1.5">
          <DangerItems items={texts.items} lang={lang} onPick={(item) => onAnswer(item.id)} instant />
        </ul>
      </div>
      {/*
        The same two rows as below every other screen. "No" takes the place of
        the text field, never of a button, and the countdown that of "Send".
      */}
      <div className="space-y-1.5 border-t-2 border-steel p-2">
        <div className="grid grid-cols-2 gap-1.5">
          <Button always kind="danger" className="min-h-12 text-lg" onClick={() => onAnswer("yes")}>{answer("yes")}</Button>
          <Button always className="min-h-12 px-1 text-lg" onClick={() => onAnswer("not_sure")}>{answer("not_sure")}</Button>
        </div>
        <div className="flex gap-1.5">
          <Button className="h-12 min-w-0 flex-1 text-lg" disabled={!allSeen} onClick={() => onAnswer("no")} aria-describedby="hazard-hint">{answer("no")}</Button>
          <p role="timer" className={`${SEND_WIDTH} grid h-12 content-center rounded-md bg-brick text-center text-white`}>
            <span className="figures block text-2xl font-bold leading-none" data-testid="countdown">{left}</span>
            <span className="text-[13px] leading-none">{PHONE.seconds[lang]}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

/** Move away, touch nothing, call 112. Nothing else to do on this screen. */
export function HazardScreen({ emergencyNumber, lang, technician, message }: { emergencyNumber: string; lang: Lang; technician: Words; message: Words }) {
  const steps = [
    { Icon: LeaveIcon, text: PHONE.moveAway[lang] },
    { Icon: NoTouchIcon, text: PHONE.touchNothing[lang] },
    { Icon: WrenchIcon, text: technician[lang] },
  ];
  return (
    <div role="alert" data-testid="hazard" className="-m-3 flex min-h-[calc(100%+1.5rem)] flex-col gap-3 bg-brick p-4 text-white">
      <h3 className="flex items-center gap-2 text-4xl font-extrabold"><WarningIcon className="size-11" />{PHONE.danger[lang]}</h3>
      <ul className="space-y-3">
        {steps.map(({ Icon, text }) => (
          <li key={text} className="flex items-center gap-3 text-[22px] font-bold leading-tight"><Icon className="size-11 shrink-0" />{text}</li>
        ))}
      </ul>
      <a {...INSTANT} href={`tel:${emergencyNumber}`}
        className="mt-auto flex min-h-16 items-center justify-center gap-3 rounded-md bg-white text-2xl font-extrabold text-brick focus-visible:outline-white">
        <CallIcon className="size-8" />{PHONE.call[lang]}
      </a>
      <p className="sr-only">{message[lang]}</p>
    </div>
  );
}
