// Live sensor feed — the same API, checks and numbers as the dashboard
// (dashboard/app/data/sensors.ts). Keep the two in step when one changes.
//
// .env:  SENSOR_API_KEY=...            (sent as the x-api-key header)
//        SENSOR_API_URL=https://...    (optional, defaults to the URL below)

const DEFAULT_API_URL = "https://yvgafxhpjqgq4zoqo2zqjdp2u40mivdo.lambda-url.ap-southeast-2.on.aws/";
const FETCH_TIMEOUT_MS = 5000;
const CACHE_MS = 10_000; // ~ the dashboard's cacheLife("seconds")

/** Which zone each device sits in. Same table as the dashboard's DEVICES. */
const DEVICES = {
  "node-1": { location: "Central Library", zone: "Zone A", description: "1st floor" },
  "node-2": { location: "Central Library", zone: "Zone B", description: "2nd floor" },
  "node-3": { location: "Central Library", zone: "Zone C", description: "4th floor north side" },
};

/**
 * The API returns readings grouped by device: { "node-1": [...], "node-2": [...] }.
 * Also accepts a flat array, an array wrapped in { items | readings | data | Items }, or a single reading.
 */
function toList(json) {
  if (Array.isArray(json)) return json;
  if (json && typeof json === "object") {
    for (const key of ["items", "readings", "data", "Items"]) {
      if (Array.isArray(json[key])) return json[key];
    }
    const values = Object.values(json);
    if (values.length > 0 && values.every(Array.isArray)) return values.flat();
    return [json];
  }
  return [];
}

// The API's response is untrusted input: only readings with every field the right type are used.
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const optNum = (v) => v === undefined || isNum(v);
const optBool = (v) => v === undefined || typeof v === "boolean";

function isReading(r) {
  return (
    !!r &&
    typeof r === "object" &&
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
    optNum(r.comfort_index) && // 0 POOR … 2 GOOD (not sent by every device)
    (r.label === undefined || typeof r.label === "string") &&
    optBool(r.simulated) &&
    optBool(r.ts_synced) && // device clock synced, so `ts` is real time
    optBool(r.ota_updated) &&
    optNum(r.uptime_ms) &&
    optNum(r.gw_ms) // gateway uptime when it forwarded the reading
  );
}

/** The API URL, only if it's https: never send the key in cleartext. */
function apiUrl() {
  const raw = (process.env.SENSOR_API_URL || "").trim() || DEFAULT_API_URL;
  try {
    if (new URL(raw).protocol === "https:") return raw;
  } catch {}
  console.error("[sensors] SENSOR_API_URL must be a valid https:// URL; live data disabled.");
  return null;
}

let cache = { at: 0, readings: [] };

/** Latest reading per device. Empty if the key is missing or the API fails. */
async function getLatestReadings() {
  if (Date.now() - cache.at < CACHE_MS) return cache.readings;

  const apiKey = (process.env.SENSOR_API_KEY || "").trim();
  if (!apiKey) {
    console.warn("[sensors] SENSOR_API_KEY is not set; no live data.");
    return [];
  }
  const url = apiUrl();
  if (!url) return [];

  try {
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), // a hung API must not hang the reply
      redirect: "error", // a redirect could hand the key to another host
    });
    // Log the status and a short slice of the body, never the key or the whole response.
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);

    const list = toList(await res.json());
    const valid = list.filter(isReading);
    if (valid.length < list.length) {
      console.warn(`[sensors] Dropped ${list.length - valid.length} malformed reading(s).`);
    }
    const latest = new Map();
    for (const r of valid) {
      const prev = latest.get(r.device_id);
      if (!prev || r.ts > prev.ts || (r.ts === prev.ts && (r.seq ?? 0) > (prev.seq ?? 0))) {
        latest.set(r.device_id, r);
      }
    }
    const readings = [...latest.values()];
    cache = { at: Date.now(), readings }; // only successes are cached, so a failure retries next message
    return readings;
  } catch (err) {
    console.error("[sensors] Failed to fetch readings:", err instanceof Error ? err.message : err);
    return [];
  }
}

const round1 = (n) => Math.round(n * 10) / 10;
const score = (comfort) => Math.min(100, Math.max(0, Math.round(comfort))); // 0–100, like the dashboard
// Ratings, worst first: a label's index is its rank (and matches the API's comfort_index).
const LABELS = ["POOR", "FAIR", "GOOD"];
const labelRank = (label) => LABELS.indexOf(label);

// Fallback only, for a reading without a usable label: the dashboard's zoneForecast() thresholds.
const scoreLabel = (s) => (s > 80 ? "GOOD" : s > 40 ? "FAIR" : "POOR");

/**
 * A zone's rating is the label AWS sends (the comfort model's verdict, not derived from the score:
 * a 55 can be GOOD). Without a known label, comfort_index; without that, the score.
 */
function zoneLabel(r, score) {
  const label = typeof r.label === "string" ? r.label.trim().toUpperCase() : "";
  if (LABELS.includes(label)) return label;
  if (Number.isInteger(r.comfort_index) && LABELS[r.comfort_index]) return LABELS[r.comfort_index];
  return scoreLabel(score);
}

/** Several zones' rating: their labels averaged (POOR 0, FAIR 1, GOOD 2) and rounded. */
function groupLabel(zones) {
  const avg = zones.reduce((sum, z) => sum + labelRank(z.label), 0) / zones.length;
  return LABELS[Math.round(avg)];
}

/** Best first: by label, then by score within the same label. */
const byRating = (a, b) => labelRank(b.label) - labelRank(a.label) || b.score - a.score;

/** Live readings for mapped devices, shaped like the dashboard's zones. */
async function getZones() {
  const readings = await getLatestReadings();
  return readings
    .filter((r) => DEVICES[r.device_id])
    .map((r) => {
      const s = score(r.comfort);
      return {
        ...DEVICES[r.device_id],
        deviceId: r.device_id,
        score: s,
        label: zoneLabel(r, s),
        temperature: round1(r.temp_c),
        humidity: round1(r.humidity),
        noise: r.noise, // raw, unitless (as on the dashboard)
        light: r.light, // raw 12-bit ADC value
        pm25: r.pm25,
        gasIdx: r.gas_idx,
        gasWarm: r.gas_warm,
        updatedAt: r.ts,
      };
    });
}

/** Building-wide sensors per location: PM2.5 averaged, worst gas index (warm sensors only). */
function summarize(zones) {
  const byLocation = new Map();
  for (const z of zones) {
    if (!byLocation.has(z.location)) byLocation.set(z.location, []);
    byLocation.get(z.location).push(z);
  }
  return [...byLocation].map(([location, zs]) => {
    const warm = zs.filter((z) => z.gasWarm);
    return {
      location,
      score: Math.round(zs.reduce((sum, z) => sum + z.score, 0) / zs.length),
      label: groupLabel(zs),
      pm25: round1(zs.reduce((sum, z) => sum + z.pm25, 0) / zs.length),
      gas: warm.length ? Math.max(...warm.map((z) => z.gasIdx)) : null, // null = warming up
      zones: zs,
      updatedAt: Math.max(...zs.map((z) => z.updatedAt)),
    };
  });
}

module.exports = { getLatestReadings, getZones, summarize, byRating };
