"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { StationStore, type Snapshot } from "../lib/client/store";
import { guardTaps } from "../lib/client/taps";
import { clockText, currentCase, dangerKey } from "../lib/client/view";
import { wordsFor } from "../lib/i18n/reasons";
import { CasePanel } from "./CasePanel";
import { useNow } from "./hooks";
import { CaseIcon, PhoneIcon, StationIcon, WaitIcon, WarningIcon } from "./icons";
import { PhonePanel } from "./PhonePanel";
import { StationPanel } from "./StationPanel";
import { Sending } from "./ui";

const SPEEDS = [1, 5, 10, 30, 60] as const;
type Tab = "partner" | "station" | "case";
const TABS = [
  { id: "partner", hi: "साथी", en: "Partner", Icon: PhoneIcon },
  { id: "station", hi: "स्टेशन", en: "Station", Icon: StationIcon },
  { id: "case", hi: "केस", en: "Case", Icon: CaseIcon },
] as const;

function Clock({ snapshot, onSpeed }: { snapshot: Snapshot; onSpeed: (speed: number) => void }) {
  const now = useNow(250);
  const clock = snapshot.state?.clock;
  if (clock === undefined) return null;
  // The server's clock, carried on between two answers.
  const time = clock.anchorSimTime + (now + snapshot.clockOffset - clock.anchorServerTime) * clock.speed;
  const speeds = [...new Set<number>([...SPEEDS, clock.speed])].sort((a, b) => a - b);
  return (
    <div className="flex items-center gap-2">
      <p className="figures hidden text-lg font-semibold sm:block"><span className="sr-only">Simulated time </span>{clockText(snapshot.link === "live" ? Math.max(time, clock.simTime) : clock.simTime)}</p>
      <label className="flex items-center gap-1.5 text-sm">
        <span className="max-sm:sr-only">Clock speed</span>
        <select value={clock.speed} disabled={clock.speedLocked} onChange={(event) => onSpeed(Number(event.target.value))}
          title={clock.speedLocked ? "The speed cannot change while the danger question is open." : undefined}
          className="figures h-11 rounded-md border-2 border-bench-line bg-bench px-1.5 text-base font-bold text-white disabled:opacity-70 lg:h-9">
          {speeds.map((speed) => <option key={speed} value={speed}>x{speed}</option>)}
        </select>
      </label>
    </div>
  );
}

/** Without news for this long, nothing on the screen may pass for live. */
const OLD_AFTER_MS = 3_000;

function useOld(snapshot: Snapshot): boolean {
  const now = useNow(500);
  return snapshot.state !== null && now - snapshot.newsAt > OLD_AFTER_MS;
}

/** Things to know about the demo itself, one line at a time, the most important first. */
function Notices({ snapshot, old, onReset }: { snapshot: Snapshot; old: boolean; onReset: () => void }) {
  const { state, link, errorCode } = snapshot;
  const seen = state === null || !old ? null : (
    <span data-testid="old">Old readings, last seen {clockText(state.clock.simTime)}.</span>
  );
  if (link === "offline" || link === "failed") {
    const { hi, en } = wordsFor(link === "offline" ? "offline" : (errorCode ?? "internal"));
    return (
      <p role="alert" data-testid="offline" className="flex flex-wrap items-center justify-center gap-x-3 bg-brick px-3 py-1.5 text-center font-semibold leading-tight text-white">
        <WarningIcon className="size-5" /><span lang="hi">{hi}</span><span>{en}</span>{seen}
      </p>
    );
  }
  if (seen !== null) {
    return <p role="status" className="flex items-center justify-center gap-2 bg-unknown px-3 py-1.5 font-semibold text-white"><WaitIcon className="size-5" />{seen}</p>;
  }
  if (state?.events.full) {
    return (
      <p role="status" className="flex items-center justify-center gap-3 bg-marigold px-3 py-1 font-semibold">
        {wordsFor("session_full").en}
        <button type="button" className="min-h-11 rounded-md bg-ink px-4 text-white lg:min-h-8" onClick={onReset}>Reset</button>
      </p>
    );
  }
  return null;
}

