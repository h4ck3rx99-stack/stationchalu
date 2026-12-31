"use client";

import Link from "next/link";
import type { AppState, CaseStateView } from "../lib/engine";
import { downtime, isDanger, isUrgent, openCases } from "../lib/client/ops";
import { clockText } from "../lib/client/view";
import { driverWords } from "../lib/i18n/drivers";
import { CASE_TITLES, CAUSE_NAMES, NEEDS_DECISION } from "../lib/i18n/names";
import { STATION_LINES, isCrossed, stationLine } from "../lib/i18n/stations";
import { CheckIcon, CrossIcon, RiderIcon, WaitIcon, WarningIcon, WrenchIcon } from "./icons";
import { LinksRow, Shell, useOld, useStation } from "./Shell";
import { StationMap } from "./StationMap";

const slotsText = (view: CaseStateView): string => (view.affectedSlots.length === 0 ? "whole station" : `slot ${view.affectedSlots.join(", ")}`);

function OpenCase({ state, view }: { state: AppState; view: CaseStateView }) {
  const danger = isDanger(view);
  const job = state.jobCards.find((card) => card.id === view.jobCardId && card.status !== "done" && card.status !== "cancelled");
  const technician = state.technicians.find((each) => each.id === job?.technicianId);
  const top = view.ranking[0];
  // A danger has its own words, and comes first.
  const undecided = danger ? null : view.needsDecision;
  return (
    <li data-testid={`ops-${view.id}`} data-danger={danger} data-urgent={isUrgent(view)} data-undecided={undecided !== null} className={`rounded-lg border-2 px-3 py-2 leading-tight ${danger || isUrgent(view) ? "border-brick bg-brick-tint" : undecided !== null ? "border-ink bg-white" : "border-steel-deep bg-white"}`}>
      {isUrgent(view) && (
        <p className="-mx-3 -mt-2 mb-2 flex items-center gap-2 bg-brick px-3 py-1.5 font-bold text-white" data-testid="urgent"><WarningIcon className="size-5 shrink-0" />
          <span className="flex-1">Urgent: no technician assigned</span><span className="figures whitespace-nowrap">waiting {clockText(state.clock.simTime - (view.noTechnicianSince ?? state.clock.simTime))}</span></p>
      )}
      {undecided !== null && (
        <p className="-mx-3 -mt-2 mb-2 flex items-center gap-2 bg-ink px-3 py-1.5 font-bold text-white" data-testid="needs-decision"><WaitIcon className="size-5 shrink-0" />
          <span className="flex-1">{NEEDS_DECISION.title}</span><span className="figures whitespace-nowrap">waiting {clockText(state.clock.simTime - undecided.since)}</span></p>
      )}
      <div className="flex items-start justify-between gap-3">
        <h3 className={`flex items-center gap-1.5 text-lg font-bold ${danger ? "text-brick" : ""}`}>{danger && <WarningIcon className="size-6 shrink-0" />}{view.hazard.status === "asking" ? "Possible danger: asking the partner" : danger ? "Danger" : view.state === "TECHNICIAN" && job !== undefined ? "A technician is on this case" : CASE_TITLES[view.state]}</h3>
        <p className="whitespace-nowrap text-right text-sm text-ink-soft"><strong className="figures block text-2xl leading-none text-ink" data-testid="downtime">{clockText(downtime(view, state.clock.simTime))}</strong>open so far</p>
      </div>
      <p>Station 1, {slotsText(view)}. {danger ? "All checks are stopped." : top === undefined ? "" : `Most likely: ${CAUSE_NAMES[top.causeId].toLowerCase()}, ${Math.floor(top.probability * 100 + 1e-9)}%.`}</p>
      {undecided !== null && <p className="mt-1 font-semibold">{NEEDS_DECISION.why}</p>}
      {isUrgent(view)
        ? <p className="mt-1 flex items-center gap-1.5 font-bold text-brick"><WarningIcon className="size-5 shrink-0" />No technician is free. Please find one.</p>
        : job !== undefined && (
          <p className="mt-1 flex items-center gap-1.5"><WrenchIcon className="size-5 shrink-0" />{technician?.name} {job.status === "on_site" ? "is at the station" : "is on the way"}.
            <Link href="/technician" className="inline-flex min-h-6 items-center font-semibold underline underline-offset-4">Job card</Link></p>
        )}
    </li>
  );
}

