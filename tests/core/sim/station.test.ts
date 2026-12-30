import { describe, expect, it } from "vitest";
import { NO_ERROR_CODE, SLOT_NUMBERS, SOC_FULL_PERCENT, THRESHOLDS } from "../../../core/types";
import {
  createSimulatedTelemetry,
  initialStation,
  readHistory,
  readStation,
} from "../../../core/sim";
import { seededUnit } from "../../../core/sim/hash";
import { HOUR, inject, log, MINUTE, place, SECOND, series, started, STATION } from "./helpers";

const healthy = log(started());

describe("determinism", () => {
  const events = log(started(), inject("C5", 2, MINUTE), inject("C6", 4, 2 * MINUTE));
  const times = [0, 7_300, MINUTE, 3 * MINUTE + 1, 20 * MINUTE];

  it("gives the same readings for the same seed in any call order", () => {
    const forwards = times.map((time) => readStation(events, STATION, time));
    const backwards = [...times].reverse().map((time) => readStation(events, STATION, time));
    expect(backwards.reverse()).toEqual(forwards);
    expect(readStation([...events].reverse(), STATION, 3 * MINUTE + 1)).toEqual(forwards[3]);
  });

  it("gives different readings for a different seed", () => {
    expect(readStation(log(started("seed-b")), STATION, MINUTE)).not.toEqual(
      readStation(healthy, STATION, MINUTE),
    );
  });

  it("spreads noise between neighbouring ticks", () => {
    const steps = Array.from({ length: 200 }, (_, tick) =>
      Math.abs(seededUnit("s", STATION, 1, "f", tick + 1) - seededUnit("s", STATION, 1, "f", tick)),
    );
    // Independent uniform values differ by 1/3 on average.
    const mean = steps.reduce((sum, step) => sum + step, 0) / steps.length;
    expect(mean).toBeGreaterThan(0.25);
    expect(mean).toBeLessThan(0.42);
  });

  it("ignores events later than the reading", () => {
    const future = log(
      started(),
      inject("C1", null, 5 * MINUTE),
      inject("C9", 3, 5 * MINUTE),
      place(1, "new", 10, 5 * MINUTE),
    );
    const before = 5 * MINUTE - 1;
    expect(readStation(future, STATION, before)).toEqual(readStation(healthy, STATION, before));
    expect(readStation(future, STATION, 5 * MINUTE)).not.toEqual(
      readStation(healthy, STATION, 5 * MINUTE),
    );
  });

  it("ignores events of another station", () => {
    const other = log(started(), { ...inject("C1", null, 0), stationId: "elsewhere" } as never);
    expect(readStation(other, STATION, MINUTE)).toEqual(readStation(healthy, STATION, MINUTE));
  });
});

describe("history and telemetry source", () => {
  it("returns the inclusive 5 s grid, each equal to a single reading", () => {
    const history = readHistory(healthy, STATION, 1, 20 * SECOND);
    expect(history.map((reading) => reading.readAt)).toEqual([5_000, 10_000, 15_000, 20_000]);
    expect(history[1]).toEqual(readStation(healthy, STATION, 10_000));
  });

  it("invents nothing before the session starts", () => {
    const late = log(started("s", 12_000));
    expect(readHistory(late, STATION, 0, 20_000).map((reading) => reading.readAt)).toEqual([
      15_000, 20_000,
    ]);
    expect(readHistory(late, STATION, 0, 11_000)).toEqual([]);
    expect(() => readStation(late, STATION, 11_999)).toThrow(RangeError);
    // Charge starts from the session start, not from time zero.
    expect(readStation(late, STATION, 12_000).slots[1].soc).toBe(initialStation().slots[1].soc);
  });

  it("wraps the same functions as a TelemetrySource", async () => {
    const source = createSimulatedTelemetry(healthy);
    expect(await source.getStationReading(STATION, MINUTE)).toEqual(
      readStation(healthy, STATION, MINUTE),
    );
    expect(await source.getReadingHistory(STATION, 0, MINUTE)).toEqual(
      readHistory(healthy, STATION, 0, MINUTE),
    );
  });
});

describe("healthy station", () => {
  it("starts with 8 batteries of varied charge, a full one and a usable spare", () => {
    const { slots, spareBattery } = initialStation();
    const charges = SLOT_NUMBERS.map((slot) => slots[slot].soc);
    expect(new Set(charges).size).toBe(8);
    expect(charges).toContain(SOC_FULL_PERCENT);
    expect(spareBattery.soc).toBeLessThan(SOC_FULL_PERCENT);
    expect(SLOT_NUMBERS.map((slot) => slots[slot].id)).not.toContain(spareBattery.id);
    expect(initialStation()).toEqual(initialStation());
  });

  it("raises charge by about 1.5% over 3 minutes, in 0.1% steps", () => {
    const socs = series(readHistory(healthy, STATION, 0, 3 * MINUTE), 3, "soc");
    expect(socs.at(-1)! - socs[0]).toBeCloseTo(1.5, 5);
    socs.forEach((soc, index) => {
      expect(Math.abs(soc * 10 - Math.round(soc * 10))).toBeLessThan(1e-6);
      if (index > 0) expect(soc).toBeGreaterThanOrEqual(socs[index - 1]);
    });
  });

  it("does not charge a full battery", () => {
    for (const reading of readHistory(healthy, STATION, 0, 3 * MINUTE)) {
      expect(reading.slots[8]).toMatchObject({ status: "full", soc: 100, errorCode: NO_ERROR_CODE });
      expect(reading.slots[8].current).toBeLessThan(THRESHOLDS.minChargingCurrentA / 2);
    }
  });

  it("keeps 20 seeds inside every normal limit for 24 hours", () => {
    let charging = 0;
    for (let seed = 0; seed < 20; seed += 1) {
      const events = log(started(`seed-${seed}`));
      // An odd step so samples do not line up with the drift periods.
      for (let time = 0; time <= 24 * HOUR; time += 7 * MINUTE + 5 * SECOND) {
        const reading = readStation(events, STATION, time);
        const problems: string[] = [];
        const { supplyVoltage } = reading;
        if (
          supplyVoltage === null ||
          supplyVoltage < THRESHOLDS.supplyVoltageMinV ||
          supplyVoltage > THRESHOLDS.supplyVoltageMaxV
        ) {
          problems.push(`supply ${supplyVoltage}`);
        }
        for (const slot of SLOT_NUMBERS) {
          const { batteryTemp, chargerTemp, current, status, errorCode } = reading.slots[slot];
          if (batteryTemp === null || batteryTemp > THRESHOLDS.batteryNormalMaxTempC)
            problems.push(`battery ${batteryTemp}`);
          if (chargerTemp === null || chargerTemp > THRESHOLDS.chargerNormalMaxTempC)
            problems.push(`charger ${chargerTemp}`);
          if (errorCode !== NO_ERROR_CODE) problems.push(`code ${errorCode}`);
          if (status === "charging") {
            charging += 1;
            if (current === null || current < 10 * THRESHOLDS.minChargingCurrentA)
              problems.push(`current ${current}`);
          } else if (status !== "full") problems.push(`status ${status}`);
        }
        expect(problems, `seed ${seed} at ${time}`).toEqual([]);
      }
    }
    expect(charging).toBeGreaterThan(500);
  });
});
