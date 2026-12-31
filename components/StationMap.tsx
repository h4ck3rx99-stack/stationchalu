import type { AppState } from "../lib/engine";
import { mapFrame, mapKm } from "../lib/client/ops";
import { STATION_LINES, isCrossed, stationLine } from "../lib/i18n/stations";

const WIDTH = 520;
const HEIGHT = 560;
const HOME = "sim-station-1";

/**
 * Stations, drivers and where the drivers are sent, drawn from the coordinates
 * in the state. The list beside it says the same in words.
 */
export function StationMap({ state }: { state: AppState }) {
  const { stations, drivers } = state;
  const frame = mapFrame([...stations.map((each) => each.location), ...drivers.map((each) => each.driver.location)], WIDTH, HEIGHT, 56);
  const placeOf = (id: string) => stations.find((each) => each.id === id);
  const target = (each: AppState["drivers"][number]) =>
    each.plan?.status === "assigned" && each.status === "rerouted" ? placeOf(each.plan.stationId) : each.status === "on_the_way" ? placeOf(HOME) : undefined;
  return (
    <figure className="flex flex-col lg:min-h-0">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-labelledby="map-title" className="aspect-[52/56] w-full rounded-lg bg-white lg:aspect-auto lg:min-h-0 lg:flex-1" data-testid="map">
        <title id="map-title">Simulated map of the stations and drivers. The lists on this page say the same in words.</title>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" className="fill-ink" /></marker>
        </defs>
        {drivers.map((each) => {
          const place = target(each);
          if (place === undefined) return null;
          const [from, to] = [frame.at(each.driver.location), frame.at(place.location)];
          const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
          // Ends at the edge of the station's square, not under it.
          const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
          const moved = each.status === "rerouted";
          return (
            <line key={each.driver.id} data-testid={`line-${each.driver.id}`} data-to={place.id} x1={from.x + ux * 12} y1={from.y + uy * 12} x2={to.x - ux * 22} y2={to.y - uy * 22}
              className={moved ? "stroke-ink" : "stroke-steel-deep"} strokeWidth={moved ? 4 : 3} strokeDasharray={moved ? undefined : "3 7"} strokeLinecap="round" markerEnd={moved ? "url(#arrow)" : undefined} />
          );
        })}
        {stations.map((station) => {
          const { x, y, far } = frame.at(station.location);
          const line = stationLine(state, station.id);
          const down = isCrossed(line);
          // Beside the square, or below it where the right edge is near.
          const below = x > WIDTH - 120;
          const [tx, ty, anchor] = below ? [x, y + 35, "middle" as const] : [x + 24, y - 1, "start" as const];
          return (
            <g key={station.id} data-testid={`map-${station.id}`}>
              <rect x={x - 17} y={y - 17} width="34" height="34" rx="7" strokeWidth="4" strokeDasharray={far ? "6 5" : undefined} className={down ? "fill-brick stroke-brick" : "fill-white stroke-ink"} />
              {down
                ? <path d={`M${x - 7} ${y - 7}l14 14m0-14-14 14`} className="stroke-white" strokeWidth="5" strokeLinecap="round" />
                : <text x={x} y={y + 7} textAnchor="middle" className="figures fill-ink text-[20px] font-bold">{station.chargedStock}</text>}
              <text x={tx} y={ty} textAnchor={anchor} className="fill-ink text-[15px] font-bold">{station.id === HOME ? "Station 1" : station.name}</text>
              <text x={tx} y={ty + 16} textAnchor={anchor} className={`text-[13px] font-semibold ${down ? "fill-brick" : "fill-ink-soft"}`}>
                {line !== null ? STATION_LINES[line].en : far ? `${mapKm(state.station.location, station.location).toFixed(0)} km away` : `${station.chargedStock} charged`}</text>
            </g>
          );
        })}
        {drivers.map(({ driver, status }) => {
          const { x, y } = frame.at(driver.location);
          const lost = status === "unserved";
          return (
            <g key={driver.id} data-testid={`map-${driver.id}`} data-status={status}>
              <circle cx={x} cy={y} r="11" strokeWidth="3" className={lost ? "fill-brick stroke-brick" : "fill-ink stroke-ink"} />
              <text x={x} y={y + 5.5} textAnchor="middle" className="fill-white text-[15px] font-bold">{driver.displayName.slice(-1)}</text>
              {lost && <text x={x} y={y + 27} textAnchor="middle" className="fill-brick text-[13px] font-bold">not served</text>}
            </g>
          );
        })}
        <g className="stroke-ink" strokeWidth="3" fill="none"><path d={`M20 ${HEIGHT - 26}v8h${2 * frame.perKm}v-8`} /></g>
        <text x={28 + 2 * frame.perKm} y={HEIGHT - 16} className="fill-ink text-[14px] font-semibold">2 km</text>
        <text x={WIDTH - 18} y={HEIGHT - 16} textAnchor="end" className="fill-ink text-[14px] font-semibold">North is up</text>
      </svg>
      <figcaption className="mt-1 text-sm leading-tight text-ink-soft"><strong>Simulated map.</strong> Places are made up. Lines are straight, not roads. The number is the charged batteries. A red cross is a danger, or a fault in the newest reading. A dashed station is further away than drawn.</figcaption>
    </figure>
  );
}
