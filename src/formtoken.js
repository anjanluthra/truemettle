import crypto from 'node:crypto';

/* A short-lived, signed "this form was really loaded" token for the Fifth
 * sign-up. The page asks for one only once a person interacts with the field,
 * and sends it back with the email. A bot posting straight to /api/subscribe
 * has none; one replaying an old token, or submitting the instant the token
 * was issued, fails the age check. A token is `<issuedAtMs>.<hmac>`.
 *
 * The key comes from SIGNUP_SECRET, or else from a secret the project already
 * has, so nothing new has to be configured for this to work.
 */

const MIN_AGE_MS = 2500;
const MAX_AGE_MS = 24 * 60 * 60_000;

const key = () => {
  const base =
    process.env.SIGNUP_SECRET ||
    process.env.ADMIN_PASSWORD ||
    process.env.RESEND_API_KEY ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.TIDB_URL ||
    process.env.TIDB_PASSWORD ||
    '';
  return crypto.createHash('sha256').update(`truemettle-signup:${base}`).digest();
};

const mac = (issuedAt) =>
  crypto.createHmac('sha256', key()).update(`subscribe:${issuedAt}`).digest('base64url');

export function issueToken(now = Date.now()) {
  return `${now}.${mac(now)}`;
}

/** 'ok', or why the token was refused: missing, bad, early or expired. */
export function checkToken(token, now = Date.now()) {
  if (typeof token !== 'string' || !token) return 'missing';
  const [stamp, signature = ''] = token.split('.');
  const issuedAt = Number(stamp);
  if (!/^\d{10,16}$/.test(stamp) || !Number.isFinite(issuedAt)) return 'bad';

  const expected = Buffer.from(mac(issuedAt));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return 'bad';

  const age = now - issuedAt;
  if (age < MIN_AGE_MS) return 'early';
  if (age > MAX_AGE_MS) return 'expired';
  return 'ok';
}