function Cases({ state }: { state: AppState }) {
  const open = openCases(state);
  const closed = state.cases.filter((view) => view.state === "CLOSED").slice(0, 4);
  return (
    <section aria-labelledby="cases-title" className="space-y-2">
      <div>
        <h2 id="cases-title" className="text-xl font-bold">Open cases: {open.length}</h2>
        <p className="text-sm leading-tight text-ink-soft">Downtime is counted from the report until the readings prove the repair, in simulated time.</p>
      </div>
      {open.length === 0
        ? <p className="flex items-center gap-2 rounded-lg bg-white px-3 py-3 text-lg font-semibold"><CheckIcon className="size-6 text-leaf" />No case is open.</p>
        : <ul className="space-y-2" data-testid="open-cases">{open.map((view) => <OpenCase key={view.id} state={state} view={view} />)}</ul>}
      {closed.length > 0 && (
        <>
          <h3 className="font-bold">Closed by the live readings</h3>
          <ul className="rounded-lg bg-white px-3 py-1" data-testid="closed-cases">
            {closed.map((view) => (
              <li key={view.id} className="flex items-center justify-between gap-2 py-1"><span className="flex items-center gap-1.5"><CheckIcon className="size-5 text-leaf" />Station 1, {slotsText(view)}</span>
                <span className="text-sm">open for <strong className="figures text-base">{clockText(downtime(view, state.clock.simTime))}</strong></span></li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function DriverLine({ state, driver: each }: { state: AppState; driver: AppState["drivers"][number] }) {
  const { driver, status } = each;
  const { title, why } = driverWords(each, (id) => state.stations.find((station) => station.id === id)?.name ?? "another station");
  const Icon = status === "unserved" ? CrossIcon : status === "expired" ? WaitIcon : RiderIcon;
  return (
    <li data-testid={`driver-${driver.id}`} data-status={status}
      className={`flex gap-2 rounded-lg border-2 px-3 py-2 leading-tight ${status === "unserved" ? "border-brick bg-brick-tint" : "border-steel-deep bg-white"}`}>
      <Icon className="mt-0.5 size-6 shrink-0" /><div><p className="font-bold">{driver.displayName}: {title.en}</p><p className="text-[15px]">{why.en}</p></div>
    </li>
  );
}

function Stock({ state }: { state: AppState }) {
  return (
    <section aria-labelledby="stock-title">
      <h2 id="stock-title" className="text-xl font-bold">Stations and stock</h2>
      <table className="mt-1 w-full rounded-lg bg-white text-left" data-testid="stock">
        <thead className="text-sm text-ink-soft"><tr><th scope="col" className="px-3 pt-1 font-semibold">Station</th><th scope="col" className="text-right font-semibold">Charged</th><th scope="col" className="px-3 text-right font-semibold">Waiting</th></tr></thead>
        <tbody>
          {state.stations.map((station) => {
            const line = stationLine(state, station.id);
            return (
              <tr key={station.id} className="border-t border-steel">
                <th scope="row" className="px-3 py-1 font-semibold">{station.id === state.station.id ? "Station 1" : station.name}
                  {line !== null && <span data-testid="station-line" className={`ml-2 inline-flex items-center gap-1 text-sm font-bold ${isCrossed(line) ? "text-brick" : "text-ink-soft"}`}>{isCrossed(line) ? <CrossIcon /> : <WaitIcon />}{STATION_LINES[line].en}</span>}
                  {line === null && station.chargedStock === 0 && <span className="ml-2 text-sm font-bold text-brick">none charged</span>}</th>
                <td className="figures text-right text-lg font-bold">{station.chargedStock}</td>
                <td className="figures px-3 text-right text-lg">{station.queueLength}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function OperationsScreen() {
  const { store, snapshot } = useStation();
  const old = useOld(snapshot);
  const { state } = snapshot;
  // Nobody else can help these, so they come first.
  const drivers = state === null ? [] : [...state.drivers].sort((a, b) => Number(b.status === "unserved") - Number(a.status === "unserved"));
  return (
    <Shell here="/operations" store={store} snapshot={snapshot} old={old} below={<LinksRow here="/operations" />}>
      {state !== null && (
        <main data-old={old} className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-3 max-lg:auto-rows-max lg:grid-cols-[25rem_minmax(0,1fr)_22rem] lg:overflow-hidden">
          <div data-scrolls="" tabIndex={0} role="region" aria-label="Cases" className="relative lg:min-h-0 lg:overflow-y-auto"><Cases state={state} /></div>
          <StationMap state={state} />
          <div data-scrolls="" tabIndex={0} role="region" aria-label="Drivers and stock" className="relative space-y-3 lg:min-h-0 lg:overflow-y-auto">
            <section aria-labelledby="drivers-title">
              <h2 id="drivers-title" className="text-xl font-bold">Drivers</h2>
              <ul className="mt-1 space-y-2">{drivers.map((each) => <DriverLine key={each.driver.id} state={state} driver={each} />)}</ul>
            </section>
            <Stock state={state} />
          </div>
        </main>
      )}
    </Shell>
  );
}
