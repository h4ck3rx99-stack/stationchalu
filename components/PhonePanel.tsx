import { useEffect, useRef, useState, type ReactNode } from "react";
import { CHECKS } from "../core/safety/checks";
import { FALLBACK_ACKNOWLEDGEMENTS, FALLBACK_GREETINGS, HAZARD_TECHNICIAN, HAZARD_TECHNICIAN_HERE, POWER_QUESTION, hazardMessage, hazardQuestionSpeech } from "../core/safety/templates";
import { NOT_SURE_ANSWER, type CheckDefinition } from "../core/types";
import type { AppState, CaseStateView } from "../lib/engine";
import type { Command, Refused, Sent } from "../lib/client/store";
import { INSTANT } from "../lib/client/taps";
import { answerCheck, answerDanger, answerPower, clockText, currentCase, momentKey, phoneScreen, type PhoneScreen } from "../lib/client/view";
import { PHONE, QUICK_REPORTS } from "../lib/i18n/phone";
import { reasonWords, replyWords, type Lang, type Words } from "../lib/i18n/reasons";
import { useNow } from "./hooks";
import { DangerList, HazardQuestion, HazardScreen, SEND_WIDTH } from "./Hazard";
import { CheckIcon, CrossIcon, WaitIcon, WarningIcon, WrenchIcon } from "./icons";
import { Listen } from "./Listen";
import { Meter, isMeterUnit } from "./Meter";
import { Button } from "./ui";

/** Our assumption: nobody reads a refusal in less. */
const READABLE_MS = 6_000;

interface Props {
  readonly state: AppState;
  readonly view: CaseStateView | null;
  readonly refused: Refused | null;
  readonly clockOffset: number;
  /** True while the server cannot be reached. */
  readonly offline: boolean;
  readonly send: (command: Command) => Promise<Sent> | undefined;
  /** Reports a danger in the words of the list. It waits for nobody. */
  readonly onDanger: (item: Words) => void;
}

/** What is shown as a question with a picture and big answers: an approved check, or the one about the power. */
type Question = Pick<CheckDefinition, "picture" | "textHi" | "textEn" | "answers">;

