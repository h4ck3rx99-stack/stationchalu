"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { StationStore, type Snapshot } from "../lib/client/store";
import { clockText } from "../lib/client/view";
import { LINK } from "../lib/i18n/link";
import { wordsFor } from "../lib/i18n/reasons";
import { useNow } from "./hooks";
import { WaitIcon, WarningIcon } from "./icons";
import { Away, Outage, Paused, Waking } from "./LinkState";
import { Sending } from "./ui";

const SPEEDS = [1, 5, 10, 30, 60] as const;
/** The three screens. All show the same session, because they share its cookie. */
const SCREENS = [
  { href: "/", name: "Station" },
  { href: "/technician", name: "Technician" },
  { href: "/operations", name: "Operations" },
] as const;
export type Screen = (typeof SCREENS)[number]["href"];

export function ScreenLinks({ here, className = "" }: { here: Screen; className?: string }) {
  return (
    <nav aria-label="All screens" className={`flex gap-1 ${className}`}>
      {SCREENS.map(({ href, name }) => (
        <Link key={href} href={href} aria-current={href === here ? "page" : undefined}
          className={`flex min-h-11 items-center rounded-md px-2.5 font-semibold lg:min-h-9 ${href === here ? "underline decoration-marigold decoration-[3px] underline-offset-[6px]" : "hover:underline"}`}>
          {name}
        </Link>
      ))}
    </nav>
  );
}

/** One store for each open page. It asks for the state while the page is visible. */
export function useStation(): { store: StationStore; snapshot: Snapshot } {
  const [store] = useState(() => new StationStore());
  return { store, snapshot: useSyncExternalStore(store.subscribe, store.get, store.getOnServer) };
}

function Clock({ snapshot, onSpeed }: { snapshot: Snapshot; onSpeed: (speed: number) => void }) {
  const now = useNow(250);
  const clock = snapshot.state?.clock;
  if (clock === undefined) return null;
  // The server's clock, carried on between two answers.
  const time = clock.anchorSimTime + (now + snapshot.clockOffset - clock.anchorServerTime) * clock.speed;
  const speeds = [...new Set<number>([...SPEEDS, clock.speed])].sort((a, b) => a - b);
  return (
    <div className="flex items-center gap-2">
      <p className="figures hidden text-lg font-semibold sm:block"><span className="sr-only">Simulated time </span>{clockText(snapshot.link === "live" && !snapshot.paused && !snapshot.waking ? Math.max(time, clock.simTime) : clock.simTime)}</p>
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

/** Without news for too long, nothing on the screen may pass for live. */
export function useOld(snapshot: Snapshot): boolean {
  const now = useNow(500);
  return snapshot.state !== null && (snapshot.paused || now - snapshot.newsAt > snapshot.freshForMs);
}

/** Things to know about the demo itself, one line at a time, the most important first. */
function Notices({ snapshot, old, onReset, onAwayRead }: { snapshot: Snapshot; old: boolean; onReset: () => void; onAwayRead: () => void }) {
  const { state, link, errorCode } = snapshot;
  const seen = state === null || !old ? null : (
    <span data-testid="old">Old readings, last seen {clockText(state.clock.simTime)}.</span>
  );
  if (snapshot.paused) return <Paused seen={link === "unreachable" ? null : seen} />;
  // That has the whole screen.
  if (link === "unreachable") return null;
  if (link === "offline" || link === "failed") {
    const { hi, en } = wordsFor(link === "offline" ? "offline" : (errorCode ?? "internal"));
    return (
      <p role="alert" data-testid="offline" className="flex flex-wrap items-center justify-center gap-x-3 bg-brick px-3 py-1.5 text-center font-semibold leading-tight text-white">
        <WarningIcon className="size-5" /><span lang="hi">{hi}</span><span>{en}</span>{seen}
      </p>
    );
  }
  if (snapshot.waking && state !== null) return <Waking seen={seen} />;
  if (snapshot.away !== null && snapshot.danger === null) return <Away changes={snapshot.away} onClose={onAwayRead} />;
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

/** What every screen has around it: the header with the clock, what to know about the demo, and the links. */
export function Shell({ here, store, snapshot, old, center, below, children }: {
  here: Screen; store: StationStore; snapshot: Snapshot; old: boolean; center?: ReactNode; below?: ReactNode; children: ReactNode;
}) {
  const { state } = snapshot;
  return (
    <Sending value={snapshot.sending}>
      <div className="flex h-dvh flex-col">
        <header className="on-dark flex min-h-12 items-center gap-x-3 bg-ink px-3 py-0.5 text-white">
          <h1 className="text-xl font-extrabold tracking-tight">StationChalu</h1>
          <p data-testid="simulated-label" title="Every reading, driver and event is made up. Fault chances are our own assumptions."
            className="whitespace-nowrap rounded border-2 border-marigold px-1.5 text-sm font-semibold leading-snug text-marigold">Simulated data</p>
          <ScreenLinks here={here} className="max-lg:hidden" />
          <div className="flex-1 text-center max-lg:hidden">{center}</div>
          <div className="ml-auto"><Clock snapshot={snapshot} onSpeed={(speed) => void store.send({ type: "set_speed", speed })} /></div>
        </header>
        {/* Over the page: connections come and go, and must not push the buttons about. */}
        <div className="pointer-events-none relative z-20 h-0 [&_button]:pointer-events-auto">
          <Notices snapshot={snapshot} old={old} onReset={() => void store.send({ type: "reset_session" })} onAwayRead={store.dismissAway} />
        </div>
        {/* The advice for a danger is on the page: this one makes room and covers none of it. */}
        {snapshot.away !== null && snapshot.danger !== null && !snapshot.paused && snapshot.link !== "unreachable" && <Away compact changes={snapshot.away} onClose={store.dismissAway} />}
        {below}
        {snapshot.link === "unreachable" && <Outage danger={snapshot.danger} retrying={snapshot.retrying} onRetry={store.retry} />}
        {state === null ? snapshot.link !== "unreachable" && (
          <main className="grid flex-1 place-items-center p-6 text-center">
            <p className="max-w-md text-xl leading-snug">Takes a battery-swapping station from a fault report to a verified fix.
              <span className="mt-2 block text-base text-ink-soft" role="status">{snapshot.waking ? <><span lang="hi">{LINK.waking.hi}</span> {LINK.waking.en}</> : snapshot.link === "loading" ? "Opening your own demo station" : "Trying again"}</span></p>
          </main>
        ) : (
          // Hidden and not removed, so that what somebody has typed is still there afterwards.
          <div className={snapshot.link === "unreachable" ? "hidden" : "contents"}>{children}</div>
        )}
      </div>
    </Sending>
  );
}

/** On a phone, for the screens that have no tabs of their own below. */
export function LinksRow({ here }: { here: Screen }) {
  return <div className="on-dark bg-bench text-white lg:hidden"><ScreenLinks here={here} className="justify-between px-1" /></div>;
}
