/** An analog panel meter, like the ones on a shop's meter board. */
const SCALES = {
  A: { max: 12, marks: [0, 3, 6, 9, 12], bad: [0, 0.5] },
  V: { max: 300, marks: [0, 100, 200, 300], bad: [0, 207] },
} as const;

export type MeterUnit = keyof typeof SCALES;

const SWEEP = 100;
const angle = (value: number, max: number): number => (Math.min(Math.max(value, 0), max) / max) * SWEEP - SWEEP / 2;
function point(degrees: number, radius: number): string {
  const turn = ((degrees - 90) * Math.PI) / 180;
  return `${(100 + radius * Math.cos(turn)).toFixed(1)} ${(112 + radius * Math.sin(turn)).toFixed(1)}`;
}
const arc = (from: number, to: number, radius: number): string => `M${point(from, radius)}A${radius} ${radius} 0 0 1 ${point(to, radius)}`;

export function isMeterUnit(unit: string | null): unit is MeterUnit {
  return unit === "A" || unit === "V";
}

export function Meter({ value, unit, className = "" }: { value: number; unit: MeterUnit; className?: string }) {
  const { max, marks, bad } = SCALES[unit];
  return (
    <svg viewBox="8 6 184 116" className={className} aria-hidden="true">
      <rect x="10" y="8" width="180" height="112" rx="12" className="fill-white stroke-ink" strokeWidth="4" />
      <path d={arc(-SWEEP / 2, SWEEP / 2, 64)} className="fill-none stroke-ink" strokeWidth="2.5" />
      <path d={arc(angle(bad[0], max) - 2, Math.max(angle(bad[1], max), -SWEEP / 2 + 6), 57)} className="fill-none stroke-brick" strokeWidth="11" />
      {marks.map((mark) => (
        <g key={mark}>
          <path d={`M${point(angle(mark, max), 64)}L${point(angle(mark, max), 72)}`} className="stroke-ink" strokeWidth="2.5" />
          <text x={point(angle(mark, max), 84).split(" ")[0]} y={Number(point(angle(mark, max), 84).split(" ")[1]) + 4}
            textAnchor="middle" className="figures fill-ink text-[13px] font-semibold">{mark}</text>
        </g>
      ))}
      <g transform={`rotate(${angle(value, max)} 100 112)`}>
        <path className="needle-falls fill-none stroke-brick" style={{ transformOrigin: "100px 112px" }} d="M100 112V50" strokeWidth="4" strokeLinecap="round" />
      </g>
      <circle cx="100" cy="112" r="7" className="fill-ink" />
      <text x="100" y="92" textAnchor="middle" className="fill-ink text-[17px] font-bold">{unit}</text>
    </svg>
  );
}
