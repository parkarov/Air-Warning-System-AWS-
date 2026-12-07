import "server-only";
import { cacheLife } from "next/cache";
import { connection } from "next/server";
import type { Forecast, Location, MapPin, Sensor, SensorHistory, Zone } from "./rankings";

// ---- Live feed ----
// Server-only: the API key never reaches the browser.
// .env:  SENSOR_API_KEY=...            (sent as the x-api-key header)
//        SENSOR_API_URL=https://...    (optional, defaults to the URL below)

const DEFAULT_API_URL = "https://yvgafxhpjqgq4zoqo2zqjdp2u40mivdo.lambda-url.ap-southeast-2.on.aws/";

/** One device reading, as sent by the sensor API. */
export type Reading = {
  device_id: string;
  ts: number; // epoch ms
  seq?: number;
  pm25: number;
  temp_c: number;
  humidity: number;
  noise: number;
  light: number;
  gas_idx: number;
  gas_warm: boolean;
  comfort: number; // 0–100, used as the zone score
  label?: string; // e.g. "POOR"
  simulated?: boolean;
};

/** Which zone each device sits in. Add a line per new device. */
const DEVICES: Record<string, { location: string; zone: string }> = {
  "node-1": { location: "central-library", zone: "Zone A" },
  "node-2": { location: "central-library", zone: "Zone B" },
  "node-3": { location: "central-library", zone: "Zone C" },
};

/** The API may return one reading, an array, or an array wrapped in an object. */
function toList(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === "object") {
    for (const key of ["items", "readings", "data", "Items"]) {
      const v = (json as Record<string, unknown>)[key];
      if (Array.isArray(v)) return v;
    }
    return [json];
  }
  return [];
}

// OWASP A08 (Data Integrity) / A05 (Injection): the API's response is untrusted input. Only
// readings with every field the right type (and finite numbers) are used; anything else is dropped.
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const isReading = (v: unknown): v is Reading => {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.device_id === "string" &&
    r.device_id.length <= 64 &&
    isNum(r.ts) &&
    (r.seq === undefined || isNum(r.seq)) &&
    isNum(r.pm25) &&
    isNum(r.temp_c) &&
    isNum(r.humidity) &&
    isNum(r.noise) &&
    isNum(r.light) &&
    isNum(r.gas_idx) &&
    typeof r.gas_warm === "boolean" &&
    isNum(r.comfort) &&
    (r.label === undefined || typeof r.label === "string") &&
    (r.simulated === undefined || typeof r.simulated === "boolean")
  );
};

const FETCH_TIMEOUT_MS = 5000;

/** The API URL, only if it's https. OWASP A04 (Cryptographic Failures): never send the key in cleartext. */
function apiUrl(): string | null {
  const raw = process.env.SENSOR_API_URL?.trim() || DEFAULT_API_URL;
  try {
    if (new URL(raw).protocol === "https:") return raw;
  } catch {}
  console.error("[sensors] SENSOR_API_URL must be a valid https:// URL; live data disabled.");
  return null;
}

/**
 * Every valid reading the API returned, oldest first, one per (device, ts, seq). The last reading of a
 * device is its latest. Empty if the key is missing or the API fails (the page then shows mock data).
 */
async function getReadings(): Promise<Reading[]> {
  "use cache";
  cacheLife("seconds");

  const apiKey = process.env.SENSOR_API_KEY?.trim();
  if (!apiKey) {
    console.warn("[sensors] SENSOR_API_KEY is not set; showing mock data.");
    return [];
  }
  const url = apiUrl();
  if (!url) return [];

  try {
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey },
      // A10 (Exceptional Conditions): a hung API must not hang the page.
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      // A01/A04: fetch keeps custom headers on a cross-origin redirect, so a redirect could hand the key to another host.
      redirect: "error",
    });
    // A09 (Logging): log the status and a short slice of the body, never the key or the whole response.
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);

    const list = toList(await res.json());
    const valid = list.filter(isReading);
    if (valid.length < list.length) {
      console.warn(`[sensors] Dropped ${list.length - valid.length} malformed reading(s).`);
    }
    const unique = new Map<string, Reading>();
    for (const r of valid) unique.set(`${r.device_id}|${r.ts}|${r.seq ?? ""}`, r);
    return [...unique.values()].sort((a, b) => a.ts - b.ts || (a.seq ?? 0) - (b.seq ?? 0));
  } catch (err) {
    console.error("[sensors] Failed to fetch readings:", err instanceof Error ? err.message : err);
    return [];
  }
}

