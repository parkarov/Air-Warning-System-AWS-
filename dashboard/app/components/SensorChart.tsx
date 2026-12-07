"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatReading, type Sample, type Sensor } from "../data/rankings";

type SensorChartProps = {
  /** Sensors that can be charted; only those with at least two history points are offered. */
  sensors: Sensor[];
  /** Sensor shown first (by name); falls back to the first chartable one. */
  initial?: string;
};

const LINE = "#1D6E75";
const HEIGHT = 180;
const PAD = { top: 10, right: 12, bottom: 22, left: 44 };

// Fixed locale + time zone so the server and browser render the same text.
const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });
const hhmmss = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const dayTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** "4 min", "2.5 h", "24 h" */
function formatSpan(ms: number): string {
  const min = ms / 60_000;
  if (min < 90) return `${Math.max(1, Math.round(min))} min`;
  return `${Math.round((min / 60) * 10) / 10} h`;
}

/** 4–6 round tick values covering [min, max]. */
function niceTicks(min: number, max: number, target = 4): number[] {
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.999; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
    if (ticks[ticks.length - 1] >= max) break;
  }
  return ticks;
}

const formatValue = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });

/** Tracks an element's width so the SVG draws at real pixels (no stretched strokes). */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export default function SensorChart({ sensors, initial }: SensorChartProps) {
  const chartable = sensors.filter((s) => (s.history?.points.length ?? 0) >= 2);
  const [selectedName, setSelectedName] = useState(initial);
  const [hover, setHover] = useState<number | null>(null);
  const [wrapRef, width] = useWidth<HTMLDivElement>(560);
  const gradientId = useId();

  const sensor = chartable.find((s) => s.name === selectedName) ?? chartable[0];
  if (!sensor?.history) {
    return (
      <div className="rounded-sm border border-[#C9D6DD] bg-white/70 p-4 text-sm text-[#6B6B6B]">
        No sensor history to chart yet.
      </div>
    );
  }

  const { points, simulated } = sensor.history;
  const first = points[0].ts;
  const lastTs = points[points.length - 1].ts;
  const span = Math.max(lastTs - first, 1);

  // Scales. The y range is at least 20% of the typical value (min 1 unit), so a 1% wiggle in a short
  // live window draws as a near-flat line instead of being stretched to fill the chart.
  const values = points.map((p) => p.value);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const minSpan = Math.max(Math.abs((lo + hi) / 2) * 0.2, 1);
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
    if (lo < 0 && Math.min(...values) >= 0) [lo, hi] = [0, hi - lo];
  }
  const yTicks = niceTicks(lo, hi);
  const yMin = yTicks[0];
  const yMax = yTicks[yTicks.length - 1];
  const plotW = Math.max(width - PAD.left - PAD.right, 10);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (ts: number) => PAD.left + ((ts - first) / span) * plotW;
  const y = (v: number) => PAD.top + (1 - (v - yMin) / (yMax - yMin || 1)) * plotH;

  const linePath = points.map((p, i) => `${i ? "L" : "M"}${x(p.ts).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const areaPath = `${linePath}L${x(lastTs).toFixed(1)},${PAD.top + plotH}L${x(first).toFixed(1)},${PAD.top + plotH}Z`;

  // X ticks: evenly spaced times; seconds only when the window is short.
  const timeFmt = span < 15 * 60_000 ? hhmmss : hhmm;
  const xTickCount = width < 420 ? 3 : 5;
  const xTicks = Array.from({ length: xTickCount }, (_, i) => first + (span * i) / (xTickCount - 1));

  const nearest = (clientX: number, rect: DOMRect) => {
    const ts = first + ((clientX - rect.left - PAD.left) / plotW) * span;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(points[i].ts - ts) < Math.abs(points[best].ts - ts)) best = i;
    }
    return best;
  };

  const hovered: Sample | null = hover !== null ? (points[hover] ?? null) : null;
  const unitSuffix = (v: number) => formatReading({ ...sensor, value: Math.round(v * 10) / 10 });

  return (
    <div className="rounded-sm border border-[#C9D6DD] bg-white/70 p-4 shadow-[0_1px_3px_rgba(0,0,0,0.15)]">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-[#1D6E75]">Sensor data · {sensor.name}</p>
          <p className="text-xs">
            {simulated ? "Sample data" : "Live"} · last {formatSpan(span)} · {points.length} readings
          </p>
        </div>
        <p className="text-right font-bold text-[#1D6E75]">
          Current <span className="ml-1">{formatReading(sensor)}</span>
        </p>
      </div>

      {/* Sensor picker */}
      {chartable.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Sensor to chart">
          {chartable.map((s) => {
            const active = s.name === sensor.name;
            return (
              <button
                key={s.name}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSelectedName(s.name);
                  setHover(null);
                }}
                className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                  active
                    ? "border-[#1D6E75] bg-[#1D6E75] text-white"
                    : "border-[#B9C6CD] bg-white/80 hover:border-[#1D6E75] hover:text-[#1D6E75]"
                }`}
              >
                {s.name}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3">
        {sensor.unit && <p className="text-[10px]">{sensor.unit}</p>}

        <div ref={wrapRef} className="relative mt-1">
          <svg
            width={width}
            height={HEIGHT}
            className="block touch-none select-none"
            role="img"
            aria-label={`${sensor.name} over the last ${formatSpan(span)}, from ${formatValue(points[0].value)} to ${formatValue(points[points.length - 1].value)}${sensor.unit ? ` ${sensor.unit}` : ""}`}
            onPointerMove={(e) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={LINE} stopOpacity={0.22} />
                <stop offset="100%" stopColor={LINE} stopOpacity={0.02} />
              </linearGradient>
            </defs>

            {/* Grid + y labels */}
            {yTicks.map((t) => (
              <g key={t}>
                <line
                  x1={PAD.left}
                  x2={PAD.left + plotW}
                  y1={y(t)}
                  y2={y(t)}
                  stroke={t === yMin ? "#B9C6CD" : "#D5DEE3"}
                  strokeDasharray={t === yMin ? undefined : "3 3"}
                />
                <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10} fill="#6B6B6B">
                  {formatValue(t)}
                </text>
              </g>
            ))}

            {/* X labels */}
            {xTicks.map((t, i) => (
              <text
                key={i}
                x={x(t)}
                y={HEIGHT - 6}
                fontSize={10}
                fill="#6B6B6B"
                textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
              >
                {i === xTicks.length - 1 && !simulated ? "Now" : timeFmt.format(t)}
              </text>
            ))}

            {/* Series */}
            <path d={areaPath} fill={`url(#${gradientId})`} />
            <path d={linePath} fill="none" stroke={LINE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

            {/* Live readings are few, so mark each one */}
            {points.length <= 30 &&
              points.map((p) => <circle key={p.ts} cx={x(p.ts)} cy={y(p.value)} r={2.5} fill={LINE} />)}

            {/* Latest point */}
            <circle cx={x(lastTs)} cy={y(points[points.length - 1].value)} r={4.5} fill={LINE} stroke="white" strokeWidth={2} />

            {/* Hover crosshair */}
            {hovered && (
              <g pointerEvents="none">
                <line x1={x(hovered.ts)} x2={x(hovered.ts)} y1={PAD.top} y2={PAD.top + plotH} stroke="#8A9AA3" strokeWidth={1} />
                <circle cx={x(hovered.ts)} cy={y(hovered.value)} r={5} fill={LINE} stroke="white" strokeWidth={2} />
              </g>
            )}
          </svg>

          {hovered && (
            <div
              className="pointer-events-none absolute z-10 whitespace-nowrap rounded-sm border border-[#C9D6DD] bg-white px-2 py-1 text-xs shadow-[0_2px_6px_rgba(0,0,0,0.2)]"
              style={{
                left: Math.min(Math.max(x(hovered.ts), 60), width - 60),
                top: Math.max(y(hovered.value) - 44, 0),
                transform: "translateX(-50%)",
              }}
            >
              <p className="text-[10px] text-[#6B6B6B]">{(span > 20 * 3_600_000 ? dayTime : timeFmt).format(hovered.ts)}</p>
              <p className="font-bold text-[#2B2B2B]">{unitSuffix(hovered.value)}</p>
            </div>
          )}
        </div>
      </div>

      {simulated && (
        <p className="mt-2 text-[10px] text-[#6B6B6B]">
          Simulated history — no device reports this sensor yet.
        </p>
      )}

      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-[#1D6E75]">View data table</summary>
        <div className="mt-1 max-h-48 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className="py-0.5 pr-4 font-bold">Time</th>
                <th className="py-0.5 font-bold">
                  {sensor.name}
                  {sensor.unit ? ` (${sensor.unit})` : ""}
                </th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.ts} className="border-t border-[#E3E7EB]">
                  <td className="py-0.5 pr-4">{dayTime.format(p.ts)}</td>
                  <td className="py-0.5">{formatValue(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
