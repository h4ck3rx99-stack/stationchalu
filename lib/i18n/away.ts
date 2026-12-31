/** What happened to the cases while nobody looked, in both languages. Only the state then and now. */
import type { CaseState } from "../../core/types";
import type { AppState, CaseStateView } from "../engine";
import { isDanger } from "../client/ops";
import type { Words } from "./reasons";

const NOW: Readonly<Record<CaseState, Words>> = {
  REPORTED: { hi: "दिक्कत बताई गई है", en: "a problem is reported" },
  DIAGNOSING: { hi: "कारण खोजा जा रहा है", en: "finding the cause" },
  PARTNER_FIX: { hi: "साथी के लिए एक सुरक्षित उपाय है", en: "there is a safe fix for the partner to try" },
  WAITING_POWER: { hi: "बिजली लौटने का इंतज़ार है", en: "waiting for the power to return" },
  TECHNICIAN: { hi: "टेक्नीशियन की ज़रूरत है", en: "a technician is needed" },
  VERIFYING: { hi: "रीडिंग की जांच चल रही है", en: "the readings are being checked" },
  CLOSED: { hi: "रीडिंग से केस बंद हो गया", en: "closed by the live readings" },
  HAZARD: { hi: "खतरा है, सभी जांचें रुकी हैं", en: "danger, all checks are stopped" },
  REOPENED: { hi: "केस फिर से खुला है", en: "the case is open again" },
};
const ASKING: Words = { hi: "खतरा हो सकता है, साथी से पूछा जा रहा है", en: "possible danger, the partner is being asked" };

const where = ({ affectedSlots: slots }: CaseStateView): Words =>
  slots.length === 0 ? { hi: "पूरा स्टेशन", en: "Whole station" } : { hi: `स्लॉट ${slots.join(", ")}`, en: `Slot ${slots.join(", ")}` };

export function whatChanged(before: AppState, now: AppState): readonly Words[] {
  return now.cases
    .filter((view) => {
      const known = before.cases.find((each) => each.id === view.id);
      return known === undefined || known.state !== view.state || known.hazard.status !== view.hazard.status || known.round !== view.round;
    })
    .sort((a, b) => Number(isDanger(b)) - Number(isDanger(a)))
    .map((view) => {
      const isNew = !before.cases.some((each) => each.id === view.id);
      const place = where(view);
      const state = view.hazard.status === "asking" ? ASKING : NOW[view.state];
      return { hi: `${place.hi}: ${isNew ? "नया केस, " : ""}${state.hi}।`, en: `${place.en}: ${isNew ? "new case, " : ""}${state.en}.` };
    });
}
