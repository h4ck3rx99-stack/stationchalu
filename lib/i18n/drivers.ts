/**
 * What is true about a driver, in both languages. Only what the state shows:
 * nothing here may claim that somebody is looking, planning or calling.
 */
import type { UnservedReason } from "../../core/types";
import type { DriverState } from "../engine";
import { clockText } from "../client/view";
import type { Words } from "./reasons";

const WHY_UNSERVED: Readonly<Record<UnservedReason, Words>> = {
  no_station_in_range: { hi: "पहुंच में कोई खुला स्टेशन नहीं मिला।", en: "No open station was within range." },
  no_charged_stock: { hi: "पहुंच के किसी खुले स्टेशन में चार्ज बैटरी खाली नहीं मिली।", en: "No open station within range had a charged battery to spare." },
  queue_full: { hi: "पहुंच के स्टेशनों पर कतार बहुत लंबी थी।", en: "The queues at the stations within range were full." },
  station_blocked: { hi: "सुरक्षित पहुंच में कोई खुला स्टेशन नहीं था। जो पहुंच में था, वह बंद था।", en: "No open station was in safe range. What was in range was closed." },
  range_reserve: { hi: "अगला खुला स्टेशन सिर्फ़ सुरक्षित रिज़र्व खर्च करके मिलता।", en: "The next open station could only be reached on the safety reserve." },
};
const MUST_CALL: Words = { hi: "ऑपरेशंस को इस ड्राइवर को कॉल करना होगा।", en: "Operations must call this driver." };

/**
 * How many reservations ran out before the engine gave up, or null if that is
 * not why. It has no reason of its own for this and uses `station_blocked`, so
 * only its detail tells.
 */
function ranOutTimes(detail: string): number | null {
  const found = /\breservation ran out (\d+) times\b/.exec(detail)?.[1];
  return found === undefined ? null : Number(found);
}

export interface DriverWords {
  readonly title: Words;
  readonly why: Words;
}

export function driverWords({ driver, status, plan, reservation }: DriverState, stationName: (id: string) => string): DriverWords {
  if (plan?.status === "unserved") {
    const times = ranOutTimes(plan.detail);
    if (times !== null) {
      return {
        title: { hi: `${times} बार रखी गई बैटरी का समय खत्म हो गया`, en: `${times} reservations ran out` },
        why: MUST_CALL,
      };
    }
    const why = WHY_UNSERVED[plan.reason];
    return {
      title: { hi: "कोई स्टेशन नहीं मिला", en: "no station was found" },
      why: { hi: `${why.hi} ${MUST_CALL.hi}`, en: `${why.en} ${MUST_CALL.en}` },
    };
  }
  if (plan?.status === "assigned") {
    if (status === "expired") {
      const at = reservation === null ? null : clockText(reservation.expiresAtSimTime);
      return {
        title: at === null ? { hi: "रखी गई बैटरी का समय खत्म हो गया", en: "reservation ran out" }
          : { hi: `रखी गई बैटरी का समय ${at} पर खत्म हो गया`, en: `reservation ran out at ${at}` },
        why: { hi: "अभी कोई नई जगह तय नहीं है।", en: "No new place yet." },
      };
    }
    const name = stationName(plan.stationId);
    const km = plan.distanceKm.toFixed(1);
    const minutes = Math.round(plan.estimatedWaitMinutes);
    const until = reservation === null ? null : clockText(reservation.expiresAtSimTime);
    return {
      title: { hi: `${name.replace(/^Station/, "स्टेशन")} भेजा गया`, en: `sent to ${name}` },
      why: {
        hi: `सड़क से ${km} किमी, ${minutes === 0 ? "इंतज़ार नहीं" : `लगभग ${minutes} मिनट इंतज़ार`}।${until === null ? "" : ` एक बैटरी ${until} तक रखी है।`}`,
        en: `${km} km by road, ${minutes === 0 ? "no wait" : `about ${minutes} min wait`}.${until === null ? "" : ` One battery is kept until ${until}.`}`,
      },
    };
  }
  return {
    title: { hi: "स्टेशन 1 आ रहे हैं", en: "coming to Station 1" },
    why: { hi: `${driver.remainingRangeKm} किमी की रेंज बाकी है।`, en: `${driver.remainingRangeKm} km of range left.` },
  };
}
