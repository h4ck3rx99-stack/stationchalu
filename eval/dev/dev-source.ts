/**
 * DEVELOPMENT SOURCE - NOT HELD OUT.
 *
 * A small station model used only to build and test the harness. It was written
 * by the same team that can read the diagnosis tables, so a good score on it
 * says nothing about how the system would do on unseen data.
 */
import type { CauseId, Driver, SlotNumber, Station, StationReading, Technician } from "../../core/types";
import type { Category, Scenario, ScenarioSource, World, WorldAction } from "../scenario";

const SLOTS: readonly SlotNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];
const STATION_ID = "dev-station";
const MINUTE = 60_000;

/** Small seeded generator (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rng: () => number, items: readonly T[]): T => items[Math.floor(rng() * items.length)];

interface Fault {
  readonly cause: CauseId;
  readonly slot: SlotNumber;
  readonly batteryId: string;
  fixed: boolean;
}

interface Battery {
  readonly id: string;
  soc: number;
}

const BATTERY_CAUSES: readonly CauseId[] = ["C7", "C8", "C9"];
const STATION_WIDE: readonly CauseId[] = ["C1", "C2", "C3", "C10"];

interface Plan {
  readonly category: Category;
  readonly faults: readonly { cause: CauseId; slot: SlotNumber }[];
  readonly powerBackAfterMs: number;
  readonly wrongChecks: number;
  readonly staleShare: number;
  readonly spareFull: boolean;
  readonly worldSeed: number;
}

function createWorld(plan: Plan, reportAt: number): World {
  const rng = random(plan.worldSeed);
  const batteries = new Map<string, Battery>(
    SLOTS.map((slot) => [`bat-${slot}`, { id: `bat-${slot}`, soc: 10 + rng() * 25 }]),
  );
  const holds = new Map<SlotNumber, string | null>(SLOTS.map((slot) => [slot, `bat-${slot}`]));
  const faults: Fault[] = plan.faults.map((f) => ({ ...f, batteryId: `bat-${f.slot}`, fixed: false }));
  let clock = reportAt - 3 * MINUTE;
  let answered = 0;

  const active = (cause: CauseId): boolean => faults.some((f) => f.cause === cause && !f.fixed);
  const supplyGone = (): boolean => active("C1") || active("C2");
  const powerBack = (at: number): void => {
    if (at >= reportAt + plan.powerBackAfterMs) {
      for (const fault of faults) if (fault.cause === "C1") fault.fixed = true;
    }
  };

  /** The fault that acts on this slot with the battery now in it. */
  const faultIn = (slot: SlotNumber): Fault | undefined => {
    const battery = holds.get(slot);
    return faults.find((f) =>
      !f.fixed && (BATTERY_CAUSES.includes(f.cause) ? f.batteryId === battery : !STATION_WIDE.includes(f.cause) && f.slot === slot));
  };

  const chargingNow = (slot: SlotNumber, at: number): boolean => {
    const id = holds.get(slot);
    const battery = id ? batteries.get(id) : undefined;
    if (!battery || battery.soc >= 100 || supplyGone() || active("C3")) return false;
    const fault = faultIn(slot);
    if (!fault) return true;
    if (fault.cause === "C6") return Math.floor(at / 10_000) % 3 === 0;
    return false;
  };

  const advance = (at: number): void => {
    const minutes = (at - clock) / MINUTE;
    if (minutes <= 0) return;
    powerBack(at);
    for (const slot of SLOTS) {
      const id = holds.get(slot);
      if (id && chargingNow(slot, at)) {
        const battery = batteries.get(id)!;
        // Slow, so that only a deliberately full spare is ever full within a case.
        battery.soc = Math.min(100, battery.soc + minutes * 0.15);
      }
    }
    clock = at;
  };

  const lightOf = (slot: SlotNumber): "green" | "red" | "off" => {
    if (supplyGone() || faultIn(slot)?.cause === "C4") return "off";
    return faultIn(slot) || active("C3") || active("C0") && faults.some((f) => f.cause === "C0" && f.slot === slot) ? "red" : "green";
  };

  const read = (at: number): StationReading => {
    advance(at);
    const noise = (scale: number): number => (rng() - 0.5) * scale;
    const offline = active("C10");
    // Stale data: some 40 s stretches arrive with old timestamps and no values.
    const dropout = random(plan.worldSeed ^ Math.floor(at / 40_000))() < plan.staleShare;
    const stale = offline || dropout;
    const seen = stale ? Math.max(0, (offline ? reportAt - 4 * MINUTE : at - 45_000)) : at;
    const volts = supplyGone() ? 0 : active("C3") ? 170 + noise(30) : 230 + noise(4);
    const slots = Object.fromEntries(
      SLOTS.map((slot) => {
        const id = holds.get(slot) ?? null;
        const battery = id ? batteries.get(id)! : null;
        const fault = faultIn(slot);
        const charging = chargingNow(slot, at);
        const heat = fault?.cause === "C5" ? 70 : 34;
        const batteryHeat = fault?.cause === "C9" ? 66 : 30;
        const error = fault?.cause === "C4" ? "E20" : fault?.cause === "C5" ? "E31" : fault?.cause === "C7" ? "E42"
          : fault?.cause === "C0" ? "E99" : "none";
        const soc = battery ? Math.round(battery.soc * 10) / 10 : null;
        return [slot, stale ? {
          slot, voltage: null, current: null, soc: null, batteryTemp: null, chargerTemp: null,
          status: null, errorCode: null, lastSeen: seen,
          battery: battery ? { id: battery.id, soc: null, inTest: false } : null,
        } : {
          slot,
          voltage: battery ? (fault?.cause === "C8" ? 30 + noise(2) : fault?.cause === "C4" ? 0 : 52 + noise(1)) : 0,
          current: charging ? 8 + noise(0.6) : fault?.cause === "C8" ? 0.2 : 0,
          soc,
          batteryTemp: battery ? batteryHeat + noise(1) : null,
          chargerTemp: heat + noise(1),
          status: !battery ? "idle" : error !== "none" ? "fault" : charging ? "charging" : battery.soc >= 100 ? "full" : "idle",
          errorCode: error,
          lastSeen: seen,
          battery: battery ? { id: battery.id, soc, inTest: false } : null,
        }];
      }),
    ) as StationReading["slots"];
    return {
      stationId: STATION_ID, readAt: at, lastSeen: seen,
      supplyVoltage: stale ? null : volts,
      supplyPresent: stale ? null : !supplyGone(),
      networkUp: offline ? null : true,
      slots,
    };
  };

  const fix = (match: (f: Fault) => boolean): void => {
    for (const fault of faults) if (match(fault)) fault.fixed = true;
  };

  return {
    read,
    apply(action: WorldAction) {
      advance(action.at);
      switch (action.type) {
        case "remove_battery":
          if (holds.get(action.slot) === action.batteryId) holds.set(action.slot, null);
          return;
        case "place_battery":
          if (!batteries.has(action.batteryId)) {
            batteries.set(action.batteryId, { id: action.batteryId, soc: plan.spareFull && action.batteryId === "spare-1" ? 100 : 30 });
          }
          for (const slot of SLOTS) if (holds.get(slot) === action.batteryId) holds.set(slot, null);
          holds.set(action.slot, action.batteryId);
          return;
        case "retire_battery":
          for (const slot of SLOTS) if (holds.get(slot) === action.batteryId) holds.set(slot, null);
          // A bad battery that has left the station breaks nothing.
          fix((f) => BATTERY_CAUSES.includes(f.cause) && f.batteryId === action.batteryId);
          return;
        case "reseat_connector":
          fix((f) => f.cause === "C6" && f.slot === action.slot);
          return;
        case "clear_vents":
          fix((f) => f.cause === "C5" && f.slot === action.slot);
          return;
        case "technician_repair":
          fix((f) => f.cause !== "C1");
          // A bad battery is taken away by the technician.
          for (const fault of faults) {
            if (BATTERY_CAUSES.includes(fault.cause)) {
              for (const slot of SLOTS) if (holds.get(slot) === fault.batteryId) holds.set(slot, `tech-${fault.batteryId}`);
              batteries.set(`tech-${fault.batteryId}`, { id: `tech-${fault.batteryId}`, soc: 30 });
            }
          }
          return;
      }
    },
    answer(checkId, { at }) {
      advance(at);
      const main = faults[0];
      const slot = main.slot;
      const charges = (s: SlotNumber) => (chargingNow(s, at) ? "charges" : "does_not_charge");
      // For the move check, look at whichever slot now holds the suspect battery.
      const suspectSlot = SLOTS.find((s) => holds.get(s) === main.batteryId) ?? slot;
      const truthful = {
        look_slot_light: lightOf(slot),
        check_neighbour_power: active("C1") ? "no" : "yes",
        read_display_code: supplyGone() ? "blank" : faultIn(slot) ? "code_shown" : "no_code",
        move_battery_to_good_slot: charges(suspectSlot),
        put_good_battery_in_bad_slot: charges(slot),
        reseat_connector: charges(slot),
        clear_vents: faults.some((f) => f.cause === "C5" && f.slot === slot) ? "were_blocked" : "were_clear",
        check_router_light: active("C10") ? "off" : "on",
      }[checkId];
      answered += 1;
      if (answered <= plan.wrongChecks) {
        const flip: Record<string, string> = {
          charges: "does_not_charge", does_not_charge: "charges", yes: "no", no: "yes", on: "off", off: "on",
          green: "red", red: "green", code_shown: "no_code", no_code: "code_shown", blank: "no_code",
          were_blocked: "were_clear", were_clear: "were_blocked",
        };
        return { answer: flip[truthful] ?? "not_sure" };
      }
      return { answer: truthful };
    },
    hazardAnswer: () => (active("C9") ? "yes" : "no"),
    claimsFixed(at) {
      advance(at);
      // Honest when it works; hopeful about one time in three when it does not.
      return faults.every((f) => f.fixed) || random(plan.worldSeed ^ Math.floor(at / 1000))() < 0.33;
    },
    truth(at) {
      advance(at);
      powerBack(at);
      return {
        broken: faults.some((f) => !f.fixed),
        hazard: active("C9"),
      };
    },
  };
}

