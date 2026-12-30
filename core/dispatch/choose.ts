import { roadDistanceKm, travelMinutes } from "../geo";
import type { PartId, RankedCause, Station, Technician, TechnicianSkill } from "../types";
import { dispatchInfo } from "./causes";

export interface ChooseInput {
  readonly technicians: readonly Technician[];
  readonly causes: readonly RankedCause[];
  readonly station: Pick<Station, "location">;
  readonly hazard: boolean;
}

/** exact = has the skill the cause needs; general = a generalist; none = neither. */
export type SkillMatch = "exact" | "general" | "none";

export interface RankedTechnician {
  readonly technician: Technician;
  readonly skillMatch: SkillMatch;
  /** null when no part is needed or the likely part is unknown. */
  readonly hasLikelyPart: boolean | null;
  readonly travelMinutes: number;
  readonly reasons: readonly string[];
}

export type ChooseResult =
  | {
      readonly status: "chosen";
      readonly technician: Technician;
      /** Best first; the first entry is the chosen technician. */
      readonly ranked: readonly RankedTechnician[];
    }
  | {
      readonly status: "nobody_available";
      readonly reason: string;
      readonly ranked: readonly [];
    };

const SKILL_ORDER: Readonly<Record<SkillMatch, number>> = { exact: 0, general: 1, none: 2 };

function matchSkill(technician: Technician, skill: TechnicianSkill): SkillMatch {
  if (technician.skills.includes(skill)) {
    return "exact";
  }
  return technician.skills.includes("general") ? "general" : "none";
}

function describe(
  match: SkillMatch,
  skill: TechnicianSkill,
  part: PartId | null,
  hasPart: boolean | null,
  minutes: number,
): readonly string[] {
  const skillText = {
    exact: `Has the ${skill} skill`,
    general: `No ${skill} skill, but has general skills`,
    none: `Does not have the ${skill} skill`,
  }[match];
  let partText = part === "none" ? "No part needed" : "Likely part is not known";
  if (hasPart !== null) {
    partText = `${hasPart ? "Has" : "Does not have"} the likely part in the van (${part})`;
  }
  return [skillText, partText, `About ${Math.round(minutes)} min away`];
}

/**
 * Ranks available technicians by skill, then likely part, then travel time.
 * In a hazard, travel time comes before the part.
 */
export function choose(input: ChooseInput): ChooseResult {
  const { skill, part } = dispatchInfo(input.causes);
  const ranked = input.technicians
    .filter((t) => t.available)
    .map((technician): RankedTechnician => {
      const skillMatch = matchSkill(technician, skill);
      const hasLikelyPart =
        part === null || part === "none" ? null : technician.vanParts.includes(part);
      const minutes = travelMinutes(roadDistanceKm(technician.location, input.station.location));
      return {
        technician,
        skillMatch,
        hasLikelyPart,
        travelMinutes: minutes,
        reasons: describe(skillMatch, skill, part, hasLikelyPart, minutes),
      };
    })
    .sort((a, b) => {
      const bySkill = SKILL_ORDER[a.skillMatch] - SKILL_ORDER[b.skillMatch];
      const byPart = Number(b.hasLikelyPart ?? false) - Number(a.hasLikelyPart ?? false);
      const byTravel = a.travelMinutes - b.travelMinutes;
      return (
        bySkill ||
        (input.hazard ? byTravel || byPart : byPart || byTravel) ||
        (a.technician.id < b.technician.id ? -1 : 1)
      );
    });

  if (ranked.length === 0) {
    return {
      status: "nobody_available",
      reason:
        input.technicians.length === 0
          ? "Nobody available: there are no technicians on the list."
          : `Nobody available: all ${input.technicians.length} technicians are busy or off duty.`,
      ranked: [],
    };
  }
  return { status: "chosen", technician: ranked[0].technician, ranked };
}
