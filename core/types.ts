/**
 * Shared contracts for StationChalu.
 *
 * Types and constants only: no logic. `core/` is pure, so time, seeds and
 * configuration are passed in by callers.
 *
 * Stale or missing readings are always `null`, never 0 and never a healthy
 * default. All data in this project is simulated unless a real
 * TelemetrySource is supplied.
 */

/* -------------------------------------------------------------------------- */
/* Time, clock and shared thresholds                                          */
/* -------------------------------------------------------------------------- */

/** Simulated time in milliseconds on the session's simulated timeline. */
export type SimTime = number;

/** Server wall-clock time in milliseconds since the Unix epoch. */
export type ServerTime = number;

/** Simulated milliseconds per real (server) millisecond. Must be > 0. */
export type ClockSpeed = number;

/** Deterministic seed for a simulated session, recorded on session_started. */
export type SimSeed = string;

export const DEFAULT_CLOCK_SPEED: ClockSpeed = 1;

/** Our assumption: at most 60 simulated seconds per real second keeps demos responsive. */
export const MAX_CLOCK_SPEED = 60;

/**
 * Anchor that turns server time into simulated time:
 * simTime = anchorSimTime + (serverTime - anchorServerTime) * speed.
 *
 * The server owns time; a client never supplies it. A SimClock is rebuilt
 * from `session_started` and `clock_speed_changed` events alone.
 */
export interface SimClock {
  readonly anchorServerTime: ServerTime;
  readonly anchorSimTime: SimTime;
  readonly speed: ClockSpeed;
}

/**
 * One shared table of thresholds for every module. Numbers are our own
 * careful assumptions unless a comment cites SPEC.md, and need safety review
 * before any real-world use.
 */
export const THRESHOLDS = {
  /** Our assumption: 230 V nominal mains supply, allowed +/-10%. */
  supplyVoltageMinV: 207,
  /** Our assumption: 230 V nominal mains supply, allowed +/-10%. */
  supplyVoltageMaxV: 253,
  /** Our assumption: current above 0.5 A at the slot counts as charging, not noise. */
  minChargingCurrentA: 0.5,
  /** Our assumption: a reading older than 30 simulated seconds is stale/unknown. */
  staleAfterMs: 30_000,
  /** Our assumption: battery temperature at/above 60 C triggers the hazard path. */
  batteryHazardTempC: 60,
  /** Our assumption: charger temperature at/above 65 C indicates C5 overheating. */
  chargerOverheatTempC: 65,
  /** Our assumption: charger temperature at/above 85 C is a hazard, clearly above C5. */
  chargerCriticalTempC: 85,
  /** Our assumption: normal battery operating ceiling for the verification gate. */
  batteryNormalMaxTempC: 45,
  /** Our assumption: normal charger operating ceiling for the verification gate. */
  chargerNormalMaxTempC: 55,
  /** Our assumption: gate readings may not be more than 15 simulated seconds apart. */
  gateMaxGapMs: 15_000,
  /** Our assumption: at least 13 fresh readings are required across the 3-minute window. */
  minGateReadings: 13,
  /** Our assumption: partner gets 30 simulated seconds to answer the hazard question. */
  hazardQuestionTimeoutMs: 30_000,
  /** Our assumption (24 simulated hours per SPEC.md section 5): reopen window for same slot. */
  reopenWindowMs: 24 * 60 * 60 * 1000,
  /** Our assumption: a driver reservation expires after 10 simulated minutes. */
  reservationTimeoutMs: 10 * 60 * 1000,
  /** SPEC.md section 5: verification gate must hold continuously for 3 simulated minutes. */
  gateHoldMs: 180_000,
} as const;

/** 3 simulated minutes as required by SPEC.md section 5. */
export const GATE_HOLD_SIM_MS = THRESHOLDS.gateHoldMs;

/* -------------------------------------------------------------------------- */
/* Cases, causes and states                                                   */
/* -------------------------------------------------------------------------- */

