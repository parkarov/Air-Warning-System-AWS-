const express = require("express");
const { reply, startLoading, markAsRead, handleText, sendReport } = require("./Functions/Messages");
const { verifyLineSignature, verifyCronSecret } = require("./Functions/Verify");
const app = express();

const PORT = process.env.PORT || 3000;

app.disable("x-powered-by");

// The LINE signature is computed over the raw body, so /webhook parses it with text() itself;
// there's deliberately no app-wide JSON parser.
const rawBody = express.text({ type: "*/*" });
const bodyString = (req) => (typeof req.body === "string" ? req.body : "");

app.get("/", (req, res) => {
  res.sendStatus(200);
});

app.post("/webhook", rawBody, async (req, res) => {
  // Only LINE knows the channel secret, so a matching signature proves the request is LINE's.
  const body = bodyString(req);
  if (!verifyLineSignature(body, req.get("x-line-signature"))) return res.sendStatus(401);

  let events;
  try {
    // The "Verify" button in the LINE console sends { events: [] } — just return 200
    events = JSON.parse(body).events || [];
  } catch {
    return res.sendStatus(400);
  }

  try {
    // On Vercel the function may be frozen once the response is sent,
    // so finish the reply calls BEFORE responding.
    await Promise.all(
      events
        .filter((event) => event.type === "message" && event.message.type === "text")
        .map(async (event) => {
          // Mark as read + loading animation (loading only works in 1-on-1 chats, not groups/rooms)
          await Promise.all([
            markAsRead(event.message.markAsReadToken),
            event.source.type === "user" && startLoading(event.source.userId),
          ]);
          const messages = await handleText(event.message.text);
          await reply(event.replyToken, messages);
        })
    );
  } catch (err) {
    console.error(err);
  }

  res.sendStatus(200);
});

// Scheduled report of the best places and zones, broadcast to every friend of the bot.
// Vercel Cron calls this (GET) at 09:00, 12:00 and 16:00 Bangkok time — see the UTC schedules in
// vercel.json — with "Authorization: Bearer <CRON_SECRET>". Vercel can occasionally fire a job
// twice; that can't double-send, because the broadcast's retry key is fixed per hour (sendReport).
// Vercel doesn't retry failures, so the status code is only for the logs.
app.get("/cron/report", async (req, res) => {
  if (!verifyCronSecret(req.get("authorization"))) return res.sendStatus(401);
  try {
    const result = await sendReport(); // "sent" | "duplicate" | "no-data" | "failed"
    console.log("[report]", result);
    res.status(result === "failed" ? 502 : 200).json({ result });
  } catch (err) {
    console.error("[report]", err);
    res.sendStatus(500);
  }
});

// Run a local server only when started directly (`node index.js`).
// On Vercel the exported app is used as the serverless handler.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Example app listening at http://localhost:${PORT}`);
  });
}

module.exports = app;
