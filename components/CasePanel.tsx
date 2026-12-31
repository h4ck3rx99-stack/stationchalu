import { useState } from "react";
import { GATE_CONDITION_IDS, type GateConditionId } from "../core/types";
import type { AppState, CaseStateView, CauseState, ConditionState, EvidenceState } from "../lib/engine";
import type { Refused } from "../lib/client/store";
import { clockText } from "../lib/client/view";
import { CASE_TITLES, CAUSE_NAMES, CONDITION_NAMES, CONDITION_NEEDS, CONFIRMATION_LABELS, PART_NAMES, friendly } from "../lib/i18n/names";
import { driverWords } from "../lib/i18n/drivers";
import { reasonWords, wordsFor } from "../lib/i18n/reasons";
import { CheckIcon, CrossIcon, DownIcon, QuestionIcon, RiderIcon, SameIcon, UpIcon, WaitIcon, WarningIcon, WrenchIcon } from "./icons";

interface Props {
  readonly state: AppState;
  readonly view: CaseStateView | null;
  readonly before: Readonly<Record<string, number>> | undefined;
  readonly refused: Refused | null;
  readonly old: boolean;
}

const SHOWN_CAUSES = 3;
/** Rounded down: 79.5% has not reached the 80% that is needed to act. */
const percentOf = (probability: number): number => Math.floor(probability * 100 + 1e-9);

const EFFECTS = {
  raises: { Icon: UpIcon, word: "Raises it:", look: "text-leaf" },
  lowers: { Icon: DownIcon, word: "Lowers it:", look: "text-brick" },
  neutral: { Icon: SameIcon, word: "Changes nothing:", look: "text-unknown" },
} as const;

/** The labels say how an answer compared, so the same words at the start of the sentence can go. */
const plain = ({ summary, confirmation }: EvidenceState): string =>
  confirmation === undefined ? summary : summary.replace(/^(Confirmed by the readings|Partner-reported, not confirmed|Not counted): /, "");

function Evidence({ item }: { item: EvidenceState }) {
  const { Icon, word, look } = EFFECTS[item.effect];
  const outcome = item.confirmation?.outcome;
  return (
    <li className="flex snap-start gap-1.5 text-[15px] leading-5">
      <Icon className={`mt-0.5 size-4 shrink-0 ${look}`} />
      <span>
        <span className="sr-only">{word} </span>
        {outcome !== undefined && (
          <strong className={outcome === "confirmed" ? "text-leaf" : outcome === "unconfirmed" ? "text-unknown" : "text-brick"}>{CONFIRMATION_LABELS[outcome]}. </strong>
        )}
        {plain(item)}
      </span>
    </li>
  );
}

function CauseRow({ cause, was, open, onOpen }: { cause: CauseState; was: number | undefined; open: boolean; onOpen: () => void }) {
  const percent = percentOf(cause.probability);
  const change = was === undefined ? 0 : percent - percentOf(was);
  return (
    <li data-testid={`cause-${cause.causeId}`}>
      <button type="button" aria-expanded={open} aria-controls="cause-why" onClick={onOpen}
        className="grid h-8 w-full grid-cols-[1fr_auto_3.25rem] content-center items-center gap-x-2 rounded text-left max-lg:h-11">
        <span className={`truncate leading-tight ${open ? "font-bold underline decoration-2 underline-offset-4" : ""}`}>{CAUSE_NAMES[cause.causeId]}</span>
        <span className="text-sm leading-none">
          {change !== 0 && (
            <span className={`flex items-center gap-0.5 rounded px-1 py-0.5 font-bold ${change > 0 ? "bg-leaf-tint text-leaf" : "bg-brick-tint text-brick"}`}>
              {change > 0 ? <UpIcon /> : <DownIcon />}{change > 0 ? "up" : "down"} {Math.abs(change)}
            </span>
          )}
        </span>
        <span className="figures text-right text-2xl font-bold leading-none">{percent}%</span>
        <span aria-hidden="true" className="col-span-3 mt-0.5 h-1.5 overflow-hidden rounded-full bg-steel">
          <span className="block h-full rounded-full bg-ink transition-[width] duration-500" style={{ width: `${percent}%` }} />
        </span>
      </button>
    </li>
  );
}