export type CauseId =
  | "C0"
  | "C1"
  | "C2"
  | "C3"
  | "C4"
  | "C5"
  | "C6"
  | "C7"
  | "C8"
  | "C9"
  | "C10";

/**
 * C0 is "something else" and is always kept above a zero prior so the system
 * can say "not sure". See SPEC.md section 4 for the meaning of C1-C10.
 */
export const CAUSE_IDS = [
  "C0",
  "C1",
  "C2",
  "C3",
  "C4",
  "C5",
  "C6",
  "C7",
  "C8",
  "C9",
  "C10",
] as const satisfies readonly CauseId[];

export const CHECK_IDS = [
  "look_slot_light",
  "check_neighbour_power",
  "read_display_code",
  "move_battery_to_good_slot",
  "put_good_battery_in_bad_slot",
  "reseat_connector",
  "clear_vents",
  "check_router_light",
] as const;

/** The 8 approved partner checks from SPEC.md section 4. */
export type CheckId = (typeof CHECK_IDS)[number];

export const CASE_STATES = [
  "REPORTED",
  "DIAGNOSING",
  "PARTNER_FIX",
  "WAITING_POWER",
  "TECHNICIAN",
  "VERIFYING",
  "CLOSED",
  "HAZARD",
  "REOPENED",
] as const;

export type CaseState = (typeof CASE_STATES)[number];

/** States a case may transition TO via case_state_changed; CLOSED needs gate evidence. */
export type NonClosedCaseState = Exclude<CaseState, "CLOSED">;

/* -------------------------------------------------------------------------- */
/* Stations and readings                                                      */
/* -------------------------------------------------------------------------- */

export const SLOT_COUNT = 8 as const;
export const SLOT_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type SlotNumber = (typeof SLOT_NUMBERS)[number];

/** State of charge is stored in percent with 0.1% resolution. */
export const SOC_RESOLUTION_PERCENT = 0.1;
export const SOC_FULL_PERCENT = 100;

export const SLOT_READING_FIELDS = [
  "voltage",
  "current",
  "soc",
  "batteryTemp",
  "chargerTemp",
  "status",
  "errorCode",
  "lastSeen",
] as const;
export type SlotReadingField = (typeof SLOT_READING_FIELDS)[number];

export const STATION_READING_FIELDS = [
  "supplyVoltage",
  "supplyPresent",
  "networkUp",
  "lastSeen",
] as const;
export type StationReadingField = (typeof STATION_READING_FIELDS)[number];

export const SLOT_STATUSES = ["idle", "charging", "full", "fault", "offline"] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

/**
 * The battery currently in a slot. `inTest` marks a battery placed for the
 * verification gate; a full battery can never pass the gate, so SOC is kept
 * on the battery as well as on the slot reading.
 */
export interface SlotBattery {
  readonly id: string;
  /** Percent 0..100 with 0.1% resolution, or null when unknown/stale. */
  readonly soc: number | null;
  readonly inTest: boolean;
}

/** A read error code. "none" means freshly read with no active error code. */
export const NO_ERROR_CODE = "none" as const;

/**
 * A known read error state from a fresh reading. `null` on SlotReading means
 * unknown/stale only; never use null for a healthy slot. Use NO_ERROR_CODE
 * ("none") for "read, no active error".
 */
export type ErrorCode = typeof NO_ERROR_CODE | (string & {});

/**
 * One slot's readings. Every measured value is null when stale or missing;
 * never substitute 0, false or "healthy" for unknown data. `errorCode` is
 * null only when unknown; a fresh read with no error uses "none".
 */
export interface SlotReading {
  readonly slot: SlotNumber;
  /** Volts, or null when unknown/stale. */
  readonly voltage: number | null;
  /** Amps, or null when unknown/stale. */
  readonly current: number | null;
  /** Percent 0..100 with 0.1% resolution, or null when unknown/stale. */
  readonly soc: number | null;
  /** Degrees Celsius, or null when unknown/stale. */
  readonly batteryTemp: number | null;
  /** Degrees Celsius, or null when unknown/stale. */
  readonly chargerTemp: number | null;
  readonly status: SlotStatus | null;
  /** null = unknown/stale only; NO_ERROR_CODE ("none") = read, no active error. */
  readonly errorCode: ErrorCode | null;
  /** Simulated time this slot was last observed, or null when never seen. */
  readonly lastSeen: SimTime | null;
  readonly battery: SlotBattery | null;
}

