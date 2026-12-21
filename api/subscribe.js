import { storeConfigured } from '../src/config.js';
import { saveSubscriber } from '../src/store.js';
import { sendSubscriberEmails } from '../src/mail.js';
import { resultPage } from '../src/contact.js';
import { parseBody, wantsJson, clientIp, reply } from '../src/http.js';
import { issueToken, checkToken } from '../src/formtoken.js';

/* POST /api/subscribe — newsletter ("Fifth") sign-ups, stored in the database.
 *
 * JSON for the page's fetch; a plain result page for a browser posting the
 * footer form without JavaScript.
 *
 * GET /api/subscribe hands the page a signed, time-stamped token (see
 * src/formtoken.js). A sign-up without a valid one — a bot posting straight
 * here, or a no-JavaScript post — is stored flagged as spam and answered like
 * anyone else, so nobody gets emailed at a stranger's address.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const page = (heading, body) =>
  resultPage({ title: heading, heading, body, action: '<a href="/">Back to True Mettle</a>' });

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(200).send(JSON.stringify({ token: issueToken() }));
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).send('Method not allowed');
    return;
  }

  const json = wantsJson(req);

  if (!storeConfigured) {
    console.error('[subscribe] refused: no DATABASE_URL configured');
    const message = 'Sign-ups aren’t connected yet. Please try again shortly.';
    return reply(res, json, 503, {
      payload: { ok: false, message },
      html: page('Not signed up', message)
    });
  }

  let values;
  try {
    values = await parseBody(req);
  } catch (error) {
    return reply(res, json, error.statusCode || 400, {
      payload: { ok: false, message: 'Bad request.' },
      html: page('Not signed up', 'Bad request.')
    });
  }

  const email = (typeof values.email === 'string' ? values.email.trim() : '').slice(0, 200);
  if (!EMAIL.test(email)) {
    const message = 'That email address doesn’t look right.';
    return reply(res, json, 422, {
      payload: { ok: false, message },
      html: page('Not signed up', `${message} Press back and try again.`)
    });
  }

  // A filled honeypot, or no valid form token, is stored flagged and
  // answered like anyone else.
  const honeypot = typeof values.company_website === 'string' && values.company_website.trim() !== '';
  const token = checkToken(values.form_token);
  const spam = honeypot || token !== 'ok';
  if (spam) {
    console.warn(`[subscribe] flagged as spam (${honeypot ? 'honeypot' : `token ${token}`}) from ${clientIp(req) || 'unknown ip'}`);
  }

  try {
    const result = await saveSubscriber({
      email,
      spam,
      ip: clientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 300)
    });
    if (result.rateLimited) {
      const message = 'That’s a few sign-ups in a short space of time — try again later.';
      return reply(res, json, 429, {
        payload: { ok: false, message },
        html: page('Not signed up', message)
      });
    }
    // Only the first sign-up gets the welcome; spam gets nothing.
    if (result.isNew && !spam) await sendSubscriberEmails(email);
  } catch (error) {
    console.error('[subscribe] could not store sign-up:', error);
    const message = 'Something went wrong at our end. Please try again.';
    return reply(res, json, 500, {
      payload: { ok: false, message },
      html: page('Not signed up', message)
    });
  }

  return reply(res, json, 200, {
    payload: { ok: true },
    html: page('You’re in.', 'The next essay will land in your inbox.')
  });
}
