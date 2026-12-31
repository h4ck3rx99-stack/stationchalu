/** What is true about a station, in both languages. An open case is not yet a fault, and a repair is not yet proof. */
import type { AppState, CaseStateView } from "../engine";
import { isSilent, showsFault } from "../client/view";
import type { Words } from "./reasons";

export const STATION_LINES = {
  danger: { hi: "खतरा", en: "Danger" },
  no_contact: { hi: "संपर्क नहीं", en: "No contact" },
  fault_shown: { hi: "रीडिंग में खराबी", en: "Fault shown" },
  not_proven: { hi: "मरम्मत अभी पक्की नहीं", en: "Not yet proven fixed" },
  open_case: { hi: "केस खुला है", en: "Open case" },
} as const satisfies Record<string, Words>;
export type StationLine = keyof typeof STATION_LINES;

/** A danger that was reported or measured. One that the partner is still being asked about is only possible. */
export const dangerActive = ({ state, hazard }: Pick<CaseStateView, "state" | "hazard">): boolean =>
  hazard.status === "active" || (state === "HAZARD" && hazard.status !== "asking");

/** The most serious thing the state proves about a station, or null. Only our own station has cases and readings. */
export function stationLine(state: Pick<AppState, "station" | "cases" | "readings">, stationId: string): StationLine | null {
  if (stationId !== state.station.id) return null;
  const open = state.cases.filter((view) => view.state !== "CLOSED");
  if (open.some(dangerActive)) return "danger";
  if (isSilent(state.readings)) return "no_contact";
  if (showsFault(state.readings)) return "fault_shown";
  if (open.length === 0) return null;
  return open.every((view) => view.state === "VERIFYING") ? "not_proven" : "open_case";
}

/** The red cross is only for these. */
export const isCrossed = (line: StationLine | null): boolean => line === "danger" || line === "fault_shown";