type StationSlots = Readonly<Record<SlotNumber, SlotReading>>;

/**
 * Station readings at one simulated instant. Supply, network, lastSeen and
 * slot values are null when unknown/stale; `false` only means a fresh reading
 * said false.
 */
export interface StationReading {
  readonly stationId: string;
  readonly readAt: SimTime;
  /** Simulated time the station-level reading was last observed, or null if unknown/stale. */
  readonly lastSeen: SimTime | null;
  /** Volts, or null when unknown/stale. */
  readonly supplyVoltage: number | null;
  readonly supplyPresent: boolean | null;
  readonly networkUp: boolean | null;
  /** Readings for all 8 slots, keyed by slot number 1..8. */
  readonly slots: StationSlots;
}

/**
 * The single interface core logic uses to read a station. The simulator is
 * one implementation; real or organiser-supplied data can replace it without
 * changing diagnosis, safety or the verification gate.
 */
export interface TelemetrySource {
  getStationReading(stationId: string, atSimTime: SimTime): Promise<StationReading>;
  /**
   * Readings for the whole gate window (inclusive range, sorted by readAt).
   * Never invent readings for gaps; stale/missing values stay null.
   */
  getReadingHistory(
    stationId: string,
    fromSimTime: SimTime,
    toSimTime: SimTime,
  ): Promise<readonly StationReading[]>;
}

/* -------------------------------------------------------------------------- */
/* Hazard                                                                     */
/* -------------------------------------------------------------------------- */

export const HAZARD_STATUSES = ["none", "asking", "active", "signed_off"] as const;

/**
 * `active` can only leave through technician sign-off (`signed_off`). Later
 * readings, stale readings or a partner "No" cannot clear an active hazard.
 */
export type HazardStatus = (typeof HAZARD_STATUSES)[number];

export const HAZARD_TRIGGERS = [
  "fire",
  "electric_shock",
  "smoke",
  "burning_smell",
  "sparks",
  "swelling",
  "leaking",
  "water",
  "battery_temperature",
  "charger_temperature",
] as const;
export type HazardTrigger = (typeof HAZARD_TRIGGERS)[number];

export const HAZARD_SOURCES = ["report", "reading", "partner_answer", "timeout"] as const;
export type HazardSource = (typeof HAZARD_SOURCES)[number];

/* -------------------------------------------------------------------------- */
/* Observations, checks and diagnosis                                         */
/* -------------------------------------------------------------------------- */

/** Always present as an answer option on every check. */
export const NOT_SURE_ANSWER = "not_sure" as const;

/**
 * Answer id from a check's own stored options (e.g. light colours or display
 * codes). The literal "not_sure" is always valid; free text such as a display
 * code goes in Observation.detail / check_answered.detail.
 */
export type CheckAnswerId = typeof NOT_SURE_ANSWER | (string & {});

export interface CheckAnswerOption {
  readonly id: CheckAnswerId;
  readonly labelHi: string;
  readonly labelEn: string;
}

/**
 * A fact used as evidence: either a sensor reading (possibly null/unknown) or
 * a partner's answer to an approved check. "not_sure" is a valid answer.
 */
export type Observation =
  | {
      readonly kind: "reading";
      readonly stationId: string;
      readonly slot: SlotNumber | null;
      readonly field: SlotReadingField | StationReadingField;
      readonly value: number | boolean | string | null;
      readonly observedAtSimTime: SimTime;
    }
  | {
      readonly kind: "answer";
      readonly caseId: string;
      readonly checkId: CheckId;
      readonly slot: SlotNumber | null;
      readonly answer: CheckAnswerId;
      /** Free text such as a display code read by the partner. */
      readonly detail: string | null;
      readonly observedAtSimTime: SimTime;
    };

