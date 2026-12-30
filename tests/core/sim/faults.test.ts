import { describe, expect, it } from "vitest";
import type { CauseId, SlotNumber } from "../../../core/types";
import { CAUSE_IDS, NO_ERROR_CODE, SLOT_NUMBERS, THRESHOLDS } from "../../../core/types";
import { initialStation, physicalView, readHistory, readStation } from "../../../core/sim";
import {
  inject,
  log,
  MINUTE,
  place,
  remove,
  repair,
  SECOND,
  series,
  started,
  STATION,
} from "./helpers";

const SLOT: SlotNumber = 3;
const T = MINUTE;
const healthy = log(started());
const min = THRESHOLDS.minChargingCurrentA;

/** One fault injected at T on slot 3 (station-wide causes ignore the slot). */
function withFault(causeId: CauseId) {
  return log(started(), inject(causeId, SLOT, T));
}
function after(causeId: CauseId, ms = 5 * MINUTE) {
  return readStation(withFault(causeId), STATION, T + ms);
}
function historyAfter(causeId: CauseId) {
  return readHistory(withFault(causeId), STATION, T + 5 * MINUTE, T + 8 * MINUTE);
}

describe("each cause", () => {
  it.each(CAUSE_IDS)("%s differs from healthy, and only after injection", (causeId) => {
    const events = withFault(causeId);
    expect(readStation(events, STATION, T - 1)).toEqual(readStation(healthy, STATION, T - 1));
    expect(after(causeId)).not.toEqual(readStation(healthy, STATION, T + 5 * MINUTE));
  });

  it.each(["C0", "C4", "C5", "C6", "C7", "C8", "C9"] as const)(
    "%s leaves the other slots healthy",
    (causeId) => {
      const { slots: actual } = after(causeId);
      const { slots: expected } = readStation(healthy, STATION, T + 5 * MINUTE);
      for (const slot of SLOT_NUMBERS.filter((each) => each !== SLOT)) {
        expect(actual[slot]).toEqual(expected[slot]);
      }
    },
  );

  it.each(["C0", "C1", "C2", "C3", "C4", "C5", "C7", "C8", "C9"] as const)(
    "%s stops charge from rising and shows a code",
    (causeId) => {
      const history = historyAfter(causeId);
      expect(new Set(series(history, SLOT, "soc")).size).toBe(1);
      for (const reading of history) {
        expect(reading.slots[SLOT].current).toBeLessThan(min);
        expect(reading.slots[SLOT].status).toBe("fault");
        expect(reading.slots[SLOT].errorCode).not.toBe(NO_ERROR_CODE);
      }
    },
  );

  it("C1 and C2 lose supply; only the neighbours tell them apart", () => {
    const [area, station] = [after("C1"), after("C2")];
    expect(area).toEqual(station);
    expect(area).toMatchObject({ supplyPresent: false, supplyVoltage: 0 });
    for (const slot of SLOT_NUMBERS) expect(area.slots[slot].current).toBe(0);
    const view = (causeId: CauseId) => physicalView(withFault(causeId), STATION, 2 * T);
    expect(view("C1").neighboursHavePower).toBe(false);
    expect(view("C2").neighboursHavePower).toBe(true);
    expect(view("C2").slots[1]).toMatchObject({ light: "off", displayCode: null });
  });

  it("C3 keeps supply present but out of range, and affects every slot", () => {
    const history = historyAfter("C3");
    for (const reading of history) {
      expect(reading.supplyPresent).toBe(true);
      expect(reading.supplyVoltage).toBeGreaterThan(100);
      expect(reading.supplyVoltage).toBeLessThan(THRESHOLDS.supplyVoltageMinV);
      for (const slot of SLOT_NUMBERS) expect(reading.slots[slot].status).toBe("fault");
    }
    const volts = history.map((reading) => reading.supplyVoltage!);
    expect(Math.max(...volts) - Math.min(...volts)).toBeGreaterThan(5);
  });

  it("C4 and C0 stay with the slot whatever battery is in it", () => {
    for (const causeId of ["C4", "C0"] as const) {
      const old = initialStation().slots[SLOT];
      const events = log(
        started(),
        inject(causeId, SLOT, T),
        remove(SLOT, old.id, 2 * T),
        remove(1, "sim-battery-01", 2 * T),
        place(1, old.id, null, 2 * T),
        place(SLOT, "sim-battery-spare", 47.5, 2 * T),
      );
      const reading = readStation(events, STATION, 3 * T);
      expect(reading.slots[SLOT].status).toBe("fault");
      expect(reading.slots[1].status).toBe("charging");
      expect(reading.slots[1].battery?.id).toBe(old.id);
    }
  });

  it("C4 is dead, while C0 matches no other cause", () => {
    expect(after("C4").slots[SLOT]).toMatchObject({ voltage: 0, current: 0 });
    const odd = after("C0").slots[SLOT];
    expect(odd.voltage).toBeGreaterThan(40);
    expect(odd.current).toBeGreaterThan(0);
    const otherCodes = CAUSE_IDS.filter((causeId) => causeId !== "C0").map(
      (causeId) => after(causeId).slots[SLOT].errorCode,
    );
    expect(otherCodes).not.toContain(odd.errorCode);
  });

  it("C5 charges first, heats gradually, then trips below the critical limit", () => {
    const history = readHistory(withFault("C5"), STATION, T, T + 5 * MINUTE);
    const temps = series(history, SLOT, "chargerTemp");
    expect(history[0].slots[SLOT].status).toBe("charging");
    expect(temps[0]).toBeLessThan(THRESHOLDS.chargerNormalMaxTempC);
    temps.slice(1).forEach((temp, index) => expect(temp - temps[index]).toBeLessThan(8));
    expect(temps.at(-1)).toBeGreaterThan(THRESHOLDS.chargerOverheatTempC);
    expect(Math.max(...temps)).toBeLessThan(THRESHOLDS.chargerCriticalTempC);
    for (const reading of history) {
      if (reading.slots[SLOT].chargerTemp! > THRESHOLDS.chargerOverheatTempC + 2) {
        expect(reading.slots[SLOT].status).toBe("fault");
      }
    }
    expect(physicalView(withFault("C5"), STATION, 2 * T).slots[SLOT].ventsBlocked).toBe(true);
  });

  it("C5 cools gradually after the vents are cleared, then charges again", () => {
    const cleared = 10 * MINUTE;
    const events = log(started(), inject("C5", SLOT, T), {
      type: "vents_cleared",
      stationId: STATION,
      slot: SLOT,
      simTime: cleared,
    });
    const at = (ms: number) => readStation(events, STATION, cleared + ms).slots[SLOT];
    expect(at(0).chargerTemp).toBeGreaterThan(THRESHOLDS.chargerOverheatTempC);
    expect(at(30 * SECOND)).toMatchObject({ status: "fault" });
    expect(at(30 * SECOND).chargerTemp).toBeLessThan(at(0).chargerTemp!);
    expect(at(4 * MINUTE)).toMatchObject({ status: "charging", errorCode: NO_ERROR_CODE });
    expect(at(4 * MINUTE).chargerTemp).toBeLessThan(THRESHOLDS.chargerNormalMaxTempC);
    expect(at(7 * MINUTE).soc! - at(4 * MINUTE).soc!).toBeCloseTo(1.5, 1);
    expect(physicalView(events, STATION, cleared).slots[SLOT].ventsBlocked).toBe(false);
  });

  it("C6 drops in and out, charges at half rate, and is cured by reseating", () => {
    const history = historyAfter("C6");
    const currents = series(history, SLOT, "current");
    expect(currents.some((amps) => amps === 0)).toBe(true);
    expect(currents.some((amps) => amps > 5)).toBe(true);
    const socs = series(history, SLOT, "soc");
    expect(socs.at(-1)! - socs[0]).toBeCloseTo(0.75, 0);
    expect(socs.at(-1)! - socs[0]).toBeLessThan(1);

    const reseated = log(started(), inject("C6", SLOT, T), {
      type: "connector_reseated",
      stationId: STATION,
      slot: SLOT,
      simTime: 9 * T,
    });
    for (const reading of readHistory(reseated, STATION, 9 * T, 12 * T)) {
      expect(reading.slots[SLOT].status).toBe("charging");
      expect(reading.slots[SLOT].current).toBeGreaterThan(5);
    }
  });

  it.each(["C7", "C8", "C9"] as const)("%s moves with the battery", (causeId) => {
    const bad = initialStation().slots[SLOT];
    const events = log(
      started(),
      inject(causeId, SLOT, T),
      remove(1, "sim-battery-01", 8 * T),
      remove(SLOT, bad.id, 8 * T),
      place(1, bad.id, bad.soc, 8 * T),
      place(SLOT, "sim-battery-spare", 47.5, 8 * T),
    );
    const { slots } = readStation(events, STATION, 9 * T);
    expect(slots[1]).toMatchObject({ status: "fault", battery: { id: bad.id } });
    expect(slots[1].errorCode).toBe(after(causeId).slots[SLOT].errorCode);
    expect(slots[SLOT]).toMatchObject({ status: "charging", errorCode: NO_ERROR_CODE });
  });

  it("C7 looks normal but takes no current; C8 has very low voltage and a tiny current", () => {
    const blocked = after("C7").slots[SLOT];
    expect(blocked.voltage).toBeGreaterThan(40);
    expect(blocked.current).toBe(0);
    const flat = after("C8").slots[SLOT];
    expect(flat.voltage).toBeLessThan(25);
    expect(flat.current).toBeGreaterThan(0);
    expect(flat.soc).toBeLessThanOrEqual(4);
  });

  it("C9 climbs gradually through the hazard limit", () => {
    const history = readHistory(withFault("C9"), STATION, T, T + 5 * MINUTE);
    const temps = series(history, SLOT, "batteryTemp");
    expect(temps[0]).toBeLessThan(THRESHOLDS.batteryNormalMaxTempC);
    temps.slice(1).forEach((temp, index) => expect(temp - temps[index]).toBeLessThan(8));
    for (const temp of temps.slice(-30)) {
      expect(temp).toBeGreaterThanOrEqual(THRESHOLDS.batteryHazardTempC);
    }
  });

  it("C10 makes everything unknown, never zero, while the slot keeps charging", () => {
    const reading = after("C10");
    expect(reading).toMatchObject({ supplyVoltage: null, supplyPresent: null, networkUp: null });
    expect(reading.lastSeen).toBe(T);
    for (const slot of SLOT_NUMBERS) {
      const { battery, ...rest } = reading.slots[slot];
      expect(rest).toEqual({
        slot,
        voltage: null,
        current: null,
        soc: null,
        batteryTemp: null,
        chargerTemp: null,
        status: null,
        errorCode: null,
        lastSeen: T,
      });
      expect(battery?.soc).toBeNull();
    }
    const view = physicalView(withFault("C10"), STATION, T + MINUTE);
    expect(view.routerLightOn).toBe(false);
    expect(view.slots[SLOT]).toMatchObject({ light: "charging", displayCode: NO_ERROR_CODE });

    const back = log(started(), inject("C10", null, T), repair("C10", null, 10 * T));
    expect(readStation(back, STATION, 10 * T)).toEqual(readStation(healthy, STATION, 10 * T));
  });

  it("C10 does not reveal a battery swapped while offline", () => {
    const events = log(started(), inject("C10", null, T), place(SLOT, "secret", 20, 2 * T));
    const reading = readStation(events, STATION, 3 * T);
    expect(reading.slots[SLOT].battery?.id).toBe(initialStation().slots[SLOT].id);
    expect(physicalView(events, STATION, 3 * T).slots[SLOT].batteryId).toBe("secret");
  });
});

