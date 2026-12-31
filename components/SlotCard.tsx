import { THRESHOLDS, type SlotReading } from "../core/types";
import type { PhysicalView } from "../core/sim";
import { BoltIcon, EmptyIcon, FullIcon, LampOffIcon, WarningIcon } from "./icons";

const LIGHTS = {
  charging: { word: "Charging", Icon: BoltIcon, look: "text-leaf" },
  full: { word: "Full", Icon: FullIcon, look: "text-leaf" },
  fault: { word: "Fault", Icon: WarningIcon, look: "text-brick" },
  idle: { word: "Empty", Icon: EmptyIcon, look: "text-unknown" },
  off: { word: "Light off", Icon: LampOffIcon, look: "text-brick" },
} as const;

const one = (value: number): string => (Math.round(value * 10) / 10).toFixed(1);

/** A battery drawn at its charge. Hatched when the charge is not known. */
function Battery({ soc, present }: { soc: number | null; present: boolean }) {
  return (
    <span aria-hidden="true" className="flex w-6 shrink-0 flex-col items-center">
      <span className="h-1 w-2.5 rounded-t-sm bg-ink" />
      <span className={`relative h-11 w-6 overflow-hidden rounded-sm border-2 ${present ? "border-ink" : "border-dashed border-unknown"} ${present && soc === null ? "no-reading" : ""}`}>
        {soc !== null && present && <span className="absolute inset-x-0 bottom-0 bg-leaf" style={{ height: `${Math.min(100, Math.max(4, soc))}%` }} />}
      </span>
    </span>
  );
}

export function SlotCard({ reading, there }: { reading: SlotReading; there: PhysicalView["slots"][1] }) {
  const { slot, current, soc, voltage, batteryTemp, chargerTemp, errorCode } = reading;
  const silent = [current, soc, voltage, batteryTemp, chargerTemp, reading.status].every((value) => value === null);
  const failed = errorCode !== null && errorCode !== "none";
  // The light can be green while nothing flows. Then it is only a green light.
  const idle = there.light === "charging" && current !== null && current <= THRESHOLDS.minChargingCurrentA;
  const { Icon, look } = LIGHTS[there.light];
  const word = idle ? "Green light" : LIGHTS[there.light].word;
  const wrong = there.light === "fault" || there.light === "off";
  return (
    <li aria-label={`Slot ${slot}`} data-testid={`slot-${slot}`}
      className={`flex h-[9.5rem] min-w-0 flex-col gap-0.5 overflow-hidden rounded-lg border-2 px-2 pb-1.5 pt-1 ${wrong ? "border-brick bg-brick-tint" : "border-steel-deep bg-white"} ${silent ? "no-reading" : ""}`}>
      <p className={`flex items-center justify-between gap-1 text-[13px] font-bold ${look}`}>
        <span className="text-xl leading-none text-ink">{slot}</span>
        <span className="flex min-w-0 items-center gap-0.5 whitespace-nowrap"><Icon />{word}</span>
      </p>
      <div className="flex min-h-12 items-center gap-1.5">
        <Battery soc={soc} present={there.batteryId !== null} />
        {current === null ? (
          <p className="text-[15px] font-bold leading-tight text-unknown">No reading</p>
        ) : (
          <div>
            <p className="figures whitespace-nowrap text-[26px] font-bold leading-none">
              {one(current)}<span className="text-base font-semibold"> A</span>
            </p>
            {/* In the free space here: a line of its own would push everything below up and down. */}
            {failed && <p className="figures flex items-center gap-0.5 whitespace-nowrap text-[15px] font-bold leading-none text-brick"><WarningIcon /><span className="sr-only">Error </span>{errorCode}</p>}
          </div>
        )}
      </div>
      {!silent && (
        <dl className="figures grid grid-cols-[auto_1fr] gap-x-1.5 text-[13px] leading-[1.25] text-ink-soft [&_dd]:text-right [&_dd]:font-semibold [&_dd]:text-ink">
          <dt>Charge</dt><dd>{soc === null ? "No reading" : `${Math.round(soc)}%`}</dd>
          <dt>Voltage</dt><dd>{voltage === null ? "No reading" : `${one(voltage)} V`}</dd>
          <dt>Battery</dt><dd>{batteryTemp === null ? "No reading" : `${Math.round(batteryTemp)} °C`}</dd>
          <dt>Charger</dt><dd>{chargerTemp === null ? "No reading" : `${Math.round(chargerTemp)} °C`}</dd>
        </dl>
      )}
    </li>
  );
}
