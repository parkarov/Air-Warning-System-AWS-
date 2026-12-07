import { formatReading, type HistoryPoint, type Sensor } from "../data/rankings";

type SensorChartProps = {
  sensor: Sensor;
  /** The zone's recent readings, oldest first. The line plots `values[sensor.name]`. */
  history?: HistoryPoint[];
};

// Fixed locale + time zone so the server and browser render the same text.
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
});

/** Tooltip time: date + seconds, so an old reading can't pass for today's. */
const tooltipTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** At most this many time labels under the x-axis. */
const MAX_X_LABELS = 6;

/** Indices of up to `max` points, spread evenly from the first to the last (so no two end up side by side). */
function labelIndices(count: number, max: number): number[] {
  if (count <= max) return Array.from({ length: count }, (_, i) => i);
  return Array.from({ length: max }, (_, k) => Math.round((k * (count - 1)) / (max - 1)));
}

/** The end labels sit inside the axis; the rest are centred on their point. */
function labelAlign(i: number, count: number): string {
  if (count > 1 && i === 0) return "";
  if (count > 1 && i === count - 1) return "-translate-x-full";
  return "-translate-x-1/2";
}

/** Tooltips at the ends open inward so they don't spill past the chart; the rest are centred. */
function tooltipAlign(i: number, count: number): string {
  if (count > 1 && i === 0) return "left-0";
  if (count > 1 && i === count - 1) return "right-0";
  return "left-1/2 -translate-x-1/2";
}

/** Line chart of one sensor over the zone's recent live readings. */
export default function SensorChart({ sensor, history = [] }: SensorChartProps) {
  const points = history.flatMap((p) => {
    const value = p.values[sensor.name];
    return typeof value === "number" ? [{ ts: p.ts, value }] : [];
  });

  // Y range from the data, padded so the line doesn't touch the edges.
  const values = points.map((p) => p.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  const pad = max > min ? (max - min) * 0.15 : Math.max(Math.abs(max) * 0.1, 1);
  min -= pad;
  max += pad;

  const t0 = points[0]?.ts ?? 0;
  const span = (points[points.length - 1]?.ts ?? 0) - t0;
  // Positions in % of the plot area (y measured from the top).
  const x = (ts: number) => (span > 0 ? ((ts - t0) / span) * 100 : 50);
  const y = (v: number) => ((max - v) / (max - min)) * 100;

  const linePoints = points.map((p) => `${x(p.ts)},${y(p.value)}`).join(" ");
  const xLabels = labelIndices(points.length, MAX_X_LABELS).map((i) => points[i]);
  const yLabels = [max, (max + min) / 2, min];

  const minutes = Math.round(span / 60_000);
  const subtitle =
    points.length === 0
      ? "No history yet"
      : `Live · last ${points.length} reading${points.length === 1 ? "" : "s"}` +
        (minutes > 0 ? ` · ${minutes} min` : "");

  return (
    <div className="rounded-sm border border-[#C9D6DD] bg-white/70 p-3 shadow-[0_1px_3px_rgba(0,0,0,0.15)]">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-[#1D6E75]">Sensor data · {sensor.name}</p>
          <p className="text-xs">{subtitle}</p>
        </div>
        <p className="text-right font-bold text-[#1D6E75]">
          Current <span className="ml-1">{formatReading(sensor)}</span>
        </p>
      </div>

      <div className="mt-3">
        {sensor.unit && <p className="text-[10px]">{sensor.unit}</p>}

        <div className="mt-1 flex">
          {/* Y-axis labels */}
          <div className="relative w-10 shrink-0 text-[10px]">
            {points.length > 0 &&
              yLabels.map((v, i) => (
                <span
                  key={i}
                  className="absolute right-1.5 -translate-y-1/2 tabular-nums"
                  style={{ top: `${y(v)}%` }}
                >
                  {numberFormat.format(v)}
                </span>
              ))}
          </div>

          <div className="min-w-0 flex-1">
            {/* Plot area */}
            <div className="relative h-32 border-b border-l border-[#B9C6CD]">
              <div className="absolute inset-x-0 top-0 border-t border-dashed border-[#D5DEE3]" />
              <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-[#D5DEE3]" />

              {points.length === 0 ? (
                <p className="absolute inset-0 flex items-center justify-center text-sm text-[#8A9AA3]">
                  No live readings for this zone
                </p>
              ) : (
                <>
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full overflow-visible"
                    aria-hidden
                  >
                    <polygon
                      points={`0,100 ${linePoints} 100,100`}
                      className={span > 0 ? "fill-[#1D6E75]/10" : "hidden"}
                    />
                    <polyline
                      points={linePoints}
                      fill="none"
                      stroke="#1D6E75"
                      strokeWidth={2}
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  {/* Dots are HTML so they stay round when the SVG stretches. Hover/focus shows the tooltip. */}
                  {points.map((p, i) => {
                    const reading = formatReading({ ...sensor, value: p.value });
                    const time = tooltipTimeFormat.format(p.ts);
                    const below = y(p.value) < 35; // near the top: open downward so it stays in the chart
                    return (
                      <span
                        key={`${p.ts}-${i}`}
                        tabIndex={0}
                        aria-label={`${reading} at ${time}`}
                        className="group absolute z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none hover:z-20 focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-[#1D6E75]/40"
                        style={{ left: `${x(p.ts)}%`, top: `${y(p.value)}%` }}
                      >
                        <span className="h-2 w-2 rounded-full border-2 border-[#1D6E75] bg-white transition-transform group-hover:scale-150 group-hover:bg-[#1D6E75] group-focus-visible:scale-150 group-focus-visible:bg-[#1D6E75]" />
                        <span
                          role="tooltip"
                          className={`pointer-events-none absolute hidden whitespace-nowrap rounded-sm bg-[#1F3540] px-2 py-1 text-[11px] leading-tight text-white shadow-md group-hover:block group-focus-visible:block ${
                            below ? "top-full mt-1" : "bottom-full mb-1"
                          } ${tooltipAlign(i, points.length)}`}
                        >
                          <span className="block font-bold tabular-nums">{reading}</span>
                          <span className="block text-white/75">{time}</span>
                        </span>
                      </span>
                    );
                  })}
                </>
              )}
            </div>

            {/* X-axis labels (Bangkok time) */}
            <div className="relative mt-1 h-3 text-[10px]">
              {xLabels.map((p, i) => (
                <span
                  key={`${p.ts}-${i}`}
                  className={`absolute whitespace-nowrap ${labelAlign(i, xLabels.length)}`}
                  style={{ left: `${x(p.ts)}%` }}
                >
                  {timeFormat.format(p.ts)}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
