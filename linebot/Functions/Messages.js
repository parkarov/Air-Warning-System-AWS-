const crypto = require("crypto");
const { getZones, summarize, byRating } = require("./Sensors");

const TOKEN = process.env.LINE_ACCESS_TOKEN;
// "View dashboard" opens this page. DASHBOARD_URL (https://...) overrides the default.
const DASHBOARD_URL =
  (process.env.DASHBOARD_URL || "").trim() || "https://air-warning-system-dashboard.vercel.app/";

async function reply(replyToken, messages) {
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + TOKEN,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
  if (!res.ok) {
    console.error("LINE reply failed:", res.status, await res.text());
  }
}

// Show the "..." loading animation in the user's chat.
// It disappears automatically when the bot's reply arrives (or after `seconds`).
// Only works in 1-on-1 chats; seconds must be 5–60 in steps of 5.
async function startLoading(userId, seconds = 20) {
  const res = await fetch("https://api.line.me/v2/bot/chat/loading/start", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + TOKEN,
    },
    body: JSON.stringify({ chatId: userId, loadingSeconds: seconds }),
  });
  if (!res.ok) {
    console.error("LINE loading failed:", res.status, await res.text());
  }
}

// Mark the user's messages as read ("Read" under their message), using the
// markAsReadToken LINE puts on each incoming message event.
async function markAsRead(markAsReadToken) {
  if (!markAsReadToken) return;
  const res = await fetch("https://api.line.me/v2/bot/chat/markAsRead", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + TOKEN,
    },
    body: JSON.stringify({ markAsReadToken }),
  });
  if (!res.ok) {
    console.error("LINE markAsRead failed:", res.status, await res.text());
  }
}

// Push to every friend of the bot. `retryKey` (a UUID) makes LINE drop a repeat of the same
// broadcast for 24 h: it answers 409 instead of sending twice.
// Returns "sent", "duplicate" or "failed".
async function broadcast(messages, retryKey) {
  const res = await fetch("https://api.line.me/v2/bot/message/broadcast", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + TOKEN,
      ...(retryKey && { "X-Line-Retry-Key": retryKey }),
    },
    body: JSON.stringify({ messages }),
  });
  if (res.ok) return "sent";
  if (res.status === 409) return "duplicate";
  console.error("LINE broadcast failed:", res.status, await res.text());
  return "failed";
}

// Flex "rich message" with the three menu buttons.
// Message actions make the user "type" the label, so handleText below picks it up.
function menuMessage(title) {
  const dashboardAction = DASHBOARD_URL
    ? { type: "uri", label: "View dashboard", uri: DASHBOARD_URL }
    : { type: "message", label: "View dashboard", text: "View dashboard" };

  return {
    type: "flex",
    altText: title,
    contents: {
      type: "bubble",
      body: {
        type: "box",
        layout: "vertical",
        contents: [{ type: "text", text: title, wrap: true, weight: "bold" }],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          { type: "button", style: "primary", action: { type: "message", label: "AIR status", text: "AIR status" } },
          { type: "button", style: "secondary", action: { type: "message", label: "1st zone", text: "1st zone" } },
          { type: "button", style: "link", action: dashboardAction },
        ],
      },
    },
  };
}

// ---- Live sensor cards ----

// Same colours as the dashboard's Good / Fair / Poor ratings (ForecastIcon).
const LABEL_COLOR = { GOOD: "#009951", FAIR: "#BF6A02", POOR: "#C00F0C" };
const NO_DATA = [{ type: "text", text: "Sensor data is unavailable right now. Please try again in a moment." }];

function timeAgo(ts) {
  const at = new Date(ts).toLocaleString("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const min = Math.round((Date.now() - ts) / 60000);
  const ago = min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
  return `Updated ${at} (${ago})`;
}

const row = (name, value) => ({
  type: "box",
  layout: "horizontal",
  contents: [
    { type: "text", text: name, size: "sm", color: "#777777", flex: 3 },
    { type: "text", text: String(value), size: "sm", color: "#333333", align: "end", flex: 4, wrap: true },
  ],
});

/** A bubble: title, a big score with its GOOD/FAIR/POOR label, rows of readings, update time. */
function readingCard({ title, subtitle, score, label, rows, updatedAt }) {
  const color = LABEL_COLOR[label] || "#474747";
  return {
    type: "flex",
    altText: `${title}: ${score}/100 ${label}`,
    contents: {
      type: "bubble",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        contents: [
          { type: "text", text: title, weight: "bold", size: "lg", wrap: true },
          ...(subtitle ? [{ type: "text", text: subtitle, size: "sm", color: "#777777", wrap: true }] : []),
          {
            type: "box",
            layout: "baseline",
            spacing: "sm",
            contents: [
              { type: "text", text: String(score), size: "3xl", weight: "bold", color, flex: 0 },
              { type: "text", text: `/100  ${label}`, size: "sm", color, flex: 0 },
            ],
          },
          { type: "separator" },
          { type: "box", layout: "vertical", spacing: "sm", contents: rows },
          { type: "text", text: timeAgo(updatedAt), size: "xxs", color: "#999999", wrap: true },
        ],
      },
    },
  };
}