describe("repair", () => {
  it.each(CAUSE_IDS)("%s: charging returns after fault_repaired", (causeId) => {
    const events = log(started(), inject(causeId, SLOT, T), repair(causeId, SLOT, 6 * T));
    // Overheated parts need a few minutes to cool.
    const history = readHistory(events, STATION, 11 * T, 14 * T);
    const socs = series(history, SLOT, "soc");
    expect(socs.at(-1)! - socs[0]).toBeCloseTo(1.5, 1);
    for (const { slots, supplyVoltage } of history) {
      expect(supplyVoltage).toBeGreaterThan(THRESHOLDS.supplyVoltageMinV);
      expect(slots[SLOT]).toMatchObject({ status: "charging", errorCode: NO_ERROR_CODE });
      expect(slots[SLOT].current).toBeGreaterThan(5);
      expect(slots[SLOT].batteryTemp).toBeLessThan(THRESHOLDS.batteryNormalMaxTempC);
    }
  });
});

describe("two faults at once", () => {
  it("shows both on different slots", () => {
    const events = log(started(), inject("C4", 2, T), inject("C9", 5, T));
    const { slots } = readStation(events, STATION, 6 * T);
    expect(slots[2]).toMatchObject({ voltage: 0, status: "fault" });
    expect(slots[5].batteryTemp).toBeGreaterThan(THRESHOLDS.batteryHazardTempC);
    expect(slots[1].status).toBe("charging");
  });

  it("combines both on one slot, and repairing one leaves the other", () => {
    const events = log(
      started(),
      inject("C4", SLOT, T),
      inject("C9", SLOT, T),
      repair("C9", SLOT, 6 * T),
    );
    const both = readStation(events, STATION, 6 * T - 1).slots[SLOT];
    expect(both.voltage).toBe(0);
    expect(both.batteryTemp).toBeGreaterThan(THRESHOLDS.batteryHazardTempC);
    const one = readStation(events, STATION, 15 * T).slots[SLOT];
    expect(one).toMatchObject({ voltage: 0, current: 0, status: "fault" });
    expect(one.batteryTemp).toBeLessThan(THRESHOLDS.batteryNormalMaxTempC);
  });

  it("keeps a slot fault when an area power cut ends", () => {
    const events = log(
      started(),
      inject("C1", null, T),
      inject("C4", SLOT, T),
      repair("C1", null, 3 * T),
    );
    const { slots, supplyPresent } = readStation(events, STATION, 4 * T);
    expect(supplyPresent).toBe(true);
    expect(slots[SLOT].status).toBe("fault");
    expect(slots[1].status).toBe("charging");
  });
});

describe("batteries", () => {
  it("shows an empty slot as idle with no battery values", () => {
    const events = log(started(), {
      type: "battery_taken_out_of_service",
      stationId: STATION,
      simTime: T,
      batteryId: initialStation().slots[SLOT].id,
      slot: null,
      reason: null,
    });
    expect(readStation(events, STATION, 2 * T).slots[SLOT]).toMatchObject({
      status: "idle",
      current: 0,
      soc: null,
      batteryTemp: null,
      battery: null,
    });
  });

  it("keeps an unknown charge unknown instead of zero", () => {
    const events = log(started(), place(SLOT, "stranger", null, T));
    expect(readStation(events, STATION, 2 * T).slots[SLOT].soc).toBeNull();
  });

  it("refuses a battery fault on an empty slot", () => {
    const events = log(
      started(),
      remove(SLOT, initialStation().slots[SLOT].id, T),
      inject("C7", SLOT, 2 * T),
    );
    expect(() => readStation(events, STATION, 2 * T)).toThrow(/holds a battery/);
  });
});
