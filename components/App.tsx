"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { guardTaps } from "../lib/client/taps";
import { currentCase, dangerKey } from "../lib/client/view";
import { CasePanel } from "./CasePanel";
import { CaseIcon, PhoneIcon, StationIcon } from "./icons";
import { PhonePanel } from "./PhonePanel";
import { ScreenLinks, Shell, useOld, useStation } from "./Shell";
import { StationPanel } from "./StationPanel";

type Tab = "partner" | "station" | "case";
const TABS = [
  { id: "partner", hi: "साथी", en: "Partner", Icon: PhoneIcon },
  { id: "station", hi: "स्टेशन", en: "Station", Icon: StationIcon },
  { id: "case", hi: "केस", en: "Case", Icon: CaseIcon },
] as const;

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
  const { store, snapshot } = useStation();
  const [picked, setPicked] = useState<{ tab: Tab; danger: string | null }>({ tab: "partner", danger: null });
  const old = useOld(snapshot);
  const { state, refused } = snapshot;
  const view = state === null ? null : currentCase(state);
  const danger = dangerKey(view);
  // A new danger brings the phone to the front once; after that the choice is free again.
  const active: Tab = danger !== null && picked.danger !== danger ? "partner" : picked.tab;
  const about = refused !== null && refused.caseId === view?.id ? refused : null;
  const first = state !== null && state.cases.length === 0 && state.simulator.faults.length === 0;
  // On a phone the partner's screen has no room for links, and a partner has no use for them.
  const links = <div className="mt-3 rounded-md bg-white lg:hidden"><ScreenLinks here="/" className="justify-between" /></div>;

  return (
    <Shell here="/" store={store} snapshot={snapshot} old={old}
      center={first
        ? <p data-testid="guide" className="font-semibold">1. Break something, at the bottom left.</p>
        : state?.storage === "memory" && <p className="text-sm text-[#d9cde4]">This demo session may reset.</p>}
      below={first && <p data-testid="guide-small" className="bg-bench px-3 py-1 text-center font-semibold text-white lg:hidden">1. Break something, on the Station screen.</p>}>
      {state !== null && (
        <>
          <main className="grid min-h-0 flex-1 lg:grid-cols-[25.5rem_20.5rem_minmax(0,1fr)] lg:gap-3 lg:p-3">
            <Panel id="station" active={active} className="max-lg:p-2.5">
              <StationPanel state={state} view={view} send={store.tap} old={old} />
              {links}
            </Panel>
            <Panel id="partner" active={active} className="!overflow-hidden">
              <PhonePanel state={state} view={view} refused={about} clockOffset={snapshot.clockOffset}
                offline={snapshot.link === "offline"} send={store.tap} onDanger={store.raise} />
            </Panel>
            <Panel id="case" active={active} className="bg-enamel p-3 lg:rounded-lg">
              <CasePanel key={view?.id} state={state} view={view} before={view === null ? undefined : snapshot.before[view.id]} refused={about} old={old} />
              {links}
              {state.storage === "memory" && <p className="mt-3 text-sm text-ink-soft lg:hidden">This demo session may reset.</p>}
            </Panel>
          </main>
          <nav aria-label="Screens" className="grid grid-cols-3 border-t-2 border-steel-deep bg-white lg:hidden">
            {TABS.map(({ id, hi, en, Icon }) => (
              <button key={id} type="button" aria-current={active === id ? "page" : undefined} onClick={() => setPicked({ tab: id, danger })}
                className={`flex min-h-14 flex-col items-center justify-center leading-tight ${active === id ? "bg-ink font-bold text-white" : "text-ink"}`}>
                <span className="flex items-center gap-1.5"><Icon className="size-5" /><span lang="hi">{hi}</span></span>
                <span className="text-[13px]">{en}{id === "partner" && danger !== null && active !== "partner" ? " (danger)" : ""}</span>
              </button>
            ))}
          </nav>
        </>
      )}
    </Shell>
  );
}