export interface EvidenceItem {
  readonly observation: Observation;
  readonly effect: "raises" | "lowers" | "neutral";
  readonly summary: string;
  /** Likelihood ratio P(observation | cause) / P(observation | not cause), if known. */
  readonly likelihoodRatio: number | null;
}

export interface RankedCause {
  readonly causeId: CauseId;
  /** Posterior probability in 0..1. */
  readonly probability: number;
  readonly evidence: readonly EvidenceItem[];
  /** What is still unknown that would separate this cause from the others. */
  readonly unknowns: readonly string[];
}

export type NotAllowedConditionType =
  | "hazard_active"
  | "battery_unfit_to_handle"
  | "slot_unavailable"
  | "no_known_good_battery"
  | "no_other_slot"
  | "power_absent"
  | "reading_unknown";

export interface NotAllowedCondition {
  readonly type: NotAllowedConditionType;
  readonly reasonHi: string;
  readonly reasonEn: string;
}

/**
 * Stored definition of an approved partner check. Text and hazard wording
 * come from stored templates, never from the LLM. `answers` holds this
 * check's own options (each with id + Hindi/English label) and always
 * includes an option with id "not_sure".
 */
export interface CheckDefinition {
  readonly id: CheckId;
  readonly textHi: string;
  readonly textEn: string;
  /** Key/path for the simple illustrative picture. */
  readonly picture: string;
  readonly answers: readonly CheckAnswerOption[];
  readonly seconds: number;
  readonly notAllowedWhen: readonly NotAllowedCondition[];
}

export const TOP_CAUSE_THRESHOLD = 0.8;
export const MAX_CHECKS_PER_ROUND = 4;
export const MAX_CHECKS_PER_CASE = 6;

/* -------------------------------------------------------------------------- */
/* Verification gate                                                          */
/* -------------------------------------------------------------------------- */

export const GATE_CONDITION_IDS = [
  "readings_fresh",
  "supply_voltage_in_range",
  "charging_current_above_threshold",
  "soc_rising",
  "temperatures_normal",
  "no_active_error_code",
] as const;
export type GateConditionId = (typeof GATE_CONDITION_IDS)[number];

export type GateConditionStatus = "pass" | "fail" | "unknown";
export type GateMeasurement = number | boolean | string | null;

export interface GateConditionResult {
  readonly id: GateConditionId;
  readonly status: GateConditionStatus;
  /** The measured value behind the status; null when unknown/not measurable. */
  readonly measured: GateMeasurement;
  readonly unit: string | null;
  readonly detail: string | null;
}

export interface GateResult {
  readonly passed: boolean;
  /** All six named conditions, each pass | fail | unknown with its measurement. */
  readonly conditions: Readonly<Record<GateConditionId, GateConditionResult>>;
  readonly evaluatedAtSimTime: SimTime;
  readonly windowStartSimTime: SimTime | null;
  readonly windowEndSimTime: SimTime | null;
  readonly slots: readonly SlotNumber[];
}

export interface PassingGateConditionResult extends Omit<GateConditionResult, "status"> {
  readonly status: "pass";
}

export interface PassingGateResult extends Omit<GateResult, "passed" | "conditions"> {
  readonly passed: true;
  readonly conditions: Readonly<Record<GateConditionId, PassingGateConditionResult>>;
}

/** Evidence carried by the only event that may close a case. */
export interface GateEvidence {
  /** Must be a passing gate result: passed true and all six conditions pass. */
  readonly gate: PassingGateResult;
  readonly verifiedSlots: readonly SlotNumber[];
  readonly windowStartSimTime: SimTime;
  readonly windowEndSimTime: SimTime;
  readonly continuousHoldSimMs: number;
  readonly requiredHoldSimMs: number;
  /** Simulated timestamps of the fresh readings that filled the window. */
  readonly readingTimes: readonly SimTime[];
}