function Panel({ id, active, className, children }: { id: Tab; active: Tab; className: string; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  // Only the partner answers questions. The other panels are tools: every tap there counts.
  useEffect(() => (id !== "partner" || panel.current === null ? undefined : guardTaps(panel.current)), [id]);
  return (
    <section ref={panel} data-scrolls="" id={`panel-${id}`} aria-label={TABS.find((tab) => tab.id === id)?.en}
      className={`relative min-h-0 min-w-0 overflow-y-auto ${active === id ? "" : "max-lg:hidden"} ${className}`}>
      {children}
    </section>
  );
}

export function App() {
  const [store] = useState(() => new StationStore());
  const snapshot = useSyncExternalStore(store.subscribe, store.get, store.getOnServer);
  const [picked, setPicked] = useState<{ tab: Tab; danger: string | null }>({ tab: "partner", danger: null });
  const old = useOld(snapshot);
  const { state, refused } = snapshot;
  const view = state === null ? null : currentCase(state);
  const danger = dangerKey(view);
  // A new danger brings the phone to the front once; after that the choice is free again.
  const active: Tab = danger !== null && picked.danger !== danger ? "partner" : picked.tab;
  const about = refused !== null && refused.caseId === view?.id ? refused : null;
  const first = state !== null && state.cases.length === 0 && state.simulator.faults.length === 0;

  return (
    <Sending value={snapshot.sending}>
    <div className="flex h-dvh flex-col">
      <header className="on-dark flex min-h-12 items-center gap-x-3 bg-ink px-3 py-0.5 text-white">
        <h1 className="text-xl font-extrabold tracking-tight">StationChalu</h1>
        <p data-testid="simulated-label" title="Every reading, driver and event is made up. Fault chances are our own assumptions."
          className="whitespace-nowrap rounded border-2 border-marigold px-1.5 text-sm font-semibold leading-snug text-marigold">Simulated data</p>
        {state?.storage === "memory" && <p className="text-sm text-[#d9cde4] max-lg:hidden">This demo session may reset.</p>}
        {first && <p data-testid="guide" className="flex-1 text-center font-semibold max-lg:hidden">1. Break something, at the bottom left.</p>}
        <div className="ml-auto"><Clock snapshot={snapshot} onSpeed={(speed) => void store.send({ type: "set_speed", speed })} /></div>
      </header>
      {/* Over the page: connections come and go, and must not push the buttons about. */}
      <div className="pointer-events-none relative z-20 h-0 [&_button]:pointer-events-auto">
        <Notices snapshot={snapshot} old={old} onReset={() => void store.send({ type: "reset_session" })} />
      </div>

      {first && <p data-testid="guide-small" className="bg-bench px-3 py-1 text-center font-semibold text-white lg:hidden">1. Break something, on the Station screen.</p>}

      {state === null ? (
        <main className="grid flex-1 place-items-center p-6 text-center">
          <p className="max-w-md text-xl leading-snug">Takes a battery-swapping station from a fault report to a verified fix.
            <span className="mt-2 block text-base text-ink-soft" role="status">{snapshot.link === "loading" ? "Opening your own demo station" : "Trying again"}</span></p>
        </main>
      ) : (
        <main className="grid min-h-0 flex-1 lg:grid-cols-[25.5rem_20.5rem_minmax(0,1fr)] lg:gap-3 lg:p-3">
          <Panel id="station" active={active} className="max-lg:p-2.5">
            <StationPanel state={state} view={view} send={store.tap} old={old} />
          </Panel>
          <Panel id="partner" active={active} className="!overflow-hidden">
            <PhonePanel state={state} view={view} refused={about} clockOffset={snapshot.clockOffset}
              offline={snapshot.link === "offline"} send={store.tap} />
          </Panel>
          <Panel id="case" active={active} className="bg-enamel p-3 lg:rounded-lg">
            <CasePanel key={view?.id} state={state} view={view} before={view === null ? undefined : snapshot.before[view.id]} refused={about} old={old} />
            {state.storage === "memory" && <p className="mt-3 text-sm text-ink-soft lg:hidden">This demo session may reset.</p>}
          </Panel>
        </main>
      )}

      {state !== null && (
        <nav aria-label="Screens" className="grid grid-cols-3 border-t-2 border-steel-deep bg-white lg:hidden">
          {TABS.map(({ id, hi, en, Icon }) => (
            <button key={id} type="button" aria-current={active === id ? "page" : undefined} onClick={() => setPicked({ tab: id, danger })}
              className={`flex min-h-14 flex-col items-center justify-center leading-tight ${active === id ? "bg-ink font-bold text-white" : "text-ink"}`}>
              <span className="flex items-center gap-1.5"><Icon className="size-5" /><span lang="hi">{hi}</span></span>
              <span className="text-[13px]">{en}{id === "partner" && danger !== null && active !== "partner" ? " (danger)" : ""}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
    </Sending>
  );
}
