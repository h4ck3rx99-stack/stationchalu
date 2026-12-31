/** What the technician's and the operations screen show, worked out from the state. Pure. */
import type { CheckAnswerId, CheckId, GeoPoint, JobCard, SlotNumber } from "../../core/types";
import type { AppState, CaseStateView, EvidenceState, ShownAction } from "../engine";
import type { JOB } from "../i18n/jobs";

const isActive = (card: JobCard): boolean => card.status === "assigned" || card.status === "en_route" || card.status === "on_site";
export const isDanger = (view: CaseStateView): boolean => view.state === "HAZARD" || view.hazard.status === "asking" || view.hazard.status === "active";

export function caseOf(state: AppState, card: JobCard): CaseStateView | null {
  return state.cases.find((view) => view.id === card.caseId) ?? null;
}

/** Jobs to do now: a danger first, then the oldest. Without any, the last one that is over. */
export function jobsToShow(state: AppState): readonly JobCard[] {
  const danger = (card: JobCard): number => {
    const view = caseOf(state, card);
    return view !== null && isDanger(view) ? 0 : 1;
  };
  const active = state.jobCards.filter(isActive).sort((a, b) => danger(a) - danger(b) || a.createdAtSimTime - b.createdAtSimTime);
  return active.length > 0 ? active : state.jobCards.slice(-1);
}

/** What is left to do for this technician: only once they are at the station. */
export function stepsFor(card: JobCard, view: CaseStateView | null): readonly ShownAction[] {
  return card.status === "on_site" ? (view?.checklist?.technicianActions ?? []) : [];
}

/** True for a case that has been closed before, whatever it is now. The gate writes only results and closings. */
const wasClosed = (view: CaseStateView): boolean => view.timeline.some(({ actor, type }) => actor === "gate" && type !== "gate_result");

/** The one line on a job card that says what to do now, or how the job ended. It must be true in every state. */
export function jobLine(card: JobCard, view: CaseStateView | null): keyof typeof JOB {
  const checking = view?.state === "VERIFYING";
  switch (card.status) {
    case "assigned":
    case "en_route":
      return checking ? "arrivedWhileChecking" : "arrivedFirst";
    case "on_site":
      if (!checking) return "signOffWhy";
      return stepsFor(card, view).length > 0 ? "stepFirst" : "checking";
    case "cancelled":
      return "cancelledWhy";
    case "done":
      if (checking) return (view.checklist?.actions.length ?? 0) > 0 ? "stepLeft" : "checking";
      if (view === null || view.state === "CLOSED") return "doneWhy";
      return wasClosed(view) ? "openedAgain" : "notProven";
  }
}

export interface CheckLine {
  readonly key: string;
  readonly checkId: CheckId;
  readonly slot: SlotNumber | null;
  readonly answer: CheckAnswerId | null;
  /** How a battery swap compared with the readings, or null for the other checks. */
  readonly outcome: NonNullable<EvidenceState["confirmation"]>["outcome"] | null;
}

/** The checks on a job card, oldest first. Only the newest answer to a swap check has been compared. */
export function checkLines(card: JobCard): CheckLine[] {
  const outcomes = new Map<CheckId, CheckLine["outcome"]>();
  for (const { observation, ...item } of card.rankedCauses[0]?.evidence ?? []) {
    // The engine adds the comparison to its evidence; the shared contract has no field for it.
    const { confirmation } = item as Pick<EvidenceState, "confirmation">;
    if (observation.kind === "answer" && confirmation !== undefined) outcomes.set(observation.checkId, confirmation.outcome);
  }
  return card.checksDone.map(({ checkId, slot, answer }, index) => {
    const newest = !card.checksDone.slice(index + 1).some((later) => later.checkId === checkId);
    return { key: `${index} ${checkId}`, checkId, slot, answer, outcome: newest ? (outcomes.get(checkId) ?? null) : null };
  });
}

/** Needs a technician, and none is free. While the partner is still being asked about a danger, nobody is sent yet. */
export const isUrgent = (view: CaseStateView): boolean => view.noTechnicianFree && view.hazard.status !== "asking";

/** Open cases: first those that nobody comes to, then a danger, then what a person has to decide, then the one that has waited longest. */
export function openCases(state: AppState): readonly CaseStateView[] {
  return state.cases
    .filter((view) => view.state !== "CLOSED")
    .sort((a, b) =>
      Number(isUrgent(b)) - Number(isUrgent(a)) || Number(isDanger(b)) - Number(isDanger(a)) ||
      Number(b.needsDecision !== null) - Number(a.needsDecision !== null) || a.openedAt - b.openedAt);
}

/**
 * Simulated time from the report until the readings proved the repair, or until
 * now. For a case that was opened again, the time in between does not count.
 */
export function downtime(view: Pick<CaseStateView, "openedAt" | "timeline">, now: number): number {
  let total = 0;
  let since: number | null = view.openedAt;
  for (const { type, actor, simTime } of view.timeline) {
    // The gate writes two things only: the result of a check, and the closing.
    if (actor === "gate" && type !== "gate_result" && since !== null) {
      total += simTime - since;
      since = null;
    } else if (type === "case_reported" && since === null) {
      since = simTime;
    }
  }
  return total + (since === null ? 0 : Math.max(0, now - since));
}

const KM_PER_DEGREE = 111.195;

export interface MapFrame {
  readonly width: number;
  readonly height: number;
  /** Pixels for one kilometre, the same in both directions. */
  readonly perKm: number;
  /** `far`: too far away to draw to scale, so it stands at the edge, in the right direction. */
  readonly at: (point: GeoPoint) => { readonly x: number; readonly y: number; readonly far: boolean };
}

/** Our choice: one place far away must not squeeze all the others together. */
const NEAR_KM = 4;

/** Straight-line distance on the small scale of this map. */
export function mapKm(a: GeoPoint, b: GeoPoint): number {
  const kmEast = KM_PER_DEGREE * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((b.lng - a.lng) * kmEast, (b.lat - a.lat) * KM_PER_DEGREE);
}

/**
 * Fits what is near the first point into a frame, north up and to scale, with
 * room at the edges for names. Anything further away is put at the edge.
 */
export function mapFrame(all: readonly GeoPoint[], width: number, height: number, margin: number): MapFrame {
  const points = all.filter((point) => mapKm(all[0], point) <= NEAR_KM);
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const middle = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  const kmEast = KM_PER_DEGREE * Math.cos((middle.lat * Math.PI) / 180);
  const spanEast = (Math.max(...lngs) - Math.min(...lngs)) * kmEast;
  const spanNorth = (Math.max(...lats) - Math.min(...lats)) * KM_PER_DEGREE;
  const perKm = Math.min((width - 2 * margin) / Math.max(spanEast, 0.5), (height - 2 * margin) / Math.max(spanNorth, 0.5));
  return {
    width, height, perKm,
    at: (point) => {
      const [dx, dy] = [(point.lng - middle.lng) * kmEast * perKm, -(point.lat - middle.lat) * KM_PER_DEGREE * perKm];
      const over = Math.max(Math.abs(dx) / (width / 2 - margin), Math.abs(dy) / (height / 2 - margin), 1);
      // A hair of tolerance, so that the outermost near point is not called far.
      const far = over > 1.001;
      return { x: width / 2 + dx / (far ? over : 1), y: height / 2 + dy / (far ? over : 1), far };
    },
  };
}