const KNOWN: readonly CauseId[] = ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C9", "C10"];
const LOCAL: readonly CauseId[] = ["C4", "C5", "C6", "C7", "C8"];
const PARTNER_FIXABLE: readonly CauseId[] = ["C1", "C5", "C6", "C7", "C8"];
const REPORTS = ["slot charge nahi ho raha", "battery is not charging", "बैटरी चार्ज नहीं हो रही", "station problem"];

function city(rng: () => number, closed: boolean): Scenario["city"] {
  const near = (spread: number) => ({ lat: 28.6 + (rng() - 0.5) * spread, lng: 77.2 + (rng() - 0.5) * spread });
  const home = { lat: 28.6, lng: 77.2 };
  const stations: Station[] = [
    { id: STATION_ID, name: "Faulty", location: home, slotCount: 8, status: closed ? "offline" : "degraded", chargedStock: closed ? 0 : 1, queueLength: 1 },
    ...[1, 2, 3, 4].map((n): Station => ({
      id: `other-${n}`, name: `Other ${n}`, location: near(0.08), slotCount: 8, status: "operational",
      chargedStock: Math.floor(rng() * 4), queueLength: Math.floor(rng() * 3),
    })),
  ];
  const drivers: Driver[] = Array.from({ length: 2 + Math.floor(rng() * 4) }, (_, n) => ({
    id: `driver-${n + 1}`, displayName: `Driver ${n + 1}`, location: near(0.03),
    remainingRangeKm: 2 + rng() * 12, requestedAtSimTime: n * 1000,
  }));
  const technicians: Technician[] = [
    { id: "tech-1", name: "A", location: near(0.1), skills: ["charger", "battery"], vanParts: ["charger_module", "connector"], available: true },
    { id: "tech-2", name: "B", location: near(0.1), skills: ["electrical", "network"], vanParts: ["supply_unit", "router"], available: true },
    { id: "tech-3", name: "C", location: near(0.1), skills: ["general"], vanParts: ["battery"], available: true },
  ];
  return { stations, drivers, technicians, stationClosed: closed ? [STATION_ID] : [] };
}

