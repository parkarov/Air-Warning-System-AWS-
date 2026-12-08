# dashboard/

Web dashboard for the Air Warning System: which study zones on campus are most
comfortable right now, where they are on the map, and how each sensor has changed.

Next.js 16 (App Router, `cacheComponents`), React 19, Tailwind CSS 4, TypeScript.
Deployed on Vercel at <https://air-warning-system-dashboard.vercel.app/>.

## Pages

| Route | Shows |
| --- | --- |
| `/` | The 4 best and 4 worst zones across all locations, and the campus map. Pins link to `/map?site=<id>`. |
| `/map?site=<id>` | Campus map with a Location Overview panel for the selected pin: best/worst zone and how many zones are Good, Fair and Poor. |
| `/explore?location=<name>&zone=<zone>` | Every zone grouped by location and ranked, with the selected zone's readings and a history chart per sensor. |

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run lint
```

Create `.env` (never commit it):

| Variable | Required | Purpose |
| --- | --- | --- |
| `SENSOR_API_KEY` | yes | Sent as `x-api-key` to the sensor API. Without it no live data is shown. |
| `SENSOR_API_URL` | no | Overrides the default API URL. Must be `https://`. |
| `USE_MOCK_DATA` | no | `true` fills zones and locations that have no device with mock readings. Off by default, so only live zones appear. |

The key is only used on the server (`app/data/sensors.ts` imports `server-only`); it never
reaches the browser.

## Layout

| Path | Contents |
| --- | --- |
| [`app/`](app/) | Routes, root layout and global CSS. |
| [`app/components/`](app/components/) | UI components. |
| [`app/data/`](app/data/) | Sensor API client, location/zone layout, and the ranking logic. |
| [`public/`](public/) | Images and fonts served as-is. |
| `next.config.ts` | Security headers (CSP, HSTS, frame denial and others), `cacheComponents`, Tailwind loader for Turbopack. |
| `AGENTS.md` | Notes for coding agents; rewritten by `next dev`. |

## Data flow

1. `getLocations()` in `app/data/sensors.ts` fetches every reading from the sensor API
   (cached for seconds with `"use cache"`), drops malformed ones, and groups them by device.
2. `DEVICES` maps each `device_id` to a location and zone (`node-1/2/3` → Central Library
   Zones A/B/C). Each zone gets its device's latest reading and its full history.
3. The pure functions in `app/data/rankings.ts` rank zones, summarise locations and place
   map pins.
4. Pages are server components that stream in behind a "Loading sensor data…" fallback;
   the map and explore views are client components that read the URL for their selection.

A zone's rating (Good / Fair / Poor) is the label the gateway's model sent; only if it is
missing is it derived from the 0–100 score (> 80 Good, > 40 Fair). Noise and light are
raw sensor values with no unit.

## Adding a device or location

- **New device in an existing zone:** add it to `DEVICES` in `app/data/sensors.ts` and to
  `DEVICES` in `../linebot/Functions/Sensors.js`.
- **New zone or location:** add it to `mockLocations` in `app/data/sensors.ts` (that list is
  also the real layout: names, descriptions and map position). Map positions are
  percentages of `public/campus-map.png`. Sites with a pin but no sensors go in
  `unassignedSites`.
