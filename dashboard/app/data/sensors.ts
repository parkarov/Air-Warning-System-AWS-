import "server-only";
import { cacheLife } from "next/cache";
import { connection } from "next/server";
import { forecastFromLabel, zoneForecast, type Forecast, type HistoryPoint, type Location, type MapPin, type Sensor, type Zone } from "./rankings";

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
  comfort_index?: number; // 0 POOR … 2 GOOD (not sent by every device)
  label?: string; // e.g. "POOR", "FAIR", "GOOD"
  simulated?: boolean;
  ts_synced?: boolean; // device clock synced, so `ts` is real time
  ota_updated?: boolean;
  uptime_ms?: number; // device uptime
  gw_ms?: number; // gateway uptime when it forwarded the reading
};

/** Which zone each device sits in. Add a line per new device. */
const DEVICES: Record<string, { location: string; zone: string }> = {
  "node-1": { location: "central-library", zone: "Zone A" },
  "node-2": { location: "central-library", zone: "Zone B" },
  "node-3": { location: "central-library", zone: "Zone C" },
};

/**
 * The API returns readings grouped by device: { "node-1": [...], "node-2": [...] }.
 * Also accepts a flat array, an array wrapped in { items | readings | data | Items }, or a single reading.
 */
function toList(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === "object") {
    const obj = json as Record<string, unknown>;
    for (const key of ["items", "readings", "data", "Items"]) {
      if (Array.isArray(obj[key])) return obj[key];
    }
    const values = Object.values(obj);
    if (values.length > 0 && values.every(Array.isArray)) return values.flat();
    return [json];
  }
  return [];
}

// OWASP A08 (Data Integrity) / A05 (Injection): the API's response is untrusted input. Only
// readings with every field the right type (and finite numbers) are used; anything else is dropped.
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const optNum = (v: unknown) => v === undefined || isNum(v);
const optBool = (v: unknown) => v === undefined || typeof v === "boolean";

const isReading = (v: unknown): v is Reading => {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.device_id === "string" &&
    r.device_id.length <= 64 &&
    isNum(r.ts) &&
    optNum(r.seq) &&
    isNum(r.pm25) &&
    isNum(r.temp_c) &&
    isNum(r.humidity) &&
    isNum(r.noise) &&
    isNum(r.light) &&
    isNum(r.gas_idx) &&
    typeof r.gas_warm === "boolean" &&
    isNum(r.comfort) &&
    optNum(r.comfort_index) &&
    (r.label === undefined || typeof r.label === "string") &&
    optBool(r.simulated) &&
    optBool(r.ts_synced) &&
    optBool(r.ota_updated) &&
    optNum(r.uptime_ms) &&
    optNum(r.gw_ms)
  );
};

const byTime = (a: Reading, b: Reading) => a.ts - b.ts || (a.seq ?? 0) - (b.seq ?? 0);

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
 * Every valid reading the API returned, oldest first, one per (device, ts, seq). Empty if the key is
 * missing or the API fails (the page then shows no data, or mock data if USE_MOCK_DATA=true).
 */
async function getReadings(): Promise<Reading[]> {
  "use cache";
  cacheLife("seconds");

  const apiKey = process.env.SENSOR_API_KEY?.trim();
  if (!apiKey) {
    console.warn("[sensors] SENSOR_API_KEY is not set; no live data.");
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
    return [...unique.values()].sort(byTime);
  } catch (err) {
    console.error("[sensors] Failed to fetch readings:", err instanceof Error ? err.message : err);
    return [];
  }
}

/** Each device's readings, oldest first (so the last one is its latest). */
function groupByDevice(readings: Reading[]): Map<string, Reading[]> {
  const byDevice = new Map<string, Reading[]>();
  for (const r of readings) {
    const list = byDevice.get(r.device_id);
    if (list) list.push(r);
    else byDevice.set(r.device_id, [r]);
  }
  return byDevice;
}

// No history yet, so live values can't show a trend.
const LIVE_FORECAST: Forecast = "steady";

