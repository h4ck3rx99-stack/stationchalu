import { useEffect, useState } from "react";
import { CAUSE_IDS, SLOT_NUMBERS, type CauseId, type SlotNumber } from "../core/types";
import type { AppState, CaseStateView } from "../lib/engine";
import type { Command, Sent } from "../lib/client/store";
import { handsTask } from "../lib/client/view";
import { CAUSE_NAMES, STATION_WIDE } from "../lib/i18n/names";
import { replyWords } from "../lib/i18n/reasons";
import { CheckIcon, CrossIcon, HandIcon, QuestionIcon, RiderIcon, WrenchIcon } from "./icons";
import { SlotCard } from "./SlotCard";
import { Button } from "./ui";

type Send = (command: Command) => Promise<Sent> | undefined;

interface Props {
  readonly state: AppState;
  readonly view: CaseStateView | null;
  readonly send: Send;
  /** No news for a while: the readings are not live. */
  readonly old: boolean;
}

/** Long enough to read. A refusal is about one tap, so it must not stay as if it still held. */
const REFUSAL_SHOWN_MS = 8_000;

/** A command whose refusal is shown beside its button. */
function useRefusal(send: Send) {
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    if (refusal === null) return undefined;
    const timer = setTimeout(() => setRefusal(null), REFUSAL_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [refusal]);
  const run = async (command: Command): Promise<boolean> => {
    const sent = send(command);
    if (sent === undefined) return false;
    const reply = await sent;
    setRefusal(reply?.ok ? null : replyWords(reply).en);
    return reply?.ok ?? false;
  };
  return { refusal, run };
}

function Fact({ name, value, state }: { name: string; value: string; state: "good" | "bad" | "unknown" }) {
  const Icon = { good: CheckIcon, bad: CrossIcon, unknown: QuestionIcon }[state];
  const look = { good: "text-leaf", bad: "text-brick", unknown: "text-unknown" }[state];
  return (
    <p className="flex items-center gap-1 text-sm">
      {name} <span className={`figures flex items-center gap-1 font-bold ${look}`}><Icon />{value}</span>
    </p>
  );
}

function StationFacts({ state, old }: { state: AppState; old: boolean }) {
  const { supplyVoltage, supplyPresent, networkUp } = state.readings;
  const inRange = supplyVoltage !== null && supplyVoltage >= 207 && supplyVoltage <= 253;
  return (
    <div className="flex items-baseline justify-between gap-x-3 whitespace-nowrap max-lg:flex-col">
      <h2 className="text-lg font-bold">Station 1</h2>
      <div data-old={old} className="flex gap-3">
        <Fact name="Supply" value={supplyVoltage === null ? "No reading" : supplyPresent === false ? "Off" : `${Math.round(supplyVoltage)} V`}
          state={supplyVoltage === null ? "unknown" : inRange ? "good" : "bad"} />
        <Fact name="Network" value={networkUp === null ? "No contact" : networkUp ? "On" : "Off"} state={networkUp ? "good" : networkUp === null ? "unknown" : "bad"} />
      </div>
    </div>
  );
}

/** Room for two lines, also when there is one: a text that changes must not move the buttons below it. */
const TWO_LINES = "flex min-h-9 items-center text-sm leading-tight";

/** One thing to do by hand: equally high, however long its words are. */
const ONE_JOB = "flex min-h-20 items-center gap-2.5 lg:min-h-[3.75rem]";

/** Who is on the way here, so that it means something when they are sent elsewhere. */
function Drivers({ state }: { state: AppState }) {
  const coming = state.drivers.filter((each) => each.status === "on_the_way").map((each) => each.driver.displayName);
  return (
    <p className="flex min-h-10 items-center gap-1.5 text-sm lg:h-5 lg:min-h-0 lg:whitespace-nowrap">
      <RiderIcon className="size-5 shrink-0" />
      {coming.length === 0 ? "No driver is on the way here now." : `${coming.join(" and ")} ${coming.length === 1 ? "is" : "are"} on the way here for a battery.`}
    </p>
  );
}

