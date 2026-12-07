// Request authentication. Following ChocoHelper, the LINE check needs the RAW request body
// (the route uses express.text), so no JSON parser may run before it.
const crypto = require("crypto");

/** Constant-time compare of two buffers (false when lengths differ). */
const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

/** True if `signature` (x-line-signature) is LINE's HMAC-SHA256 of the raw body. */
function verifyLineSignature(rawBody, signature) {
  const secret = (process.env.LINE_CHANNEL_SECRET || "").trim();
  if (!secret || !signature) return false; // no secret set → reject everything
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  return safeEqual(Buffer.from(signature, "base64"), expected);
}

/**
 * True if the request carries "Authorization: Bearer <CRON_SECRET>". Vercel Cron sends that
 * header automatically once CRON_SECRET is set on the project.
 */
function verifyCronSecret(authorization) {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret || !authorization) return false; // no secret set → endpoint stays closed
  return safeEqual(Buffer.from(authorization), Buffer.from(`Bearer ${secret}`));
}

module.exports = { verifyLineSignature, verifyCronSecret };