// "AIR status": building-wide air (PM2.5, gas) per location, plus each live zone's score.
async function airStatus() {
  const locations = summarize(await getZones());
  if (locations.length === 0) return NO_DATA;

  return locations.map((loc) =>
    readingCard({
      title: loc.location,
      subtitle: "Air status",
      score: loc.score,
      label: loc.label,
      rows: [
        row("PM2.5", `${loc.pm25} µg/m³`),
        row("Hazardous gas", loc.gas === null ? "Warming up" : loc.gas),
        ...loc.zones.map((z) =>
          row(z.description ? `${z.zone} · ${z.description}` : z.zone, `${z.score} ${z.label}`)
        ),
      ],
      updatedAt: loc.updatedAt,
    })
  );
}

/** The zone with the highest score right now (the first one on a tie). */
const bestScore = (zones) => zones.reduce((best, z) => (!best || z.score > best.score ? z : best), null);

/** The zone on a given floor, e.g. "1st floor". */
const onFloor = (description) => (zones) => zones.find((z) => z.description === description);

// One zone's full reading: `pick` chooses it from the live zones, `heading` is shown above its floor.
async function zoneStatus(pick, heading) {
  const zone = pick(await getZones());
  if (!zone) return NO_DATA;

  const subtitle = [heading, zone.description].filter(Boolean).join(" · ");
  return [
    readingCard({
      title: `${zone.location} · ${zone.zone}`,
      subtitle,
      score: zone.score,
      label: zone.label,
      rows: [
        row("Temperature", `${zone.temperature} °C`),
        row("Humidity", `${zone.humidity}% RH`),
        row("Noise", zone.noise),
        row("Light", zone.light),
        row("PM2.5", `${zone.pm25} µg/m³`),
        row("Hazardous gas", zone.gasWarm ? zone.gasIdx : "Warming up"),
      ],
      updatedAt: zone.updatedAt,
    }),
  ];
}

// ---- Scheduled report: best places and zones (also on demand: "report") ----

const REPORT_TOP = 3;

const bangkokTime = (ts, opts) => new Date(ts).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", ...opts });

const rankRow = (rank, name, score, label) => ({
  type: "box",
  layout: "horizontal",
  spacing: "sm",
  contents: [
    { type: "text", text: `${rank}.`, size: "sm", color: "#777777", flex: 0 },
    { type: "text", text: name, size: "sm", color: "#333333", flex: 5, wrap: true },
    { type: "text", text: `${score} ${label}`, size: "sm", weight: "bold", color: LABEL_COLOR[label] || "#474747", align: "end", flex: 2 },
  ],
});

const section = (title, rows) => ({
  type: "box",
  layout: "vertical",
  spacing: "sm",
  contents: [{ type: "text", text: title, weight: "bold", size: "md", color: "#474747" }, ...rows],
});