/** What points to the chosen cause. Always equally high, because the evidence changes with every reading. */
function Why({ cause }: { cause: CauseState }) {
  // A compared answer matters most: it says whether to believe the partner's word.
  const evidence = [...cause.evidence].sort((a, b) => Number(b.confirmation !== undefined) - Number(a.confirmation !== undefined));
  const unknown = cause.unknowns.length === 0 ? "nothing that would change much"
    : cause.unknowns.map((each) => each.charAt(0).toLowerCase() + each.slice(1)).join("; ");
  return (
    <>
      <div className="mt-1.5 rounded-md bg-white px-2 py-1">
        {/* Whole lines only: every line is 1.25rem high, and so are the steps of scrolling. */}
        <div id="cause-why" data-testid="cause-why" role="region" tabIndex={0} aria-label={`What points to: ${CAUSE_NAMES[cause.causeId]}`}
          className="relative h-35 snap-y overflow-y-auto lg:h-20">
          <ul>{evidence.map((item) => <Evidence key={item.summary} item={item} />)}</ul>
        </div>
      </div>
      <p className="mt-1 flex h-10 gap-1.5 px-2 text-[15px] leading-tight text-ink-soft lg:h-5">
        <QuestionIcon className="mt-0.5 size-4 shrink-0" />
        <span className="line-clamp-2 lg:line-clamp-1"><strong>Still unknown:</strong> {unknown}.</span>
      </p>
    </>
  );
}

/** On a phone, what matters now comes first: the proof, once there is something to prove. */
const proofFirst = (view: CaseStateView, refused: Refused | null): boolean =>
  refused?.past === false || view.state === "VERIFYING" || view.state === "CLOSED";

function Causes({ view, before }: { view: CaseStateView; before: Props["before"] }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const top = view.ranking.slice(0, SHOWN_CAUSES);
  const open = top.find((cause) => cause.causeId === chosen) ?? top[0];
  return (
    <section aria-labelledby="causes-title" className="shrink-0">
      <h3 id="causes-title" className="flex flex-wrap items-baseline justify-between gap-x-3 font-bold">
        Likely causes <span className="text-sm font-normal text-ink-soft">Check {view.checksThisCase} of {view.maxChecksPerCase} used. Chances are our assumptions.</span>
      </h3>
      <ol>
        {top.map((cause) => (
          <CauseRow key={cause.causeId} cause={cause} was={before?.[cause.causeId]} open={cause === open} onOpen={() => setChosen(cause.causeId)} />
        ))}
      </ol>
      {open !== undefined && <Why cause={open} />}
    </section>
  );
}

/** Who is coming, and where the drivers go meanwhile. */
function Response({ state, view }: { state: AppState; view: CaseStateView }) {
  const job = state.jobCards.find((card) => card.id === view.jobCardId);
  const technician = state.technicians.find((each) => each.id === job?.technicianId);
  const moved = view.state === "CLOSED" ? [] : state.drivers.filter((each) => each.status !== "on_the_way");
  if (job === undefined && !view.noTechnicianFree && moved.length === 0) return null;
  // Called off because the readings were good before the technician arrived.
  const spared = job?.status === "cancelled" && view.state === "CLOSED";
  const status = job === undefined ? "" : {
    assigned: "sent", en_route: "on the way", on_site: "at the station", done: "came to the station",
    cancelled: spared ? "was called, but the station charged again before arrival" : "was called off",
  }[job.status];
  const part = job?.suggestedPart ?? null;
  return (
    <section aria-label="Response" data-testid="response" className="shrink-0 space-y-0.5 rounded-md bg-steel px-2.5 py-1.5 text-[15px] leading-tight">
      {job !== undefined && (
        <p className="flex items-center gap-1.5"><WrenchIcon className="size-4 shrink-0" />
          <span><strong>{technician?.name ?? "Technician"}</strong> {status}{part === null || part === "none" || job.status === "cancelled" ? "" : `, with ${PART_NAMES[part]}`}</span></p>
      )}
      {view.noTechnicianFree && <p className="flex items-center gap-1.5 font-bold text-brick"><WarningIcon className="size-4 shrink-0" />No technician is free. Operations must act.</p>}
      {moved.map((each) => {
        const { title } = driverWords(each, (id) => state.stations.find((station) => station.id === id)?.name ?? "another station");
        const sent = each.status === "rerouted" && each.plan?.status === "assigned" ? each.plan : null;
        return (
          <p key={each.driver.id} className="flex items-center gap-1.5"><RiderIcon className="size-4 shrink-0" />
            <span><strong>{each.driver.displayName}</strong>{sent === null ? ": " : " "}{title.en}{sent === null ? "" : `, ${sent.distanceKm.toFixed(1)} km`}</span></p>
        );
      })}
    </section>
  );
}

