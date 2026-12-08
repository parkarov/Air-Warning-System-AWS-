# linebot/

LINE Messaging API bot for the Air Warning System. Users type a command (English or
Thai) and get live air-quality cards; every friend of the bot also gets a report of the
best places and zones three times a day. It reads the same sensor API as the dashboard.

Express 5 app, deployed on Vercel as a serverless function with Vercel Cron.

## Files

| File | Purpose |
| --- | --- |
| `index.js` | Express app: `GET /` health check, `POST /webhook` for LINE events, `GET /cron/report` for the scheduled broadcast. Exports the app for Vercel and listens on `PORT` when run directly. |
| `Functions/` | Message building, sensor API client and request verification. See [`Functions/README.md`](Functions/README.md). |
| `vercel.json` | Routes every path to `index.js` and schedules the cron jobs. |

## Commands

Matching ignores case and extra spaces. `help` lists them all.

| Type | Reply |
| --- | --- |
| `hi`, `hello`, `menu`, `สวัสดี`, `เมนู` | Menu card with buttons: AIR status, 1st zone, View dashboard. |
| `help`, `commands`, `คำสั่ง` | The command list, then the menu. |
| `air status`, `air`, `อากาศ`, `คุณภาพอากาศ` | One card per location: rating, score, average PM2.5, worst gas index, and each zone. |
| `1st zone`, `best zone`, `โซน 1` | Every reading for the zone with the highest score. |
| `zone a`, `1st floor`, `ชั้น 1` | Every reading for the 1st-floor zone. |
| `report`, `best`, `รายงาน` | The top 3 places and top 3 zones (the same message as the scheduled report). |
| `dashboard`, `web`, `link`, `แดชบอร์ด` | Link to the web dashboard. |
| `status`, `สถานะ` | `All systems OK`. |
| `temp <number>` | Confirms the number. It is not stored or used yet. |

Anything else gets the menu with "Sorry, I don't know ...". Commands are defined in the
`COMMANDS` table in `Functions/Messages.js`; the help text is built from it.

## Scheduled report

Vercel Cron calls `GET /cron/report` at 02:00, 05:00 and 09:00 UTC, i.e. **09:00, 12:00
and 16:00 Bangkok time**. The endpoint requires `Authorization: Bearer <CRON_SECRET>`,
which Vercel sends automatically once `CRON_SECRET` is set. The broadcast uses an
`X-Line-Retry-Key` that is fixed per Bangkok hour, so if Vercel fires a job twice LINE
sends it only once. With no live data nothing is sent and no message quota is used.

## Environment

Create `.env` (never commit it):

| Variable | Required | Purpose |
| --- | --- | --- |
| `LINE_ACCESS_TOKEN` | yes | Channel access token (Messaging API tab of the LINE console). |
| `LINE_CHANNEL_SECRET` | yes | Channel secret. Without it every webhook call is rejected with 401. |
| `SENSOR_API_KEY` | yes | Sent as `x-api-key` to the sensor API. Without it the bot replies "Sensor data is unavailable". |
| `CRON_SECRET` | for the report | Protects `/cron/report`; without it the endpoint always returns 401. |
| `SENSOR_API_URL` | no | Overrides the default API URL. Must be `https://`. |
| `DASHBOARD_URL` | no | Link used by "View dashboard". Defaults to the deployed dashboard. |
| `PORT` | no | Local port, default 3000. |

## Run locally

Requires Node.js 20.6+ (for `--env-file`).

```bash
npm install
npm run dev          # node --env-file=.env --watch index.js
```

Expose it with `ngrok http 3000` and set the LINE console webhook URL to
`https://<ngrok-host>/webhook`. Turn the channel's **Auto-reply** and **Greeting**
messages off so they don't duplicate the bot's replies.

To try the report locally:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/cron/report
```

This **broadcasts to every friend of the bot**, so use a test channel.

## Deploy

Import the folder into Vercel (it uses `vercel.json`), set the environment variables in
the project settings, and point the LINE webhook at `https://<project>.vercel.app/webhook`.
Replies are awaited before the response is sent because Vercel may freeze the function
afterwards.

## Keeping in step with the dashboard

`Functions/Sensors.js` mirrors `dashboard/app/data/sensors.ts`: the same API, validation,
`DEVICES` table (which zone each `node-N` is in) and score/label rules. Change both together.