/** Places and zones, best first: by AWS label, then by score (live data only). */
async function reportMessages(now = Date.now()) {
  const zones = await getZones();
  if (zones.length === 0) return null;

  const places = summarize(zones)
    .map((loc) => ({ name: loc.location, score: loc.score, label: loc.label }))
    .sort(byRating)
    .slice(0, REPORT_TOP);
  const bestZones = [...zones].sort(byRating).slice(0, REPORT_TOP);

  const time = bangkokTime(now, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const top = bestZones[0];
  return [
    {
      type: "flex",
      altText: `Air report ${time}: best zone ${top.location} ${top.zone} (${top.score} ${top.label})`,
      contents: {
        type: "bubble",
        body: {
          type: "box",
          layout: "vertical",
          spacing: "lg",
          contents: [
            {
              type: "box",
              layout: "vertical",
              contents: [
                { type: "text", text: "Air report", weight: "bold", size: "xl" },
                { type: "text", text: time, size: "sm", color: "#777777" },
              ],
            },
            { type: "separator" },
            section("Best places", places.map((p, i) => rankRow(i + 1, p.name, p.score, p.label))),
            section(
              "Best zones",
              bestZones.map((z, i) =>
                rankRow(i + 1, `${z.location} · ${z.zone}${z.description ? ` (${z.description})` : ""}`, z.score, z.label)
              )
            ),
            { type: "text", text: timeAgo(Math.max(...zones.map((z) => z.updatedAt))), size: "xxs", color: "#999999", wrap: true },
          ],
        },
      },
    },
  ];
}

/** Same date + Bangkok hour → same UUID, so a repeated cron run in that hour isn't sent twice. */
function reportRetryKey(now = Date.now()) {
  const slot = bangkokTime(now, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false });
  const h = crypto.createHash("sha256").update(`air-report|${slot}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Broadcast the report. Skips sending (no quota used) when there is no live data. */
async function sendReport(now = Date.now()) {
  const messages = await reportMessages(now);
  if (!messages) return "no-data";
  return broadcast(messages, reportRetryKey(now));
}

// Every command and the names that trigger it (case doesn't matter). The help message is built
// from this list, so a command added here is always listed there too.
const COMMANDS = [
  {
    names: ["hi", "hello", "hey", "menu", "สวัสดี", "หวัดดี", "เมนู"],
    help: "show the menu",
    run: () => [menuMessage("สวัสดีสมาชิกแห่งจักพรรดิกุ้งที่ 1\nวันนี้ข้าสามารถช่วยอะไรเจ้าได้หรือไม่")],
  },
  {
    names: ["help", "commands", "ช่วย", "ช่วยเหลือ", "คำสั่ง"],
    help: "list every command",
    run: () => [{ type: "text", text: helpText() }, menuMessage("เลือกเมนูด้านล่างได้เลย")],
  },
  {
    names: ["air status", "air", "air quality", "อากาศ", "คุณภาพอากาศ", "สถานะอากาศ"],
    help: "air at each location",
    run: () => airStatus(),
  },
  {
    names: ["1st zone", "zone 1", "best zone", "โซน 1"],
    help: "every reading of the zone with the best score",
    run: () => zoneStatus(bestScore, "Best score"),
  },
  {
    names: ["zone a", "1st floor", "first floor", "โซน a", "ชั้น 1", "ชั้นหนึ่ง"],
    help: "every reading on the 1st floor",
    run: () => zoneStatus(onFloor("1st floor")),
  },
  {
    names: ["report", "best", "รายงาน", "ดีที่สุด"],
    help: "best places and zones",
    run: async () => (await reportMessages()) || NO_DATA,
  },
  {
    names: ["dashboard", "view dashboard", "dash", "web", "website", "link", "แดชบอร์ด", "แดชบอด", "แดชบอท", "เว็บ", "ลิงก์", "ลิ้งค์"],
    help: "link to the web dashboard",
    run: () => [{ type: "text", text: `Dashboard: ${DASHBOARD_URL}` }],
  },
  {
    names: ["status", "สถานะ"],
    help: "check the bot is running",
    run: () => [{ type: "text", text: "All systems OK" }],
  },
];

// Commands followed by a value, e.g. "temp 30".
const ARG_COMMANDS = [
  {
    names: ["temp", "อุณหภูมิ"],
    usage: "<number>",
    help: "set the temperature threshold",
    run: (arg) => {
      const value = Number(arg);
      if (arg === "" || Number.isNaN(value)) return [{ type: "text", text: "Usage: temp <number>" }];
      return [{ type: "text", text: `Threshold set to ${value}°C` }];
    },
  },
];

const BY_NAME = new Map(COMMANDS.flatMap((c) => c.names.map((n) => [n, c])));

function helpText() {
  const lines = [
    ...COMMANDS.map((c) => `• ${c.names.join(" / ")}\n   ${c.help}`),
    ...ARG_COMMANDS.map((c) => `• ${c.names.map((n) => `${n} ${c.usage}`).join(" / ")}\n   ${c.help}`),
  ];
  return [
    "Commands:",
    ...lines,
    "",
    "A report of the best places and zones is sent daily at 09:00, 12:00 and 16:00.",
  ].join("\n");
}

async function handleText(text) {
  const msg = text.trim().toLowerCase().replace(/\s+/g, " ");

  const command = BY_NAME.get(msg);
  if (command) return command.run();

  for (const c of ARG_COMMANDS) {
    const name = c.names.find((n) => msg === n || msg.startsWith(n + " "));
    if (name) return c.run(msg.slice(name.length).trim());
  }

  // fallback
  const shown = text.length > 50 ? text.slice(0, 50) + "…" : text; // altText max is 400 chars
  return [menuMessage(`Sorry, I don't know "${shown}". Choose an option below.`)];
}

module.exports = { reply, startLoading, markAsRead, handleText, menuMessage, reportMessages, reportRetryKey, sendReport };
