import { useEffect, useRef, useState } from "react";
import { THRESHOLDS } from "../core/types";
import type { AppState, CaseStateView } from "../lib/engine";
import { PHONE } from "../lib/i18n/phone";
import type { Lang } from "../lib/i18n/reasons";
import { useNow } from "./hooks";
import { CallIcon, HAZARD_ICONS, LeaveIcon, NoTouchIcon, WarningIcon, WrenchIcon } from "./icons";
import { Button } from "./ui";

/** Items on a row of their own, so that the list keeps its order and has no holes. */
const WIDE: ReadonlySet<string> = new Set(["sparks", "swollen_or_hot", "electric_shock"]);
/** The time there is to answer. Two clocks never agree to the second, so never show more. */
const LONGEST = THRESHOLDS.hazardQuestionTimeoutMs / 1000;

interface QuestionProps {
  readonly view: CaseStateView;
  readonly texts: AppState["hazardTexts"];
  readonly lang: Lang;
  readonly clockOffset: number;
  readonly onAnswer: (answer: string) => void;
}

/**
 * The stored danger question. "No" clears a danger, so it works only once every
 * item of the list has been fully on the screen.
 */
export function HazardQuestion({ view, texts, lang, clockOffset, onAnswer }: QuestionProps) {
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
  return (
    <div className="flex min-h-full flex-col gap-2" data-testid="hazard-question">
      <div className="flex items-start gap-2">
        <WarningIcon className="mt-0.5 size-8 shrink-0 text-brick" />
        <h3 className="flex-1 text-xl font-bold leading-snug">{texts.question[lang]}</h3>
        {left !== null && (
          <p role="timer" className="shrink-0 rounded-md bg-brick px-2 py-1 text-center text-white">
            <span className="figures block text-2xl font-bold leading-none" data-testid="countdown">{left}</span>
            <span className="text-[13px] leading-none">{PHONE.seconds[lang]}</span>
          </p>
        )}
      </div>
      <p className="text-ink-soft">{PHONE.tapWhatHappened[lang]}</p>
      <ul ref={list} className="grid grid-cols-2 gap-1.5">
        {texts.items.map((item) => {
          const Icon = HAZARD_ICONS[item.id] ?? WarningIcon;
          return (
            <li key={item.id} id={`hazard-${item.id}`} className={WIDE.has(item.id) ? "col-span-2" : ""}>
              <button type="button" onClick={() => onAnswer(item.id)}
                className="flex min-h-12 w-full items-center gap-2 rounded-md border-2 border-brick bg-white px-2 py-1 text-left font-semibold leading-tight hover:bg-brick-tint">
                <Icon className="size-7 shrink-0 text-brick" />
                <span className="first-letter:uppercase">{item[lang]}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto grid grid-cols-3 gap-1.5">
        {texts.answers.map((answer) => (
          <Button key={answer.id} kind={answer.id === "yes" ? "danger" : "plain"} className="min-h-14 px-1 text-lg"
            disabled={answer.id === "no" && !allSeen} onClick={() => onAnswer(answer.id)}
            aria-describedby={answer.id === "no" && !allSeen ? "see-all-first" : undefined}>
            {answer[lang]}
          </Button>
        ))}
      </div>
      {!allSeen && <p id="see-all-first" className="text-center text-sm font-semibold text-brick">{PHONE.seeAllFirst[lang]}</p>}
    </div>
  );
}

/** Move away, touch nothing, call 112. Nothing else to do on this screen. */
export function HazardScreen({ texts, lang, sent }: { texts: AppState["hazardTexts"]; lang: Lang; sent: boolean }) {
  const steps = [
    { Icon: LeaveIcon, text: PHONE.moveAway[lang] },
    { Icon: NoTouchIcon, text: PHONE.touchNothing[lang] },
    { Icon: WrenchIcon, text: sent ? PHONE.technicianSent[lang] : PHONE.technicianNone[lang] },
  ];
  return (
    <div role="alert" data-testid="hazard" className="-m-3 flex min-h-[calc(100%+1.5rem)] flex-col gap-3 bg-brick p-4 text-white">
      <h3 className="flex items-center gap-2 text-4xl font-extrabold"><WarningIcon className="size-11" />{PHONE.danger[lang]}</h3>
      <ul className="space-y-3">
        {steps.map(({ Icon, text }) => (
          <li key={text} className="flex items-center gap-3 text-2xl font-bold leading-tight"><Icon className="size-11 shrink-0" />{text}</li>
        ))}
      </ul>
      <a href={`tel:${texts.emergencyNumber}`}
        className="mt-auto flex min-h-16 items-center justify-center gap-3 rounded-md bg-white text-2xl font-extrabold text-brick focus-visible:outline-white">
        <CallIcon className="size-8" />{PHONE.call[lang]}
      </a>
      <p className="sr-only">{texts.message[lang]}</p>
    </div>
  );
}
