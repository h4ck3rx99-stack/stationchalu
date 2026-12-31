"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SLOT_NUMBERS, THRESHOLDS, type JobCard, type SlotNumber } from "../core/types";
import type { AppState, CaseStateView } from "../lib/engine";
import { checkLines, isDanger, jobLine, jobsToShow, stepsFor } from "../lib/client/ops";
import { INSTANT, guardTaps } from "../lib/client/taps";
import { clockText } from "../lib/client/view";
import { ANSWERS, CHECKS_DONE, JOB, OUTCOMES, PARTS, answerWords, causeWords } from "../lib/i18n/jobs";
import { PHONE } from "../lib/i18n/phone";
import type { Lang } from "../lib/i18n/reasons";
import { useRefusal, type Send } from "./hooks";
import { CheckIcon, CrossIcon, HandIcon, QuestionIcon, WaitIcon, WarningIcon, WrenchIcon } from "./icons";
import { LinksRow, Shell, useOld, useStation } from "./Shell";
import { Button } from "./ui";

const SHOWN_CAUSES = 3;
const MAX_NOTE = 500;

function Section({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="border-t-2 border-steel pt-2.5">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 text-lg font-bold leading-tight">{title}
        {aside !== undefined && <span className="text-sm font-normal text-ink-soft">{aside}</span>}</h3>
      <div className="mt-1">{children}</div>
    </section>
  );
}

const OUTCOME_LOOKS = {
  confirmed: { Icon: CheckIcon, look: "text-leaf" },
  unconfirmed: { Icon: QuestionIcon, look: "text-unknown" },
  conflict: { Icon: CrossIcon, look: "text-brick" },
  battery_full: { Icon: CrossIcon, look: "text-brick" },
} as const;

