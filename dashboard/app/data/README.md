# dashboard/app/data/

Where the dashboard's data comes from and how it is ranked.

## `sensors.ts` (server only)

- **`getLocations()`**: the entry point every page calls. Returns each location with live
  readings laid over its zones.
- **Fetching:** `getReadings()` calls the sensor API with `x-api-key` (`SENSOR_API_KEY`),
  a 5 s timeout and redirects refused. It is cached with `"use cache"` +
  `cacheLife("seconds")`. On any failure it logs and returns `[]`, so the page shows no
  data instead of erroring.
- **Validation:** the response is untrusted. `isReading()` keeps only readings with every
  field of the right type; duplicates by `(device_id, ts, seq)` are removed.
- **`DEVICES`:** which location and zone each `device_id` belongs to. Readings from
  unmapped devices are ignored. Keep it identical to `linebot/Functions/Sensors.js`.
- **`mockLocations`:** the layout of every location and zone (names, descriptions, map
  position) together with mock readings. Live data replaces the readings; the mock values
  are only shown when `USE_MOCK_DATA=true`.
- **`unassignedSites`:** map pins for buildings with no sensors yet.

Per zone, live data provides temperature, humidity, noise and light, plus `history` for
the charts. Per location, PM2.5 is averaged and hazardous gas is the worst index among
warmed-up sensors (or "Warming up").

## `rankings.ts` (pure, usable anywhere)

- **Types:** `Location`, `Zone`, `Sensor`, `HistoryPoint`, `Forecast`, `MapPin`, and the
  ranked variants.
- **Rating:** a zone's `Forecast` is `up` / `steady` / `down`, displayed as Good / Fair /
  Poor. `forecastFromLabel()` reads the device's label; `zoneForecast()` is the fallback
  from the score (> 80 Good, > 40 Fair).
- **Queries:** `getRankings()` (all zones, best first), `getLocationRankings()` (ranked
  within each location), `getLocationSummaries()` (for the map panel), `getMapPins()`.
- **`formatReading()`**: formats a value with its unit, e.g. `5.8 µg/m³`, `68% RH`.