const round1 = (n: number) => Math.round(n * 10) / 10;

// Noise and light are left unitless: the device sends raw values (light tops out at 4095, a 12-bit ADC).
const liveZoneSensors = (r: Reading): Sensor[] => [
  { name: "Temperature", value: round1(r.temp_c), unit: "°C", forecast: LIVE_FORECAST },
  { name: "Humidity", value: round1(r.humidity), unit: "% RH", forecast: LIVE_FORECAST },
  { name: "Noise", value: r.noise, forecast: LIVE_FORECAST },
  { name: "Light", value: r.light, forecast: LIVE_FORECAST },
];

/** A device's readings as chart points, with values under the same names as its sensor cards. */
const toHistory = (readings: Reading[]): HistoryPoint[] =>
  readings.map((r) => ({
    ts: r.ts,
    values: {
      "PM2.5": r.pm25,
      "Hazardous Gas": r.gas_idx,
      Temperature: r.temp_c,
      Humidity: r.humidity,
      Noise: r.noise,
      Light: r.light,
      Comfort: r.comfort,
    },
  }));

/** Building-wide sensors from all of the location's live devices (PM2.5 averaged, worst gas index). */
function liveLocationSensors(readings: Reading[]): Sensor[] {
  const pm25 = round1(readings.reduce((sum, r) => sum + r.pm25, 0) / readings.length);
  const warm = readings.filter((r) => r.gas_warm);
  const gas = warm.length ? Math.max(...warm.map((r) => r.gas_idx)) : "Warming up";
  return [
    { name: "PM2.5", value: pm25, unit: "µg/m³", forecast: LIVE_FORECAST },
    { name: "Hazardous Gas", value: gas, forecast: LIVE_FORECAST },
  ];
}

/**
 * Set USE_MOCK_DATA=true in .env to fill zones without a device with the mock values below.
 * Off by default: only zones with a live reading are shown, and locations with none are hidden.
 */
const USE_MOCK_DATA = process.env.USE_MOCK_DATA?.trim().toLowerCase() === "true";

/** Mock zones (no live reading) get their Good / Fair / Poor rating from the score; live zones keep the device's label. */
const withZoneForecast = (loc: Location): Location => ({
  ...loc,
  zones: loc.zones.map((z) => (z.updatedAt ? z : { ...z, forecast: zoneForecast(z.score) })),
});

/** Each location's zones with the mapped device's latest reading laid over them. */
export async function getLocations(): Promise<Location[]> {
  await connection(); // live data: never bake a reading into the prerendered shell
  return (await liveLocations()).map(withZoneForecast);
}

async function liveLocations(): Promise<Location[]> {
  const devices = [...groupByDevice(await getReadings())].filter(([id]) => DEVICES[id]);

  return mockLocations.flatMap((loc): Location[] => {
    const here = devices.filter(([id]) => DEVICES[id].location === loc.id);
    if (here.length === 0) return USE_MOCK_DATA ? [loc] : [];

    const zones = loc.zones.flatMap((z): Zone[] => {
      const history = here.find(([id]) => DEVICES[id].zone === z.zone)?.[1];
      if (!history) return USE_MOCK_DATA ? [z] : [];
      const r = history[history.length - 1]; // latest
      const score = Math.min(100, Math.max(0, Math.round(r.comfort))); // keep the score in 0–100 whatever the API sends
      return [
        {
          ...z,
          score,
          // The device's own label; the score-based rating only if it sent none (or an unknown one).
          forecast: forecastFromLabel(r.label) ?? zoneForecast(score),
          sensors: liveZoneSensors(r),
          updatedAt: r.ts,
          history: toHistory(history),
        },
      ];
    });
    const latest = here.map(([, list]) => list[list.length - 1]);
    return [{ ...loc, sensors: liveLocationSensors(latest), zones }];
  });
}

// ---- Location/zone layout. The readings are mock values, shown only when USE_MOCK_DATA=true. ----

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
