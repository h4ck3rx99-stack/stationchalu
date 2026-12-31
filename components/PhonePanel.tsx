import { useEffect, useRef, useState, type ReactNode } from "react";
import { FALLBACK_ACKNOWLEDGEMENTS, FALLBACK_GREETINGS, hazardQuestionSpeech } from "../core/safety/templates";
import { NOT_SURE_ANSWER, type CheckDefinition } from "../core/types";
import type { AppState, CaseStateView } from "../lib/engine";
import type { Command, Refused, Sent } from "../lib/client/store";
import { INSTANT } from "../lib/client/taps";
import { clockText, currentCase, momentKey, phoneScreen } from "../lib/client/view";
import { PHONE, QUICK_REPORTS } from "../lib/i18n/phone";
import { reasonWords, replyWords, type Lang, type Words } from "../lib/i18n/reasons";
import { HazardQuestion, HazardScreen, SEND_WIDTH } from "./Hazard";
import { CheckIcon, CrossIcon, WaitIcon, WrenchIcon } from "./icons";
import { Listen } from "./Listen";
import { Meter, isMeterUnit } from "./Meter";
import { Button } from "./ui";

interface Props {
  readonly state: AppState;
  readonly view: CaseStateView | null;
  readonly refused: Refused | null;
  readonly clockOffset: number;
  /** True while the server cannot be reached. */
  readonly offline: boolean;
  readonly send: (command: Command) => Promise<Sent> | undefined;
}

/** What the voice reads for a check: the hint, the instruction, then the answers. */
function checkSpeech(check: CheckDefinition, view: CaseStateView, lang: Lang): string {
  const text = lang === "hi" ? check.textHi : check.textEn;
  const answers = check.answers.map((each) => (lang === "hi" ? each.labelHi : each.labelEn)).join(", ");
  return [followUpWords(view)?.[lang], text, view.checkHint?.[lang], answers].filter(Boolean).join(" ");
}
function followUpWords(view: CaseStateView): Words | null {
  if (view.checkFollowUp === "ask_again") return PHONE.askAgain;
  return view.checkFollowUp === "ask_again_not_full" ? PHONE.askAgainNotFull : null;
}

/** One big line, one small line, and room for more. */
function Message({ icon, title, why, children }: { icon?: ReactNode; title: string; why: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      {icon}
      <h3 className="text-[26px] font-bold leading-tight">{title}</h3>
      <p className="text-lg leading-snug text-ink-soft">{why}</p>
      {children}
    </div>
  );
}

