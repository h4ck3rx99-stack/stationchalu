import { expect, it } from "vitest";
import { readHistory, readStation } from "../../core/sim";
import { CachedTelemetry } from "../../lib/engine/telemetry";
import { MINUTE, SECOND, STATION, Session } from "../core/case/helpers";

/** A session with everything that the simulator reacts to, and much that it does not. */
function busySession(): Session {
  const s = new Session();
  s.inject("C5", 3, "f1");
  s.wait(70 * SECOND).toTechnician("C5", [3]);
  s.wait(20 * SECOND).add({ type: "vents_cleared", stationId: STATION, slot: 3 });
  s.wait(7 * SECOND).place(5, "sim-battery-03", null);
  s.wait(9 * SECOND).inject("C6", 6, "f2");
  s.wait(31 * SECOND).add({ type: "connector_reseated", stationId: STATION, slot: 6 });
  s.wait(3 * SECOND).retire(5, "sim-battery-03");
  s.inject("C10", null, "f3");
  s.wait(MINUTE).repair("C10", null, "f3");
  s.remove(1, "sim-battery-01");
  s.report([4]);
  return s.wait(2 * MINUTE);
}

it("gives the same readings as the simulator with the whole log, also as the log grows and shrinks", async () => {
  const s = busySession();
  const telemetry = new CachedTelemetry([]);
  for (const length of [1, 4, 9, 14, 11, s.events.length, 12, s.events.length]) {
    const events = s.events.slice(0, length);
    telemetry.update(events);
    expect(await telemetry.getReadingHistory(STATION, 0, s.now), `${length} events`).toEqual(readHistory(events, STATION, 0, s.now));
    expect(await telemetry.getStationReading(STATION, s.now - 1_234)).toEqual(readStation(events, STATION, s.now - 1_234));
  }
});