/** The person at the station: what the phone asks for, done in the simulator. */
function HandsCard({ state, view, send }: Omit<Props, "old">) {
  const { refusal, run } = useRefusal(send);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const task = view === null ? null : handsTask(state, view);
  const job = state.jobCards.find((card) => card.id === view?.jobCardId && (card.status === "en_route" || card.status === "on_site"));
  const done = task !== null && doneKey === task.key;
  return (
    <section aria-labelledby="hands-title" data-testid="hands" className="rounded-lg bg-white px-2.5 py-1 max-lg:order-first">
      <h3 id="hands-title" className="sr-only">At the station</h3>
      {/* The card always has its place: if it came and went, it would push the buttons below. */}
      {task === null && (job === undefined || view === null) && (
        <p className={`${ONE_JOB} text-ink-soft`}><HandIcon className="size-7 shrink-0" />Nothing to do by hand right now.</p>
      )}
      {task !== null && (
        <div className={ONE_JOB}>
          <HandIcon className="size-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold leading-tight">{task.title}</p>
            <p role={refusal === null ? undefined : "alert"} className={`${TWO_LINES} ${refusal === null ? "text-ink-soft" : "font-semibold text-brick"}`}>
              {refusal ?? (done ? "Done. Look at the slot for a few seconds, then answer on the phone."
                : (task.sees ?? "At a real station, the partner does this by hand."))}
            </p>
          </div>
          {task.command !== null && !done && (
            <Button kind="act" className="min-h-11 px-4" onClick={async () => { if (await run(task.command ?? { type: "" })) setDoneKey(task.key); }}>Do it</Button>
          )}
          {done && <span className="flex items-center gap-1 font-bold text-leaf"><CheckIcon />Done</span>}
        </div>
      )}
      {job !== undefined && view !== null && (
        <div className={`${ONE_JOB} ${task === null ? "" : "mt-2 border-t-2 border-steel pt-2"}`}>
          <WrenchIcon className="size-7 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="font-bold">{job.status === "en_route" ? "The technician is on the way" : "The technician is here"}</p>
            <p className={`${TWO_LINES} ${task === null && refusal !== null ? "font-semibold text-brick" : "text-ink-soft"}`}>
              {task === null && refusal !== null ? refusal : view.checklist?.technicianActions[0]?.text.en ??
                (view.state === "HAZARD"
                  ? "Repair it below, then sign the danger off."
                  : view.state === "VERIFYING"
                    ? "The readings are being checked. Nothing to do."
                    : "Repair it below. The check starts by itself.")}
            </p>
          </div>
          {job.status === "en_route"
            ? <Button className="min-h-11 px-3" onClick={() => run({ type: "technician_arrive", caseId: view.id })}>Arrive</Button>
            : view.state !== "VERIFYING" && <Button className="min-h-11 px-3" onClick={() => run({ type: "sign_off", caseId: view.id })}>Sign off</Button>}
        </div>
      )}
    </section>
  );
}

const FIELD = "h-11 min-w-0 rounded-md border-2 border-bench-line bg-ink px-2 font-semibold text-white lg:h-9";
const SMALL = "h-11 px-3 lg:h-9";

function SlotSelect({ label, value, onChange, disabled = false }: {
  label: string; value: SlotNumber; onChange: (slot: SlotNumber) => void; disabled?: boolean;
}) {
  return (
    <select aria-label={label} className={`${FIELD} disabled:opacity-50`} value={value} disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value) as SlotNumber)}>
      {SLOT_NUMBERS.map((slot) => <option key={slot} value={slot}>Slot {slot}</option>)}
    </select>
  );
}