// No history yet, so live values can't show a trend.
const LIVE_FORECAST: Forecast = "steady";

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * A live series from readings (oldest first). Readings within the same minute are merged with
 * `combine`, so several devices feeding one location sensor still draw a single line.
 */
function liveHistory(readings: Reading[], pick: (r: Reading) => number, combine: (vs: number[]) => number): SensorHistory {
  const buckets = new Map<number, { ts: number; values: number[] }>();
  for (const r of readings) {
    const key = Math.floor(r.ts / 60_000);
    const b = buckets.get(key) ?? { ts: r.ts, values: [] };
    b.ts = Math.max(b.ts, r.ts);
    b.values.push(pick(r));
    buckets.set(key, b);
  }
  const points = [...buckets.values()]
    .sort((a, b) => a.ts - b.ts)
    .map((b) => ({ ts: b.ts, value: round1(combine(b.values)) }));
  return { points, simulated: false };
}

const last = (vs: number[]) => vs[vs.length - 1];
const mean = (vs: number[]) => vs.reduce((s, v) => s + v, 0) / vs.length;

// Noise and light are left unitless: the device sends raw values (light tops out at 4095, a 12-bit ADC).
/** Zone sensors from one device's readings (oldest first; the last is the current value). */
function liveZoneSensors(readings: Reading[]): Sensor[] {
  const r = readings[readings.length - 1];
  const series = (pick: (r: Reading) => number) => liveHistory(readings, pick, last);
  return [
    { name: "Temperature", value: round1(r.temp_c), unit: "°C", forecast: LIVE_FORECAST, history: series((r) => r.temp_c) },
    { name: "Humidity", value: round1(r.humidity), unit: "% RH", forecast: LIVE_FORECAST, history: series((r) => r.humidity) },
    { name: "Noise", value: r.noise, forecast: LIVE_FORECAST, history: series((r) => r.noise) },
    { name: "Light", value: r.light, forecast: LIVE_FORECAST, history: series((r) => r.light) },
  ];
}

/**
 * Building-wide sensors from all of the location's live devices (PM2.5 averaged, worst gas index).
 * `latest` holds each device's latest reading; `all` every reading, for the history.
 */
function liveLocationSensors(latest: Reading[], all: Reading[]): Sensor[] {
  const pm25 = round1(mean(latest.map((r) => r.pm25)));
  const warm = latest.filter((r) => r.gas_warm);
  const gas = warm.length ? Math.max(...warm.map((r) => r.gas_idx)) : "Warming up";
  const warmAll = all.filter((r) => r.gas_warm);
  return [
    { name: "PM2.5", value: pm25, unit: "µg/m³", forecast: LIVE_FORECAST, history: liveHistory(all, (r) => r.pm25, mean) },
    {
      name: "Hazardous Gas",
      value: gas,
      forecast: LIVE_FORECAST,
      history: warmAll.length ? liveHistory(warmAll, (r) => r.gas_idx, (vs) => Math.max(...vs)) : undefined,
    },
  ];
}

/** Mock locations with each mapped device's readings laid over its zone. */
export async function getLocations(): Promise<Location[]> {
  await connection(); // live data: never bake a reading into the prerendered shell
  const readings = await getReadings();
  const now = Date.now();

  return mockLocations.map((mock) => {
    const loc = withSampleHistory(mock, now);
    const here = readings.filter((r) => DEVICES[r.device_id]?.location === loc.id);
    if (here.length === 0) return loc;

    const latest = [...new Map(here.map((r) => [r.device_id, r])).values()]; // readings are oldest first
    const zones = loc.zones.map((z): Zone => {
      const device = here.filter((r) => DEVICES[r.device_id].zone === z.zone);
      if (device.length === 0) return z;
      const r = device[device.length - 1];
      return {
        ...z,
        score: Math.min(100, Math.max(0, Math.round(r.comfort))), // keep the score in 0–100 whatever the API sends
        forecast: LIVE_FORECAST,
        sensors: liveZoneSensors(device),
        updatedAt: r.ts,
      };
    });
    return { ...loc, sensors: liveLocationSensors(latest, here), zones };
  });
}