function Checks({ card, lang }: { card: JobCard; lang: Lang }) {
  const lines = checkLines(card);
  if (lines.length === 0) return <p className="text-ink-soft">{JOB.noChecks[lang]}</p>;
  return (
    <ul className="space-y-1.5">
      {lines.map(({ key, checkId, answer, outcome }) => {
        const mark = outcome === null ? null : OUTCOME_LOOKS[outcome];
        return (
          <li key={key} className="leading-tight">
            <p className="flex justify-between gap-3">{CHECKS_DONE[checkId][lang]}<strong className="text-right">{(answer !== null && ANSWERS[answer] ? ANSWERS[answer] : answerWords(answer))[lang]}</strong></p>
            {outcome !== null && mark !== null && (
              <p className={`flex items-center gap-1 text-[15px] font-semibold ${mark.look}`}><mark.Icon className="size-4 shrink-0" />{OUTCOMES[outcome][lang]}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The slots of the job, as they are now. Unknown is said in words, and never looks like 0. */
function Readings({ state, slots, lang, old }: { state: AppState; slots: readonly SlotNumber[]; lang: Lang; old: boolean }) {
  const { supplyVoltage, supplyPresent } = state.readings;
  const none = <span className="font-normal text-unknown">{JOB.noReading[lang]}</span>;
  const cell = (value: number | null, unit: string, bad: boolean, digits = 0): ReactNode =>
    value === null ? none : (
      <span className={bad ? "inline-flex items-center gap-0.5 text-brick" : ""}>{bad && <WarningIcon className="size-4" />}{value.toFixed(digits)} {unit}</span>
    );
  return (
    <div data-old={old} data-testid="job-readings">
      <p className="flex justify-between">{JOB.supply[lang]}
        <strong className="figures">{supplyPresent === false ? cell(0, "V", true) : cell(supplyVoltage, "V", supplyVoltage !== null && (supplyVoltage < THRESHOLDS.supplyVoltageMinV || supplyVoltage > THRESHOLDS.supplyVoltageMaxV))}</strong></p>
      <table className="figures w-full table-fixed text-right">
        <thead className="text-sm text-ink-soft">
          <tr>
            <th scope="col" className="w-9 text-left font-semibold"><span className="sr-only">{JOB.slot[lang]}</span></th>
            {[JOB.current, JOB.charge, JOB.batteryTemp, JOB.chargerTemp, JOB.code].map((name) => <th key={name.en} scope="col" className="font-semibold">{name[lang]}</th>)}
          </tr>
        </thead>
        <tbody className="font-bold">
          {slots.map((number) => {
            const slot = state.readings.slots[number];
            const failed = slot.errorCode !== null && slot.errorCode !== "none";
            return (
              <tr key={number} className="h-9 border-t border-steel align-middle leading-tight">
                <th scope="row" className="text-left text-lg">{number}</th>
                <td>{cell(slot.current, "A", slot.current !== null && slot.status === "fault" && slot.current <= THRESHOLDS.minChargingCurrentA, 1)}</td>
                <td>{slot.soc === null ? none : `${Math.round(slot.soc)}%`}</td>
                <td>{cell(slot.batteryTemp, "°C", (slot.batteryTemp ?? 0) > THRESHOLDS.batteryNormalMaxTempC)}</td>
                <td>{cell(slot.chargerTemp, "°C", (slot.chargerTemp ?? 0) > THRESHOLDS.chargerNormalMaxTempC)}</td>
                <td className={failed ? "text-brick" : ""}>{slot.errorCode === null ? none : failed ? slot.errorCode : JOB.none[lang]}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Arrive, then sign off. Signing off never lies where arriving was, and a changed offer waits a moment (lib/client/taps.ts). */
function Actions({ card, view, lang, send }: { card: JobCard; view: CaseStateView; lang: Lang; send: Send }) {
  const { refusal, run } = useRefusal(send);
  const [note, setNote] = useState("");
  /** A note about a danger was refused. Until a sign-off goes through, each one is asked about first. */
  const [wroteDanger, setWroteDanger] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const checking = view.state === "VERIFYING";
  const coming = card.status === "en_route" || card.status === "assigned";
  const signOff = async (): Promise<void> => {
    setConfirming(false);
    const reply = await run({ type: "sign_off", caseId: view.id, note: note.trim() === "" ? null : note });
    if (reply?.ok) {
      setNote("");
      setWroteDanger(false);
    } else if (reply?.error?.code === "hazard_in_note") {
      setWroteDanger(true);
    }
  };
  const asks = confirming && !coming && !checking;
  // The question has to be read now, so it takes the place of the refusal before it.
  const refused = asks ? null : refusal;
  const held = (
    <span className="whitespace-nowrap" role="status"><span className="figures text-3xl font-bold leading-none" data-testid="job-held">{clockText(view.checklist?.heldSimMs ?? 0, true)}</span> <span className="text-sm">{PHONE.held[lang]}</span></span>
  );
  return (
    <div data-offer={asks ? "confirm" : ""} className="space-y-1.5 border-t-2 border-steel-deep bg-white p-2.5">
      <div className="flex items-center gap-2.5">
        <p role={refused === null ? undefined : "alert"} data-testid="job-hint"
          className={`flex min-h-11 flex-1 items-center gap-2 leading-tight ${refused !== null ? "rounded-md bg-brick px-2 py-1 font-bold text-white" : asks ? "text-lg font-bold" : "text-ink-soft"}`}>
          {refused !== null && <CrossIcon className="size-6 shrink-0" />}
          <span>{refused !== null ? `${JOB.refused[lang]}. ${refused[lang]}` : JOB[asks ? "confirmSafe" : jobLine(card, view)][lang]}</span>
        </p>
        {checking && held}
      </div>
      {coming ? (
        <>
          <Button kind="act" className="h-14 w-full text-xl" onClick={() => run({ type: "technician_arrive", caseId: view.id })}><HandIcon className="size-6" />{JOB.arrived[lang]}</Button>
          <p className="grid h-14 place-items-center text-center text-sm text-ink-soft">{JOB.demoRepair[lang]}</p>
        </>
      ) : checking ? null : asks ? (
        <>
          {/* Both above the place of "Sign off", so that no second tap can say yes. */}
          <div className="grid grid-cols-2 gap-1.5">
            <Button always kind="act" className="h-14 text-xl" onClick={() => setConfirming(false)}>{JOB.notYet[lang]}</Button>
            <Button className="h-14 text-lg" onClick={signOff}>{JOB.yesSafe[lang]}</Button>
          </div>
          <p className="grid h-14 place-items-center text-center text-sm text-ink-soft">{JOB.confirmHint[lang]}</p>
        </>
      ) : (
        <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); if (wroteDanger) setConfirming(true); else void signOff(); }}>
          <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={MAX_NOTE} aria-label={JOB.note[lang]} placeholder={JOB.note[lang]}
            className="h-14 w-full rounded-md border-2 border-ink-soft bg-white px-3 text-lg placeholder:text-ink-soft" />
          <Button type="submit" kind="act" className="h-14 w-full text-xl"><CheckIcon className="size-6" />{JOB.signOff[lang]}</Button>
        </form>
      )}
    </div>
  );
}

const SWAPS: readonly string[] = ["insert_battery", "replace_full_battery", "replace_unreadable_battery", "retire_bad_battery", "remove_retired_battery"];

function Job({ state, card, lang, old, send }: { state: AppState; card: JobCard; lang: Lang; old: boolean; send: Send }) {
  const view = state.cases.find((each) => each.id === card.caseId) ?? null;
  const panel = useRef<HTMLDivElement>(null);
  // Signing off ends a danger, so a stray second tap on "arrived" must not do it.
  useEffect(() => (panel.current === null ? undefined : guardTaps(panel.current)), []);
  const over = card.status === "done" || card.status === "cancelled";
  const checking = view?.state === "VERIFYING";
  const danger = !over && view !== null && isDanger(view);
  const slots = view === null || view.affectedSlots.length === 0 ? card.affectedSlots : view.affectedSlots;
  const toDo = stepsFor(card, view);
  return (
    <div ref={panel} className="flex min-h-0 flex-1 flex-col" data-testid="job" data-status={card.status}>
      <div data-offer={`${card.id} ${card.status} ${view?.state}`} data-scrolls="" tabIndex={0} role="region" aria-label={JOB.title[lang]}
        className="relative min-h-0 flex-1 space-y-3 overflow-y-auto bg-enamel p-3">
        {danger && <p role="alert" className="flex items-center gap-2 rounded-md bg-brick px-3 py-2 text-xl font-bold leading-tight text-white"><WarningIcon className="size-7 shrink-0" />{JOB[view.hazard.status === "asking" ? "asking" : "danger"][lang]}</p>}
        <div>
          <h2 className="text-[28px] font-bold leading-tight">{JOB.station[lang]} 1, {slots.length === 0 ? JOB.wholeStation[lang] : `${JOB.slot[lang]} ${slots.join(", ")}`}</h2>
          {over && !checking && (
            <p className="mt-1 text-lg leading-snug">{JOB[jobLine(card, view)][lang]}</p>
          )}
        </div>
        {toDo.length > 0 && (
          <Section title={JOB.toDo[lang]}>
            <ul data-testid="job-todo" className="space-y-1">{toDo.map((each) => <li key={`${each.action} ${each.slot}`} className="rounded-md bg-marigold-tint px-2.5 py-1.5 font-semibold leading-snug">{each.text[lang]}</li>)}</ul>
            {toDo.some((each) => SWAPS.includes(each.action)) && (
              <p className="mt-1.5 leading-snug text-ink-soft">{JOB.swapInDemo[lang]} <Link href="/" className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4">{JOB.openStation[lang]}</Link></p>
            )}
          </Section>
        )}
        {!over && (
          <p className="flex items-center gap-2.5 rounded-md bg-steel px-3 py-2 leading-tight"><WrenchIcon className="size-7 shrink-0" />
            <span>{JOB.bring[lang]}<strong className="block text-xl" data-testid="job-part">{(card.suggestedPart === null ? JOB.partUnknown : PARTS[card.suggestedPart])[lang]}</strong></span></p>
        )}
        <Section title={JOB.readings[lang]}><Readings state={state} slots={slots.length === 0 ? SLOT_NUMBERS : slots} lang={lang} old={old} /></Section>
        <Section title={JOB.causes[lang]} aside={JOB.assumptions[lang]}>
          <ol>
            {card.rankedCauses.slice(0, SHOWN_CAUSES).map(({ causeId, probability }) => (
              <li key={causeId} className="flex justify-between gap-3 py-0.5">{causeWords(causeId)[lang]}<strong className="figures text-xl leading-none">{Math.floor(probability * 100 + 1e-9)}%</strong></li>
            ))}
          </ol>
        </Section>
        <Section title={JOB.checks[lang]}><Checks card={card} lang={lang} /></Section>
      </div>
      {(!over || checking) && view !== null && <Actions key={card.id} card={card} view={view} lang={lang} send={send} />}
    </div>
  );
}

export function TechnicianScreen() {
  const { store, snapshot } = useStation();
  const old = useOld(snapshot);
  const [lang, setLang] = useState<Lang>("hi");
  const [chosen, setChosen] = useState<string | null>(null);
  const { state } = snapshot;
  const jobs = state === null ? [] : jobsToShow(state);
  const card = jobs.find((each) => each.id === chosen) ?? jobs[0];
  const Icon = card?.status === "on_site" ? WrenchIcon : card?.status === "done" || card?.status === "cancelled" ? CheckIcon : WaitIcon;
  const name = (technicianId: string): string => state?.technicians.find((each) => each.id === technicianId)?.name ?? "";
  return (
    <Shell here="/technician" store={store} snapshot={snapshot} old={old} below={<LinksRow here="/technician" />}>
      <main lang={lang} className="mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col lg:my-3 lg:overflow-hidden lg:rounded-lg">
        <div className="flex items-center gap-2 border-b-2 border-steel-deep bg-white px-3 py-1">
          <p className="mr-auto flex min-w-0 items-center gap-1.5 text-lg font-bold leading-tight">
            {card === undefined ? JOB.title[lang] : <><Icon className="size-5 shrink-0" />{JOB[card.status][lang]}{jobs.length > 1 ? "" : `, ${name(card.technicianId)}`}</>}</p>
          {jobs.length > 1 && (
            <select aria-label={JOB.otherJobs[lang]} value={card?.id} onChange={(event) => setChosen(event.target.value)} className="h-11 min-w-0 rounded-md border-2 border-ink bg-white px-2 font-semibold">
              {jobs.map((each) => <option key={each.id} value={each.id}>{name(each.technicianId)}</option>)}
            </select>
          )}
          <Button always {...INSTANT} className="h-11 px-3" lang={lang === "hi" ? "en" : "hi"} onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{PHONE.otherLanguage[lang]}</Button>
        </div>
        {state === null || card === undefined ? (
          <div className="flex-1 space-y-2 bg-enamel p-4" data-testid="no-job">
            <WrenchIcon className="size-12" />
            <h2 className="text-[26px] font-bold leading-tight">{JOB.noJob[lang]}</h2>
            <p className="text-lg leading-snug text-ink-soft">{JOB.noJobWhy[lang]}</p>
            <Link href="/" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">{JOB.breakFirst[lang]}</Link>
          </div>
        ) : <Job key={card.id} state={state} card={card} lang={lang} old={old} send={store.tap} />}
      </main>
    </Shell>
  );
}