/** What the voice reads for a check: the hint, the instruction, then the answers. */
function checkSpeech(check: Question, view: CaseStateView, lang: Lang): string {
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

/** What became of the last tap: a refusal that still holds, or a short word. */
function News({ refused, notice, lang }: { refused: Refused | null; notice: Words | null; lang: Lang }) {
  if (notice !== null) return <p role="status" className="rounded-md bg-marigold-tint px-2 py-1 font-semibold leading-tight">{notice[lang]}</p>;
  if (refused === null) return null;
  return (
    <p className="flex items-center gap-1.5 rounded-md bg-brick-tint px-2 py-1 font-semibold leading-tight text-brick">
      <CrossIcon className="size-5 shrink-0" />
      <span><span className="figures">{clockText(refused.at)}</span>: {reasonWords(refused.reason)[lang]}</span>
    </p>
  );
}

function Check({ check, view, lang, heading, news, onAnswer }: {
  check: Question; view: CaseStateView; lang: Lang; heading: Words; news: ReactNode; onAnswer: (answer: string) => void;
}) {
  const again = followUpWords(view);
  return (
    <div className="flex flex-col gap-2.5" data-testid="check">
      {/* As high as the picture, always: news takes the place of the words, so the answers below never move. */}
      <div className="flex h-[4.75rem] items-center gap-3 lg:h-[5.5rem]">
        {/* Drawn in our own files; the words beside it say the same. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/${check.picture}.svg`} alt="" width={112} height={84} className="h-auto w-22 shrink-0 lg:w-28 rounded-md border-2 border-steel-deep bg-white" />
        {news ?? <p className="text-lg font-semibold leading-snug">{heading[lang]}</p>}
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
        <CrossIcon className="size-9 shrink-0" />{PHONE[refused.past ? "wasNotFixed" : "notFixed"][lang]}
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
      <Button ref={button} always kind="plain" className="mt-auto min-h-14 text-xl" onClick={onClose}>{PHONE.understood[lang]}</Button>
    </div>
  );
}

function Verifying({ view, lang, news }: { view: CaseStateView; lang: Lang; news: ReactNode }) {
  const { checklist } = view;
  const [action] = checklist?.actions ?? [];
  const held = checklist?.heldSimMs ?? 0;
  const [failure] = checklist?.failures ?? [];
  if (action !== undefined) {
    return <Message icon={<WaitIcon className="size-10" />} title={action.text[lang]} why={PHONE.checkingWhy[lang]}>{news}</Message>;
  }
  return (
    <Message icon={<WaitIcon className="size-10" />} title={PHONE.checking[lang]} why={PHONE.checkingWhy[lang]}>
      <p className="flex items-baseline gap-2"><span className="figures text-5xl font-bold leading-none">{clockText(held, true)}</span><span className="text-lg">{PHONE.held[lang]}</span></p>
      {failure !== undefined && failure.code !== "good_so_far" && <p className="text-lg font-semibold leading-snug">{reasonWords(failure)[lang]}</p>}
      {news}
    </Message>
  );
}

const isDangerScreen = (screen: PhoneScreen): boolean => screen === "hazard_question" || screen === "hazard";

export function PhonePanel({ state, view, refused: latest, clockOffset, offline, send, onDanger }: Props) {
  const [lang, setLang] = useState<Lang>("hi");
  const [text, setText] = useState("");
  /** The partner's last words, and what became of the last tap. */
  const [said, setSaid] = useState<{ text: string; caseId: string | null } | null>(null);
  const [told, setTold] = useState<{ words: Words; moment: string; offline: boolean; refused: boolean } | null>(null);
  const [readId, setReadId] = useState(0);
  const [picking, setPicking] = useState(false);
  const screen = phoneScreen(view);
  const caseId = view?.id ?? null;
  const now = useNow(500);
  // Until the fault is really repaired. After that it is history, on the case screen.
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
    if (words !== null) setTold({ words, moment, offline: reply === null || reply.queued === true, refused: reply?.ok !== true });
    return reply;
  };
  const report = async (words: string): Promise<void> => {
    if (words.trim() === "") return;
    const reply = await act({ type: "report", text: words }, FALLBACK_ACKNOWLEDGEMENTS[0]);
    // It is sent again by itself, so it must not be there to be sent once more.
    if (reply?.queued) setText("");
    if (!reply?.ok) return;
    setText("");
    setSaid({ text: words, caseId: reply.state === undefined ? null : (currentCase(reply.state)?.id ?? null) });
  };

  const job = state.jobCards.find((card) => card.id === view?.jobCardId);
  const onSite = job?.status === "on_site";
  const called = onSite || job?.status === "en_route" || job?.status === "assigned";
  /** Only what is known of the technician: called, there, or not to be had. */
  const technician: Words = onSite ? PHONE.technicianHere : called ? PHONE.technicianComing
    : view?.noTechnicianFree ? PHONE.technicianNone : PHONE.technicianNeeded;
  const check = screen === "check" ? view?.currentCheck : screen === "fix" ? view?.partnerFix : null;
  /** In a danger, one stored line for the screen and the voice. */
  const dangerTechnician = onSite ? HAZARD_TECHNICIAN_HERE : HAZARD_TECHNICIAN;
  const dangerMessage = hazardMessage(dangerTechnician);
  const isDanger = isDangerScreen(screen);
  /** The partner has opened the list of dangers. A danger that is open already has its own screen. */
  const listOpen = picking && !isDanger;
  const powerQuestion: Question = view?.power?.question?.about === "neighbours" ? CHECKS.check_neighbour_power : POWER_QUESTION;
  const canSayFixed = ["check", "fix", "please_wait", "power_question", "waiting_power", "technician"].includes(screen);

  // The big refusal also stays long enough to be read.
  const readable = latest !== null && (!latest.past || now - latest.shownAt < READABLE_MS);
  const overlay = readable && latest.id !== readId && !isDanger ? latest : null;
  /** What can be tapped now, by meaning. Any change makes the phone wait a moment (lib/client/taps.ts). */
  const offer = [
    caseId, screen, check?.id, view?.questionId, view?.hazard.questionId, view?.power?.question?.questionId, view?.round, view?.checksThisCase, overlay?.id, called, listOpen,
  ].join(" ");

  const dismissed = refused !== null && refused.id === readId ? refused : null;
  const news = notice === null && dismissed === null ? null : <News refused={dismissed} notice={notice} lang={lang} />;

  const message: { title: Words; why: Words } | null =
    screen === "please_wait" ? { title: PHONE.pleaseWait, why: PHONE.pleaseWaitWhy }
      : screen === "waiting_power" ? (view?.power?.waitingFor === "station" ? { title: PHONE.waitingStation, why: PHONE.waitingStationWhy } : { title: PHONE.waitingPower, why: PHONE.waitingPowerWhy })
        : screen === "closed" ? { title: PHONE.closed, why: PHONE.closedWhy }
          : screen !== "technician" ? null
            : !called && view?.noTechnicianFree ? { title: technician, why: PHONE.technicianNoneWhy }
              : { title: technician, why: PHONE.technicianWhy };

  const speech =
    screen === "hazard_question" ? hazardQuestionSpeech(lang)
      : screen === "hazard" ? dangerMessage[lang]
        : listOpen ? `${PHONE.tapWhatHappened[lang]} ${state.hazardTexts.items.map((item) => item[lang]).join(", ")}`
        : overlay !== null ? `${PHONE[overlay.past ? "wasNotFixed" : "notFixed"][lang]}। ${reasonWords(overlay.reason)[lang]} ${PHONE.notFixedWhy[lang]}`
          : screen === "power_question" && view ? checkSpeech(powerQuestion, view, lang)
          : check && view ? checkSpeech(check, view, lang)
            : screen === "verifying" ? `${view?.checklist?.actions[0]?.text[lang] ?? PHONE.checking[lang]} ${PHONE.checkingWhy[lang]}`
              : message !== null ? `${message.title[lang]} ${message.why[lang]}`
                : `${FALLBACK_GREETINGS[0][lang]} ${PHONE.whatIsWrong[lang]} ${PHONE.tapOrWrite[lang]}`;

  return (
    <div lang={lang} data-testid="phone" data-screen={screen} data-offer={offer}
      className="flex h-full flex-col overflow-hidden bg-enamel lg:rounded-[26px] lg:border-[7px] lg:border-ink">
      <div className="flex items-center gap-1.5 border-b-2 border-steel px-2.5 py-1">
        <h2 className="sr-only">{PHONE.title[lang]}</h2>
        {/* On every screen, always in the same place. It only opens the list, so it needs no guard. */}
        {isDanger ? <span className="mr-auto" /> : (
          <Button always {...INSTANT} kind="danger" className="mr-auto h-11 px-2 text-[15px]" onClick={() => setPicking(true)}>
            <WarningIcon className="size-5 shrink-0" />{PHONE.reportDanger[lang]}</Button>
        )}
        <Listen key={speech} text={speech} lang={lang} />
        <Button always {...INSTANT} className={`h-11 px-2 ${isDanger ? "" : "text-[15px]"}`} lang={lang === "hi" ? "en" : "hi"} onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{PHONE.otherLanguage[lang]}</Button>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {screen === "hazard_question" && view !== null ? (
          <HazardQuestion key={`${view.id} ${view.hazard.deadlineServerTime}`} view={view} texts={state.hazardTexts} lang={lang}
            clockOffset={clockOffset} notice={told?.refused ? notice : null} onAnswer={(answer) => void act(answerDanger(view, answer))} />
        ) : (
          <div data-scrolls="" className="relative min-h-0 flex-1 overflow-y-auto p-3" tabIndex={0} aria-live="polite" role="region" aria-label={PHONE.title[lang]}>
            {screen === "hazard" && <HazardScreen emergencyNumber={state.hazardTexts.emergencyNumber} lang={lang} technician={dangerTechnician} message={dangerMessage} />}
            {screen === "home" && (
              <div className="flex flex-col gap-2.5">
                <p className="text-lg text-ink-soft">{FALLBACK_GREETINGS[0][lang]}</p>
                <h3 className="text-[28px] font-bold leading-tight">{PHONE.whatIsWrong[lang]}</h3>
                {QUICK_REPORTS.map((each) => (
                  <Button key={each.en} className="min-h-14 justify-start px-3 text-left text-lg" onClick={() => report(each[lang])}>{each[lang]}</Button>
                ))}
                <p className="text-ink-soft">{PHONE.tapOrWrite[lang]}</p>
                {state.basicMode && <p title={PHONE.basicModeWhy[lang]} className="text-sm font-semibold text-ink-soft">{PHONE.basicMode[lang]}</p>}
              {news}
              </div>
            )}
            {check && view && (
              <Check check={check} view={view} lang={lang} heading={PHONE[screen === "fix" ? "fixNow" : "checkNow"]} news={news}
                onAnswer={(answer) => act(answerCheck(view, check.id, answer))} />
            )}
            {screen === "power_question" && view !== null && (
              <Check check={powerQuestion} view={view} lang={lang} heading={PHONE.answerNow} news={news}
                onAnswer={(answer) => act(answerPower(view, answer))} />
            )}
            {screen === "verifying" && view !== null && <Verifying view={view} lang={lang} news={news} />}
            {message !== null && (
              <Message title={message.title[lang]} why={message.why[lang]}
                icon={screen === "closed" ? <CheckIcon className="size-14 rounded-full bg-leaf p-2.5 text-white" />
                  : screen === "technician" ? <WrenchIcon className="size-12" /> : <WaitIcon className="size-12" />}>
                {screen === "closed" && <p className="text-lg">{PHONE.newProblem[lang]}</p>}
                {news}
              </Message>
          )}
            {/* Below the answers, so that it never pushes one out of sight. */}
            {!isDanger && said !== null && said.caseId === caseId && screen !== "home" && screen !== "closed" && (
              <p className="mt-3 ml-8 rounded-lg rounded-br-none bg-steel px-3 py-1.5 leading-snug">
                <span className="sr-only">{PHONE.youSaid[lang]}: </span>{said.text}
              </p>
            )}
        </div>
        )}

        {!isDanger && (
          <div className="space-y-1.5 border-t-2 border-steel p-2">
            {canSayFixed && (
              <div className="grid auto-cols-fr grid-flow-col gap-1.5">
                <Button kind={check || screen === "power_question" ? "plain" : "act"} className="min-h-12 px-2 text-lg" onClick={() => act({ type: "say_fixed", caseId })}><CheckIcon />{PHONE.fixed[lang]}</Button>
                {/* One who is on the way cannot be called again. */}
                {!called && <Button className="min-h-12 px-1 text-base" onClick={() => act({ type: "request_technician", caseId }, PHONE.technicianAsked)}>{PHONE.callTechnician[lang]}</Button>}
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
        {listOpen && <DangerList texts={state.hazardTexts} lang={lang} onClose={() => setPicking(false)} onPick={(item) => { setPicking(false); onDanger(item); }} />}
        {overlay !== null && !listOpen && <Refusal key={overlay.id} refused={overlay} lang={lang} onClose={() => setReadId(overlay.id)} />}
      </div>
    </div>
  );
}