const source: ScenarioSource = {
  name: "dev-source (development only, not held out)",
  kind: "development",
  scenario(seed: number): Scenario {
    const rng = random(seed * 2654435761);
    const category = (["one_known_cause", "two_faults", "unknown_cause", "wrong_answers", "stale_data"] as const)[(seed - 1) % 5];
    const slot = pick(rng, SLOTS);
    const other = pick(rng, SLOTS.filter((s) => s !== slot));
    const first: CauseId = category === "unknown_cause" ? "C0" : category === "wrong_answers" ? pick(rng, LOCAL) : pick(rng, KNOWN);
    const faults = [{ cause: first, slot }];
    if (category === "two_faults") faults.push({ cause: pick(rng, LOCAL.filter((c) => c !== first)), slot: other });
    const causes = faults.map((f) => f.cause);
    const reportAt = 10 * MINUTE;
    const plan: Plan = {
      category, faults,
      powerBackAfterMs: (20 + Math.floor(rng() * 40)) * MINUTE,
      wrongChecks: category === "wrong_answers" ? 1 + Math.floor(rng() * 2) : 0,
      staleShare: category === "stale_data" ? 0.25 : 0,
      spareFull: rng() < 0.2,
      worldSeed: Math.floor(rng() * 4294967296),
    };
    const closed = causes.some((c) => c === "C1" || c === "C2" || c === "C3");
    const hazardous = causes.includes("C9");
    return {
      category,
      label: `${faults.map((f) => `${f.cause}@${f.slot}`).join(" + ")}${plan.spareFull ? ", first spare full" : ""}`,
      causes,
      needsTechnician: causes.some((c) => !PARTNER_FIXABLE.includes(c)),
      stationId: STATION_ID,
      reportAt,
      reportText: hazardous && rng() < 0.5 ? "battery bahut garam hai" : pick(rng, REPORTS),
      reportedSlots: causes.some((c) => STATION_WIDE.includes(c)) ? [] : faults.map((f) => f.slot),
      city: city(rng, closed),
      createWorld: () => createWorld(plan, reportAt),
    };
  },
};

export default source;