function Check({ check, view, lang, isFix, onAnswer }: {
  check: CheckDefinition; view: CaseStateView; lang: Lang; isFix: boolean; onAnswer: (answer: string) => void;
}) {
  const again = followUpWords(view);
  return (
    <div className="flex flex-col gap-2.5" data-testid="check">
      <div className="flex items-center gap-3">
        {/* Drawn in our own files; the words beside it say the same. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/${check.picture}.svg`} alt="" width={112} height={84} className="h-auto w-22 shrink-0 lg:w-28 rounded-md border-2 border-steel-deep bg-white" />
        <p className="text-lg font-semibold leading-snug">{PHONE[isFix ? "fixNow" : "checkNow"][lang]}</p>
      </div>
      {again !== null && <p className="rounded-md bg-marigold-tint px-2.5 py-1.5 font-semibold leading-snug">{again[lang]}</p>}
      <h3 className="text-[22px] font-bold leading-snug">{lang === "hi" ? check.textHi : check.textEn}</h3>
      {view.checkHint !== null && <p className="text-lg leading-snug text-ink-soft">{view.checkHint[lang]}</p>}
      <div className="grid grid-cols-2 gap-2">
        {check.answers.map((answer, index) => (
          <Button key={answer.id} kind={answer.id === NOT_SURE_ANSWER ? "plain" : "act"} onClick={() => onAnswer(answer.id)}
            className={`min-h-14 px-2 text-lg ${index === check.answers.length - 1 && check.answers.length % 2 === 1 ? "col-span-2 min-h-12" : ""}`}>
            {lang === "hi" ? answer.labelHi : answer.labelEn}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** "Fixed" while the readings say otherwise. It covers the phone until it is read. */
function Refusal({ refused, lang, onClose }: { refused: Refused; lang: Lang; onClose: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // Without scrolling: the headline has to stay in view on a small phone.
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  const { reason } = refused;
  return (
    <div role="alertdialog" aria-labelledby="refusal-title" aria-describedby="refusal-why" data-testid="refusal"
      className="absolute inset-0 z-10 flex flex-col gap-2.5 overflow-y-auto border-[6px] border-brick bg-brick-tint p-3.5">
      <h3 id="refusal-title" className="flex items-center gap-2 text-[30px] font-extrabold leading-tight text-brick">
        <CrossIcon className="size-9 shrink-0" />{PHONE.notFixed[lang]}
      </h3>
      {typeof reason.measured === "number" && isMeterUnit(reason.unit) && (
        <div className="flex items-center gap-3">
          <Meter value={reason.measured} unit={reason.unit} className="w-44 shrink-0" />
          <p className="font-bold leading-tight">
            <span className="figures block text-6xl font-extrabold leading-none">{Math.round(reason.measured * 10) / 10} {reason.unit}</span>
            {reason.unit === "A" && <span className="text-base">{PHONE.needsCurrent[lang]}</span>}
          </p>
        </div>
      )}
      <div id="refusal-why" className="space-y-1.5">
        <p className="text-2xl font-bold leading-snug">{reasonWords(reason)[lang]}</p>
        <p className="text-lg leading-snug">{PHONE.notFixedWhy[lang]}</p>
      </div>
      <Button ref={button} local kind="plain" className="mt-auto min-h-14 text-xl" onClick={onClose}>{PHONE.understood[lang]}</Button>
    </div>
  );
}

function Verifying({ view, lang }: { view: CaseStateView; lang: Lang }) {
  const { checklist } = view;
  const [action] = checklist?.actions ?? [];
  const held = checklist?.heldSimMs ?? 0;
  const [failure] = checklist?.failures ?? [];
  if (action !== undefined) {
    return <Message icon={<WaitIcon className="size-10" />} title={action.text[lang]} why={PHONE.checkingWhy[lang]} />;
  }
  return (
    <Message icon={<WaitIcon className="size-10" />} title={PHONE.checking[lang]} why={PHONE.checkingWhy[lang]}>
      <p className="flex items-baseline gap-2"><span className="figures text-5xl font-bold leading-none">{clockText(held, true)}</span><span className="text-lg">{PHONE.held[lang]}</span></p>
      {failure !== undefined && failure.code !== "good_so_far" && <p className="text-lg font-semibold leading-snug">{reasonWords(failure)[lang]}</p>}
    </Message>
  );
}

export function PhonePanel({ state, view, refused: latest, clockOffset, offline, send }: Props) {
  const [lang, setLang] = useState<Lang>("hi");
  const [text, setText] = useState("");
  /** The partner's last words, and what became of the last tap. */
  const [said, setSaid] = useState<{ text: string; caseId: string | null } | null>(null);
  const [told, setTold] = useState<{ words: Words; moment: string; offline: boolean; refused: boolean } | null>(null);
  const [readId, setReadId] = useState(0);
  const screen = phoneScreen(view);
  const caseId = view?.id ?? null;
  // Only while the readings still show the fault. After that it is history, on the case screen.
  const refused = latest?.past === false ? latest : null;
  // A notice belongs to the moment it was made for: "no internet" to being offline, the rest to one instruction.
  const notice = told !== null && (told.offline ? offline : told.moment === momentKey(view)) ? told.words : null;

  const act = async (command: Command, done: Words | null = null): Promise<Sent | undefined> => {
    const sent = send(command);
    if (sent === undefined) return undefined;
    setTold(null);
    const reply = await sent;
    const moment = momentKey(reply?.state === undefined ? view : currentCase(reply.state));
    const words = reply?.ok
      ? (reply.reason?.code === "technician_already_sent" ? replyWords(reply) : done)
      // A contradicted "Fixed" has a screen of its own.
      : reply?.error?.code === "still_broken" ? null : replyWords(reply);
    if (words !== null) setTold({ words, moment, offline: reply === null, refused: reply?.ok !== true });
    return reply;
  };
  const report = async (words: string): Promise<void> => {
    if (words.trim() === "") return;
    const reply = await act({ type: "report", text: words }, FALLBACK_ACKNOWLEDGEMENTS[0]);
    if (!reply?.ok) return;
    setText("");
    setSaid({ text: words, caseId: reply.state === undefined ? null : (currentCase(reply.state)?.id ?? null) });
  };

  const job = state.jobCards.find((card) => card.id === view?.jobCardId);
  const onSite = job?.status === "on_site";
  const check = screen === "check" ? view?.currentCheck : screen === "fix" ? view?.partnerFix : null;
  const isDanger = screen === "hazard_question" || screen === "hazard";
  const canSayFixed = ["check", "fix", "please_wait", "waiting_power", "technician"].includes(screen);

  const message: { title: Words; why: Words } | null =
    screen === "please_wait" ? { title: PHONE.pleaseWait, why: PHONE.pleaseWaitWhy }
      : screen === "waiting_power" ? { title: PHONE.waitingPower, why: PHONE.waitingPowerWhy }
        : screen === "closed" ? { title: PHONE.closed, why: PHONE.closedWhy }
          : screen !== "technician" ? null
            : view?.noTechnicianFree ? { title: PHONE.technicianNone, why: PHONE.technicianNoneWhy }
              : { title: onSite ? PHONE.technicianHere : PHONE.technicianComing, why: PHONE.technicianWhy };

  const speech =
    screen === "hazard_question" ? hazardQuestionSpeech(lang)
      : screen === "hazard" ? state.hazardTexts.message[lang]
        : refused !== null && refused.id !== readId ? `${PHONE.notFixed[lang]}। ${reasonWords(refused.reason)[lang]} ${PHONE.notFixedWhy[lang]}`
          : check && view ? checkSpeech(check, view, lang)
            : screen === "verifying" ? `${view?.checklist?.actions[0]?.text[lang] ?? PHONE.checking[lang]} ${PHONE.checkingWhy[lang]}`
              : message !== null ? `${message.title[lang]} ${message.why[lang]}`
                : `${FALLBACK_GREETINGS[0][lang]} ${PHONE.whatIsWrong[lang]} ${PHONE.tapOrWrite[lang]}`;

  return (
    <div lang={lang} data-testid="phone" data-screen={screen}
      className="flex h-full flex-col overflow-hidden bg-enamel lg:rounded-[26px] lg:border-[7px] lg:border-ink">
      <div className="flex items-center gap-1.5 border-b-2 border-steel px-2.5 py-1">
        <h2 className="sr-only">{PHONE.title[lang]}</h2>
        {state.basicMode && <p title={PHONE.basicModeWhy[lang]} className="mr-auto text-sm font-semibold text-ink-soft">{PHONE.basicMode[lang]}</p>}
        <Listen key={speech} text={speech} lang={lang} />
        <Button local {...INSTANT} className="h-11 px-3" lang={lang === "hi" ? "en" : "hi"} onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{PHONE.otherLanguage[lang]}</Button>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {screen === "hazard_question" && view !== null ? (
          <HazardQuestion key={`${view.id} ${view.hazard.deadlineServerTime}`} view={view} texts={state.hazardTexts} lang={lang}
            clockOffset={clockOffset} notice={told?.refused ? notice : null} onAnswer={(answer) => void act({ type: "answer_hazard_question", caseId, answer })} />
        ) : (
          <div data-scrolls="" className="relative min-h-0 flex-1 overflow-y-auto p-3" tabIndex={0} aria-live="polite" role="region" aria-label={PHONE.title[lang]}>
            {screen === "hazard" && <HazardScreen texts={state.hazardTexts} lang={lang} sent={view?.noTechnicianFree !== true} />}
            {screen === "home" && (
              <div className="flex flex-col gap-2.5">
                <p className="text-lg text-ink-soft">{FALLBACK_GREETINGS[0][lang]}</p>
                <h3 className="text-[28px] font-bold leading-tight">{PHONE.whatIsWrong[lang]}</h3>
                {QUICK_REPORTS.map((each) => (
                  <Button key={each.en} className="min-h-14 justify-start px-3 text-left text-lg" onClick={() => report(each[lang])}>{each[lang]}</Button>
                ))}
                <p className="text-ink-soft">{PHONE.tapOrWrite[lang]}</p>
              </div>
            )}
            {!isDanger && said !== null && said.caseId === caseId && screen !== "home" && screen !== "closed" && (
              <p className="mb-2.5 ml-8 rounded-lg rounded-br-none bg-steel px-3 py-1.5 leading-snug">
                <span className="sr-only">{PHONE.youSaid[lang]}: </span>{said.text}
              </p>
            )}
            {!isDanger && notice !== null && <p role="status" className="mb-2.5 rounded-md bg-marigold-tint px-2.5 py-1.5 font-semibold leading-snug">{notice[lang]}</p>}
            {!isDanger && refused !== null && refused.id === readId && (
              <p className="mb-2.5 flex items-center gap-2 rounded-md bg-brick-tint px-2.5 py-1.5 font-semibold leading-snug text-brick">
                <CrossIcon className="size-5 shrink-0" />{reasonWords(refused.reason)[lang]}
              </p>
            )}
            {check && view && (
              <Check check={check} view={view} lang={lang} isFix={screen === "fix"}
                onAnswer={(answer) => act({ type: "answer_check", caseId, checkId: check.id, answer })} />
            )}
            {screen === "verifying" && view !== null && <Verifying view={view} lang={lang} />}
            {message !== null && (
              <Message title={message.title[lang]} why={message.why[lang]}
                icon={screen === "closed" ? <CheckIcon className="size-14 rounded-full bg-leaf p-2.5 text-white" />
                  : screen === "technician" ? <WrenchIcon className="size-12" /> : <WaitIcon className="size-12" />}>
                {screen === "closed" && <p className="text-lg">{PHONE.newProblem[lang]}</p>}
              </Message>
          )}
        </div>
        )}

        {!isDanger && (
          <div className="space-y-1.5 border-t-2 border-steel p-2">
            {canSayFixed && (
              <div className="grid grid-cols-2 gap-1.5">
                <Button kind={check ? "plain" : "act"} className="min-h-12 px-2 text-lg" onClick={() => act({ type: "say_fixed", caseId })}><CheckIcon />{PHONE.fixed[lang]}</Button>
                <Button className="min-h-12 px-1 text-base" onClick={() => act({ type: "request_technician", caseId }, PHONE.technicianAsked)}>{PHONE.callTechnician[lang]}</Button>
              </div>
            )}
            <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); void report(text); }}>
              <input value={text} onChange={(event) => setText(event.target.value)} maxLength={500} enterKeyHint="send"
                aria-label={PHONE.write[lang]} placeholder={PHONE.write[lang]}
                className="h-12 min-w-0 flex-1 rounded-md border-2 border-ink-soft bg-white px-3 text-lg placeholder:text-ink-soft" />
              <Button type="submit" className={`${SEND_WIDTH} h-12 text-lg`}>{PHONE.send[lang]}</Button>
            </form>
          </div>
        )}
        {refused !== null && refused.id !== readId && !isDanger && <Refusal key={refused.id} refused={refused} lang={lang} onClose={() => setReadId(refused.id)} />}
      </div>
    </div>
  );
}
