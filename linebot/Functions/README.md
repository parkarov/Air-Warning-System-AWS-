# linebot/Functions/

The bot's logic, used by `../index.js`.

| File | Exports | Purpose |
| --- | --- | --- |
| `Messages.js` | `handleText`, `reply`, `startLoading`, `markAsRead`, `sendReport`, `menuMessage`, `reportMessages`, `reportRetryKey` | Command table (`COMMANDS`, `ARG_COMMANDS`), Flex message builders (menu, reading cards, report), and the LINE API calls (reply, loading animation, mark as read, broadcast). |
| `Sensors.js` | `getZones`, `summarize`, `byRating`, `getLatestReadings` | Fetches the sensor API, validates each reading, keeps the latest per device, and shapes them into zones and locations. |
| `Verify.js` | `verifyLineSignature`, `verifyCronSecret` | Request authentication with constant-time comparisons. |

## Sensors.js

- **Fetching:** `GET` the API with `x-api-key`, a 5 s timeout and redirects refused (so the
  key can't be forwarded to another host). Successful results are cached for 10 s.
  Failures return `[]` and are retried on the next message.
- **Validation:** the response is treated as untrusted; readings without every required
  field of the right type are dropped and counted in the log.
- **Device map:** `DEVICES` says which location and zone each `device_id` is in. Readings
  from unmapped devices are ignored. Keep it identical to the dashboard's.
- **Rating:** a zone's label is the device's `label` (`GOOD` / `FAIR` / `POOR`), then its
  `comfort_index`, and only as a last resort the score (> 80 GOOD, > 40 FAIR). A location's
  label is the rounded average of its zones' labels; its PM2.5 is averaged and its gas is
  the worst index among warmed-up sensors.

## Messages.js

- **Adding a command:** add an entry to `COMMANDS` with `names` (all lowercase), a `help`
  line and a `run()` returning an array of LINE message objects. It appears in `help`
  automatically. Commands that take a value go in `ARG_COMMANDS`.
- Menu buttons are *message* actions: tapping one makes the user send its label, which
  `handleText` then matches like typed text.
- `sendReport()` returns `"sent"`, `"duplicate"` (LINE rejected a repeat retry key),
  `"no-data"` or `"failed"`.

## Verify.js

- `verifyLineSignature(rawBody, signature)`: HMAC-SHA256 of the **raw** body with
  `LINE_CHANNEL_SECRET`. This is why `/webhook` parses the body as text and there is no
  app-wide JSON parser.
- `verifyCronSecret(authorization)`: checks for `Bearer <CRON_SECRET>`.

Both reject everything when their secret is not set.