/** The simulator's own controls. Dark, so that nobody takes them for a part of the station. */
function Bench({ state, send }: { state: AppState; send: Send }) {
  const { refusal, run } = useRefusal(send);
  const [causeId, setCauseId] = useState<CauseId>("C4");
  const [slot, setSlot] = useState<SlotNumber>(3);
  const [battery, setBattery] = useState<"partly_charged" | "full">("partly_charged");
  const [batterySlot, setBatterySlot] = useState<SlotNumber>(3);
  const wide = STATION_WIDE.includes(causeId);
  const { faults } = state.simulator;
  return (
    <section aria-labelledby="bench-title" data-testid="bench" className="on-dark mt-auto rounded-lg bg-bench px-2.5 py-2 text-white">
      <h3 id="bench-title" className="font-bold leading-tight">Break something</h3>
      {/* A refusal takes the place of the note, so that it moves nothing. */}
      <p role={refusal === null ? undefined : "alert"}
        className={`flex min-h-9 items-center text-sm leading-tight lg:min-h-5 ${refusal === null ? "text-[#d9cde4]" : "font-semibold text-marigold"}`}>
        {refusal ?? "Only in the simulator"}
      </p>
      <div className="mt-1.5 grid grid-cols-[1fr_auto_auto] gap-1.5">
        <select aria-label="Fault" className={FIELD} value={causeId} onChange={(event) => setCauseId(event.target.value as CauseId)}>
          {CAUSE_IDS.filter((id) => id !== "C0").map((id) => <option key={id} value={id}>{CAUSE_NAMES[id]}</option>)}
          <option value="C0">Something not on our list</option>
        </select>
        <SlotSelect label="Slot of the fault" value={slot} onChange={setSlot} disabled={wide} />
        <Button kind={state.cases.length === 0 && faults.length === 0 ? "act" : "bench"} className={SMALL} disabled={state.events.full} onClick={() => run({ type: "inject_fault", causeId, slot: wide ? null : slot })}>Break</Button>
      </div>
      {faults.length > 0 && (
        <ul className="mt-1.5 space-y-1.5">
          {faults.map((fault) => (
            <li key={fault.faultId} className="flex items-center justify-between gap-2 rounded-md bg-ink py-1 pl-2.5 pr-1">
              <span className="leading-tight">{CAUSE_NAMES[fault.causeId]}{fault.slot === null ? "" : `, slot ${fault.slot}`}</span>
              <Button kind="bench" className="min-h-11 px-3 lg:min-h-8" onClick={() => run({ type: "repair", faultId: fault.faultId })}
                aria-label={`Repair: ${CAUSE_NAMES[fault.causeId]}`}><WrenchIcon />Repair</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1.5 grid grid-cols-2 gap-1.5 lg:grid-cols-[1fr_auto_auto_auto]">
        <select aria-label="Battery to place" className={FIELD} value={battery} onChange={(event) => setBattery(event.target.value as typeof battery)}>
          <option value="partly_charged">Part-charged</option>
          <option value="full">Full</option>
        </select>
        <SlotSelect label="Slot for the battery" value={batterySlot} onChange={setBatterySlot} />
        <Button kind="bench" className={SMALL} disabled={state.events.full} onClick={() => run({ type: "place_battery", slot: batterySlot, battery })}>Place</Button>
        <Button kind="bench" className={SMALL} onClick={() => run({ type: "reset_session" })}>Reset</Button>
      </div>
    </section>
  );
}

export function StationPanel(props: Props) {
  const { state, view, send, old } = props;
  return (
    <div className="flex min-h-full flex-col gap-1.5">
      <StationFacts state={state} old={old} />
      <ul data-testid="slots" data-old={old} className="grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-4">
        {SLOT_NUMBERS.map((slot) => <SlotCard key={slot} reading={state.readings.slots[slot]} there={state.physical.slots[slot]} />)}
      </ul>
      <Drivers state={state} />
      <HandsCard state={state} view={view} send={send} />
      <Bench state={state} send={send} />
    </div>
  );
}