/* -------------------------------------------------------------------------- */
/* Drivers, stations, reservations and rerouting                              */
/* -------------------------------------------------------------------------- */

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

/** A driver may never be sent beyond remaining range minus this reserve. */
export const DRIVER_RANGE_RESERVE_FRACTION = 0.2;

export interface Driver {
  readonly id: string;
  readonly displayName: string;
  readonly location: GeoPoint;
  readonly remainingRangeKm: number;
  readonly requestedAtSimTime: SimTime;
}

export const STATION_STATUSES = ["operational", "degraded", "blocked", "offline"] as const;
export type StationStatus = (typeof STATION_STATUSES)[number];

export interface Station {
  readonly id: string;
  readonly name: string;
  readonly location: GeoPoint;
  readonly slotCount: typeof SLOT_COUNT;
  readonly status: StationStatus;
  /** Batteries currently charged and available to promise. */
  readonly chargedStock: number;
  /** Drivers currently waiting at this station. */
  readonly queueLength: number;
}

export const RESERVATION_STATUSES = ["held", "expired", "released", "fulfilled"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** A promise of charged stock to a driver; expires after a timeout. */
export interface Reservation {
  readonly id: string;
  readonly driverId: string;
  readonly stationId: string;
  readonly createdAtSimTime: SimTime;
  readonly expiresAtSimTime: SimTime;
  readonly status: ReservationStatus;
  readonly units: number;
  readonly caseId: string | null;
}

export const UNSERVED_REASONS = [
  "no_station_in_range",
  "no_charged_stock",
  "queue_full",
  "station_blocked",
  "range_reserve",
] as const;
export type UnservedReason = (typeof UNSERVED_REASONS)[number];

export interface AssignedRerouteResult {
  readonly status: "assigned";
  readonly driverId: string;
  readonly stationId: string;
  readonly reservationId: string;
  readonly distanceKm: number;
  readonly estimatedWaitMinutes: number;
}

export interface UnservedRerouteResult {
  readonly status: "unserved";
  readonly driverId: string;
  readonly reason: UnservedReason;
  readonly detail: string;
  readonly escalatedToOperations: true;
}

/** Per-driver outcome: assigned to a station, or unserved with a clear reason. */
export type RerouteResult = AssignedRerouteResult | UnservedRerouteResult;

/* -------------------------------------------------------------------------- */
/* Technicians and job cards                                                  */
/* -------------------------------------------------------------------------- */

export const TECHNICIAN_SKILLS = ["charger", "electrical", "battery", "network", "general"] as const;
export type TechnicianSkill = (typeof TECHNICIAN_SKILLS)[number];

export const PART_IDS = [
  "charger_module",
  "connector",
  "battery",
  "router",
  "supply_unit",
  "none",
] as const;
export type PartId = (typeof PART_IDS)[number];

export interface Technician {
  readonly id: string;
  readonly name: string;
  readonly location: GeoPoint;
  readonly skills: readonly TechnicianSkill[];
  /** Parts currently in the technician's van. */
  readonly vanParts: readonly PartId[];
  readonly available: boolean;
}

export const JOB_CARD_STATUSES = ["assigned", "en_route", "on_site", "done", "cancelled"] as const;
export type JobCardStatus = (typeof JOB_CARD_STATUSES)[number];

export interface CheckRecord {
  readonly checkId: CheckId;
  readonly slot: SlotNumber | null;
  readonly answer: CheckAnswerId | null;
  readonly detail: string | null;
  readonly answeredAtSimTime: SimTime | null;
}

export interface JobCard {
  readonly id: string;
  readonly caseId: string;
  readonly stationId: string;
  readonly technicianId: string;
  readonly status: JobCardStatus;
  readonly createdAtSimTime: SimTime;
  readonly affectedSlots: readonly SlotNumber[];
  readonly rankedCauses: readonly RankedCause[];
  readonly checksDone: readonly CheckRecord[];
  readonly readings: StationReading | null;
  readonly suggestedPart: PartId | null;
  readonly hazardActive: boolean;
}

/* -------------------------------------------------------------------------- */
/* Event log                                                                  */
/* -------------------------------------------------------------------------- */

export const EVENT_ACTORS = [
  "system",
  "gate",
  "partner",
  "technician",
  "driver",
  "operations",
  "simulator",
] as const;
export type EventActor = (typeof EVENT_ACTORS)[number];

interface StationEventBase {
  /** Monotonic per-session sequence number assigned by the event log. */
  readonly seq: number;
  readonly simTime: SimTime;
  readonly actor: EventActor;
  /** Each visitor/session is isolated; events belong to one session. */
  readonly sessionId: string;
}

export interface SessionStartedEvent extends StationEventBase {
  readonly type: "session_started";
  readonly seed: SimSeed;
  readonly serverTime: ServerTime;
  readonly speed: ClockSpeed;
}

export interface ClockSpeedChangedEvent extends StationEventBase {
  readonly type: "clock_speed_changed";
  readonly speed: ClockSpeed;
  readonly serverTime: ServerTime;
}

export interface FaultInjectedEvent extends StationEventBase {
  readonly type: "fault_injected";
  readonly stationId: string;
  readonly faultId: string;
  /** causeId alone selects the fault; severity is optional. */
  readonly causeId: CauseId;
  readonly slot: SlotNumber | null;
  readonly severity?: number;
}

export interface FaultRepairedEvent extends StationEventBase {
  readonly type: "fault_repaired";
  readonly stationId: string;
  readonly faultId: string;
  readonly causeId: CauseId;
  readonly slot: SlotNumber | null;
}

export interface BatteryPlacedEvent extends StationEventBase {
  readonly type: "battery_placed";
  readonly stationId: string;
  readonly slot: SlotNumber;
  readonly battery: SlotBattery;
}

export interface BatteryRemovedEvent extends StationEventBase {
  readonly type: "battery_removed";
  readonly stationId: string;
  readonly slot: SlotNumber;
  readonly batteryId: string;
}

export interface BatteryTakenOutOfServiceEvent extends StationEventBase {
  readonly type: "battery_taken_out_of_service";
  readonly stationId: string;
  readonly batteryId: string;
  readonly slot: SlotNumber | null;
  readonly reason: string | null;
}

export interface ConnectorReseatedEvent extends StationEventBase {
  readonly type: "connector_reseated";
  readonly stationId: string;
  readonly slot: SlotNumber;
}

export interface VentsClearedEvent extends StationEventBase {
  readonly type: "vents_cleared";
  readonly stationId: string;
  readonly slot: SlotNumber;
}

export interface CaseReportedEvent extends StationEventBase {
  readonly type: "case_reported";
  readonly caseId: string;
  readonly stationId: string;
  readonly affectedSlots: readonly SlotNumber[];
  readonly reportText: string | null;
  readonly source: "partner" | "driver" | "operations" | "sensor";
}

export interface CheckRequestedEvent extends StationEventBase {
  readonly type: "check_requested";
  readonly caseId: string;
  readonly checkId: CheckId;
  /** 1-based diagnosis round. */
  readonly round: number;
}

export interface CheckAnsweredEvent extends StationEventBase {
  readonly type: "check_answered";
  readonly caseId: string;
  readonly checkId: CheckId;
  readonly slot: SlotNumber | null;
  readonly answer: CheckAnswerId;
  readonly detail: string | null;
}

/** A partner can tap "fixed", but this event never closes a case by itself. */
export interface PartnerSaysFixedEvent extends StationEventBase {
  readonly type: "partner_says_fixed";
  readonly caseId: string;
  readonly slot: SlotNumber | null;
  readonly note: string | null;
}

export interface TechnicianRequestedEvent extends StationEventBase {
  readonly type: "technician_requested";
  readonly caseId: string;
  readonly requestedBy: "partner";
}

export interface HazardQuestionAskedEvent extends StationEventBase {
  readonly type: "hazard_question_asked";
  readonly caseId: string;
  /** Simulated time after which a missing reply counts as a hazard. */
  readonly deadlineSimTime: SimTime;
}

export interface HazardStatusChangedEvent extends StationEventBase {
  readonly type: "hazard_status_changed";
  readonly caseId: string;
  readonly status: HazardStatus;
  readonly trigger: HazardTrigger | null;
  readonly source: HazardSource | null;
  readonly slot: SlotNumber | null;
}

export interface TechnicianAssignedEvent extends StationEventBase {
  readonly type: "technician_assigned";
  readonly caseId: string;
  readonly technicianId: string;
  readonly jobCardId: string;
}

export interface TechnicianSignOffEvent extends StationEventBase {
  readonly type: "technician_sign_off";
  readonly caseId: string;
  readonly technicianId: string;
  readonly note: string | null;
}

export interface GateResultEvent extends StationEventBase {
  readonly type: "gate_result";
  readonly caseId: string;
  readonly result: GateResult;
}

export interface CaseStateChangedEvent extends StationEventBase {
  readonly type: "case_state_changed";
  readonly caseId: string;
  readonly from: CaseState;
  /** CLOSED is excluded: only CaseClosedEvent with gate evidence may close. */
  readonly to: NonClosedCaseState;
  readonly reason: string | null;
}

/** The only event type that closes a case; it must carry passing gate evidence. */
export interface CaseClosedEvent extends StationEventBase {
  readonly type: "case_closed";
  readonly actor: "gate";
  readonly caseId: string;
  readonly evidence: GateEvidence;
}

export interface DriverRequestedEvent extends StationEventBase {
  readonly type: "driver_requested";
  readonly driver: Driver;
}

export interface DriverUnservedEvent extends StationEventBase {
  readonly type: "driver_unserved";
  readonly driverId: string;
  readonly reason: UnservedReason;
  readonly detail: string;
  readonly raisedToOperations: true;
}

export interface StationStockChangedEvent extends StationEventBase {
  readonly type: "station_stock_changed";
  readonly stationId: string;
  readonly chargedStock: number;
  readonly queueLength: number;
}

export interface ReservationCreatedEvent extends StationEventBase {
  readonly type: "reservation_created";
  readonly reservation: Reservation;
}

export interface ReservationExpiredEvent extends StationEventBase {
  readonly type: "reservation_expired";
  readonly reservationId: string;
  readonly driverId: string;
  readonly stationId: string;
}

export const RESERVATION_RELEASE_REASONS = [
  "station_verified",
  "case_closed",
  "reassigned",
  "cancelled",
] as const;
export type ReservationReleaseReason = (typeof RESERVATION_RELEASE_REASONS)[number];

export interface ReservationReleasedEvent extends StationEventBase {
  readonly type: "reservation_released";
  readonly reservationId: string;
  readonly driverId: string;
  readonly stationId: string;
  readonly reason: ReservationReleaseReason;
}

/** Every state change is an appended event; case and world state rebuild from these. */
export type StationEvent =
  | SessionStartedEvent
  | ClockSpeedChangedEvent
  | FaultInjectedEvent
  | FaultRepairedEvent
  | BatteryPlacedEvent
  | BatteryRemovedEvent
  | BatteryTakenOutOfServiceEvent
  | ConnectorReseatedEvent
  | VentsClearedEvent
  | CaseReportedEvent
  | CheckRequestedEvent
  | CheckAnsweredEvent
  | PartnerSaysFixedEvent
  | TechnicianRequestedEvent
  | HazardQuestionAskedEvent
  | HazardStatusChangedEvent
  | TechnicianAssignedEvent
  | TechnicianSignOffEvent
  | GateResultEvent
  | CaseStateChangedEvent
  | CaseClosedEvent
  | DriverRequestedEvent
  | DriverUnservedEvent
  | StationStockChangedEvent
  | ReservationCreatedEvent
  | ReservationExpiredEvent
  | ReservationReleasedEvent;

export type StationEventType = StationEvent["type"];