function measuredText(id: GateConditionId, condition: ConditionState): string {
  const { measured, unit, status } = condition;
  if (measured === null) return "No reading";
  if (id === "no_active_error_code") return measured === "none" ? "None" : String(measured);
  if (typeof measured !== "number") return String(measured);
  if (id === "readings_fresh") return clockText(measured * 1000, true);
  const rounded = Math.round(measured * 10) / 10;
  if (id === "soc_rising") return condition.code === "battery_full" ? "Full" : `${rounded > 0 ? "+" : ""}${rounded}%`;
  return status === "unknown" && condition.code !== "good_so_far" ? "No reading" : `${rounded} ${unit ?? ""}`;
}

const MARKS = {
  pass: { Icon: CheckIcon, word: "passed", look: "bg-leaf text-white" },
  soFar: { Icon: CheckIcon, word: "good so far", look: "bg-leaf-tint text-leaf" },
  fail: { Icon: CrossIcon, word: "failed", look: "bg-brick text-white" },
  unknown: { Icon: QuestionIcon, word: "not known yet", look: "bg-steel text-unknown" },
  idle: { Icon: WaitIcon, word: "not checked yet", look: "bg-steel text-unknown" },
} as const;

function Checklist({ view, refused: latest, old }: { view: CaseStateView; refused: Refused | null; old: boolean }) {
  // Only what the newest reading still shows is a fault now.
  const refused = latest?.past === false ? latest : null;
  const past = latest?.past === true ? latest : null;
  const { checklist } = view;
  const live = view.state === "VERIFYING" || view.state === "CLOSED";
  const required = checklist?.requiredSimMs || 180_000;
  const held = live ? (checklist?.heldSimMs ?? 0) : 0;
  const failed = view.lastFailureReason;
  return (
    <section aria-labelledby="proof-title" data-testid="checklist" className={`shrink-0 ${proofFirst(view, refused) ? "max-lg:-order-1" : ""}`} data-outcome={checklist?.outcome ?? "none"} data-old={old}>
      <div className="flex items-end justify-between gap-2">
        <h3 id="proof-title" className="font-bold leading-tight">Proof before closing
          <span className="block text-sm font-normal text-ink-soft">All six must hold for 3 minutes. Nobody can close it by hand.</span></h3>
        <p className="figures whitespace-nowrap text-ink-soft"><strong className="text-3xl leading-none text-ink" data-testid="held">{clockText(Math.min(held, required), true)}</strong> of {clockText(required, true)}</p>
      </div>
      <div aria-hidden="true" className="mb-1 mt-1 h-2 overflow-hidden rounded-full bg-steel">
        <div className="h-full rounded-full bg-leaf transition-[width] duration-700 ease-linear" style={{ width: `${Math.min(100, (held / required) * 100)}%` }} />
      </div>
      {refused !== null ? (
        <p data-testid="refused-line" data-past="false" className="mb-1 flex items-center gap-1.5 rounded bg-brick px-2 py-1 font-bold leading-tight text-white">
          <CrossIcon className="size-5 shrink-0" />“Fixed” refused at {clockText(refused.at)}. {reasonWords(refused.reason).en}</p>
      ) : view.state === "DIAGNOSING" && failed !== null && (
        <p className="mb-1 flex items-center gap-1.5 rounded bg-brick-tint px-2 py-1 font-semibold leading-tight text-brick">
          <CrossIcon className="size-5 shrink-0" />Last check did not pass. {reasonWords(failed).en}</p>
      )}
      {past !== null && (
        <p data-testid="refused-line" data-past="true" className="mb-1 flex items-center gap-1.5 text-[15px] leading-tight text-ink-soft">
          <WaitIcon className="size-4 shrink-0" />Refused at {clockText(past.at)}. Then: {reasonWords(past.reason).en}</p>
      )}
      <ul className="grid gap-x-3 sm:grid-cols-2">
        {GATE_CONDITION_IDS.map((id) => {
          const condition = live ? checklist?.conditions?.[id] : undefined;
          const blamed = !live && refused?.reason.conditionId === id;
          const watching = condition?.code === "good_so_far" || condition?.code === "still_watching" || (id === "soc_rising" && condition?.status === "unknown" && (Number(condition.measured) || 0) > 0);
          const { Icon, word, look } = MARKS[blamed ? "fail" : condition === undefined ? "idle" : condition.status === "pass" ? "pass" : condition.status === "fail" ? "fail" : watching ? "soFar" : "unknown"];
          return (
            <li key={id} data-testid={`condition-${id}`} data-status={blamed ? "fail" : (condition?.status ?? "idle")} title={condition === undefined ? undefined : wordsFor(condition.code, condition).en}
              className="flex items-center gap-2 border-b border-steel py-1 leading-tight">
              <span className={`grid size-6 shrink-0 place-items-center rounded-full ${look}`}><Icon className="size-4" /></span>
              <span className="min-w-0 flex-1 text-[15px]">{CONDITION_NAMES[id]}<span className="sr-only">: {word}</span></span>
              <span className={`figures whitespace-nowrap text-[15px] ${condition === undefined && !blamed ? "text-ink-soft" : "font-bold"}`}>
                {blamed ? `${refused.reason.measured ?? "?"} ${refused.reason.unit ?? ""}` : condition === undefined ? CONDITION_NEEDS[id] : measuredText(id, condition)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Timeline({ view }: { view: CaseStateView }) {
  return (
    <section aria-labelledby="timeline-title" className="flex min-h-0 flex-1 flex-col">
      <h3 id="timeline-title" className="font-bold">What happened</h3>
      <ol tabIndex={0} aria-label="What happened, newest first" className="relative min-h-14 flex-1 overflow-y-auto text-[15px] leading-tight max-lg:max-h-80">
        {[...view.timeline].reverse().map((item) => (
          <li key={item.seq} className="flex gap-2.5 py-0.5">
            <time className="figures shrink-0 text-ink-soft">{clockText(item.simTime)}</time>
            <span>{friendly(item.text)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CasePanel({ state, view, before, refused, old }: Props) {
  if (view === null) {
    return (
      <div className="flex min-h-full flex-col gap-3" data-testid="case" data-state="none">
        <h2 className="text-lg font-bold">Case</h2>
        <p className="text-2xl font-bold leading-tight">No open case. All 8 slots are fine.</p>
        <p className="max-w-prose text-lg leading-snug text-ink-soft">
          When something breaks, the likely causes appear here, with what points to each.
        </p>
        <section aria-labelledby="rule-title" className="mt-2 max-w-md">
          <h3 id="rule-title" className="text-xl font-bold leading-tight">Saying “fixed” never closes a case</h3>
          <p className="mb-2 mt-1 text-lg leading-snug text-ink-soft">Live readings do. All six of these have to hold for 3 minutes.</p>
          <ul>
            {GATE_CONDITION_IDS.map((id) => (
              <li key={id} className="flex justify-between border-b-2 border-steel py-1.5 text-lg">{CONDITION_NAMES[id]}<span className="figures font-semibold">{CONDITION_NEEDS[id]}</span></li>
            ))}
          </ul>
        </section>
      </div>
    );
  }
  const slots = view.affectedSlots.length === 0 ? "whole station" : `slot ${view.affectedSlots.join(", ")}`;
  const title = view.state === "TECHNICIAN" && view.jobCardId !== null ? "A technician is on this case" : CASE_TITLES[view.hazard.status === "asking" ? "HAZARD" : view.state];
  const Icon = view.state === "CLOSED" ? CheckIcon : view.state === "HAZARD" || view.hazard.status === "asking" ? WarningIcon : null;
  const look = view.state === "CLOSED" ? "text-leaf" : Icon === WarningIcon ? "text-brick" : "";
  return (
    <div className="flex min-h-full flex-col gap-1.5 lg:h-full" data-testid="case" data-state={view.state}>
      <div className="flex items-center justify-between gap-2 max-lg:-order-2 max-lg:h-14">
        <h2 className={`flex items-center gap-1.5 text-xl font-bold leading-tight ${look}`}>{Icon !== null && <Icon className="size-6 shrink-0" />}{title}</h2>
        <p className="whitespace-nowrap text-sm text-ink-soft">{view.id.replace("case-", "Case ")}, {slots}</p>
      </div>
      <Causes view={view} before={before} />
      <Response state={state} view={view} />
      <Checklist view={view} refused={refused} old={old} />
      <Timeline view={view} />
    </div>
  );
}