// ---- Sample history for sensors with no device yet ----
// Generated so the chart has something to show; the chart labels it "Sample data".

const SAMPLE_HOURS = 24;
const SAMPLE_STEP_MS = 30 * 60_000;

/** Small deterministic PRNG (mulberry32) seeded from a string, so a sensor's sample line is stable. */
function seededRandom(seed: string): () => number {
  let a = 0;
  for (const ch of seed) a = (Math.imul(a ^ ch.charCodeAt(0), 2654435761) + 1) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hour of day (0–24, fractional) in Bangkok (UTC+7, no DST). */
const bangkokHour = (ts: number) => (((ts / 3_600_000 + 7) % 24) + 24) % 24;

/** A bump centred on `peak` (hours), wrapping round midnight. */
const bump = (h: number, peak: number, width: number) => {
  const d = Math.min(Math.abs(h - peak), 24 - Math.abs(h - peak));
  return Math.exp(-((d / width) ** 2));
};

/** Library opening hours (~08:00–20:00) as 0 → 1. */
const occupancy = (h: number) => 1 / (1 + Math.exp(-(h - 8) * 2)) - 1 / (1 + Math.exp(-(h - 20) * 2));

/**
 * How each sensor moves over a day. `add` shapes shift the value by `amp` units;
 * `scale` shapes multiply it (so night light can drop to a fraction of daytime).
 */
const DAILY: Record<string, { kind: "add" | "scale"; amp: number; shape: (h: number) => number; jitter: number }> = {
  Temperature: { kind: "add", amp: 2.5, shape: (h) => Math.cos((2 * Math.PI * (h - 14)) / 24), jitter: 0.15 },
  Humidity: { kind: "add", amp: 7, shape: (h) => Math.cos((2 * Math.PI * (h - 5)) / 24), jitter: 0.6 },
  "PM2.5": { kind: "scale", amp: 0.8, shape: (h) => bump(h, 8, 1.8) + bump(h, 18, 2), jitter: 0.06 },
  Noise: { kind: "scale", amp: 0.35, shape: (h) => occupancy(h) * (0.7 + 0.3 * bump(h, 13, 3)), jitter: 0.04 },
  Light: { kind: "scale", amp: 5, shape: (h) => occupancy(h) + 0.3 * bump(h, 12, 4), jitter: 0.02 },
};
const DEFAULT_DAILY = DAILY.Temperature;

/**
 * 24 h of sample history that ends exactly on the sensor's current value. Each sensor follows its own
 * daily pattern (temperature peaks mid-afternoon, light and noise follow opening hours, PM2.5 rises at
 * rush hour), shifted and scaled a little per zone so no two charts are identical.
 */
function sampleHistory(sensor: Sensor, seed: string, now: number): SensorHistory | undefined {
  if (typeof sensor.value !== "number") return undefined;
  const current = sensor.value;
  const rand = seededRandom(`${seed}|${sensor.name}`);
  const steps = (SAMPLE_HOURS * 3_600_000) / SAMPLE_STEP_MS;

  const daily = DAILY[sensor.name] ?? DEFAULT_DAILY;
  const shift = (rand() - 0.5) * 3; // peak up to ±1.5 h earlier/later per zone
  const amp = daily.amp * (0.7 + rand() * 0.6); // ±30% stronger/weaker per zone
  const shape = (ts: number) => daily.shape((bangkokHour(ts) - shift + 24) % 24);

  // Smooth noise: a random walk pulled back to zero, so lines wander instead of zigzagging.
  const noise: number[] = [0];
  for (let i = 1; i <= steps; i++) noise.push(noise[i - 1] * 0.7 + (rand() - 0.5) * daily.jitter);
  noise.reverse(); // the last (current) point carries no noise

  const nowShape = shape(now);
  const max = sensor.unit?.startsWith("%") ? 100 : Infinity;
  const points = noise.map((n, i) => {
    const ts = now - (steps - i) * SAMPLE_STEP_MS;
    const value =
      daily.kind === "add"
        ? current + amp * (shape(ts) - nowShape) + n * Math.max(amp, 1)
        : current * ((1 + amp * shape(ts)) / (1 + amp * nowShape)) * (1 + n);
    return { ts, value: round1(Math.min(max, Math.max(0, value))) };
  });
  return { points, simulated: true };
}

function withSampleHistory(loc: Location, now: number): Location {
  const add = (seed: string) => (s: Sensor) => ({ ...s, history: sampleHistory(s, seed, now) });
  return {
    ...loc,
    sensors: loc.sensors.map(add(loc.id)),
    zones: loc.zones.map((z) => ({ ...z, sensors: z.sensors.map(add(`${loc.id}|${z.zone}`)) })),
  };
}

// ---- Mock data — zones without a device keep these values. ----

const locationSensors = (pm25: number, gas: string, f: [Forecast, Forecast]): Sensor[] => [
  { name: "PM2.5", value: pm25, unit: "µg/m³", forecast: f[0] },
  { name: "Hazardous Gas", value: gas, forecast: f[1] },
];

const zoneSensors = (
  temperature: number,
  humidity: number,
  noise: number,
  light: number,
  f: [Forecast, Forecast, Forecast, Forecast],
): Sensor[] => [
  { name: "Temperature", value: temperature, unit: "°C", forecast: f[0] },
  { name: "Humidity", value: humidity, unit: "% RH", forecast: f[1] },
  { name: "Noise", value: noise, unit: "dB", forecast: f[2] },
  { name: "Light", value: light, unit: "lx", forecast: f[3] },
];

const mockLocations: Location[] = [
  {
    id: "central-library",
    name: "Central Library",
    description:
      "The Office of Academic Resources (Central Library) at Chulalongkorn University is dedicated to providing high-quality services and facilities for accessing various information resources. These resources include international academic journals, rare publications, digital media, textbooks, and magazines. Additionally, the office features studios and spaces for producing various types of media, supporting teaching, research, and knowledge-seeking for students, faculty, staff, and the general public.",
    map: { x: 41.8, y: 52.5 },
    sensors: locationSensors(5.8, "Normal", ["up", "steady"]),
    zones: [
      { zone: "Zone A", description: "1st floor", score: 76, forecast: "up", sensors: zoneSensors(29, 68, 48, 12500, ["up", "steady", "down", "steady"]) },
      { zone: "Zone B", description: "2nd floor", score: 67, forecast: "steady", sensors: zoneSensors(28, 63, 45, 10200, ["steady", "steady", "steady", "up"]) },
      { zone: "Zone C", description: "4th floor north side", score: 45, forecast: "down", sensors: zoneSensors(30, 70, 55, 7600, ["down", "steady", "down", "steady"]) },
      { zone: "Zone D", description: "4th floor south side", score: 12, forecast: "down", sensors: zoneSensors(32, 78, 66, 4200, ["down", "down", "down", "down"]) },
      { zone: "Zone E", score: 7, forecast: "steady", sensors: zoneSensors(33, 81, 70, 2500, ["steady", "down", "steady", "down"]) },
    ],
  },
  {
    id: "engineering-library",
    name: "Chula Engineering Library",
    map: { x: 61.5, y: 66.9 },
    sensors: locationSensors(12.4, "Normal", ["steady", "steady"]),
    zones: [
      { zone: "Zone A", score: 72, forecast: "up", sensors: zoneSensors(26, 55, 42, 9800, ["up", "steady", "steady", "steady"]) },
      { zone: "Zone B", score: 58, forecast: "steady", sensors: zoneSensors(27, 61, 51, 8200, ["steady", "steady", "down", "steady"]) },
      { zone: "Zone C", score: 21, forecast: "down", sensors: zoneSensors(31, 74, 63, 3100, ["down", "down", "down", "steady"]) },
    ],
  },
];

/** Pins on the map that don't have a monitored location (yet). */
export const unassignedSites: MapPin[] = [
  { id: "site-sasin", x: 42.9, y: 28.6, label: "Unassigned site" },
  { id: "site-sport-complex", x: 45.5, y: 60.3, label: "Unassigned site" },
  { id: "site-u-center", x: 45.0, y: 72.7, label: "Unassigned site" },
];
