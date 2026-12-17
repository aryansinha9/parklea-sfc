// Newsletter signup → Brevo (Vercel serverless function, served at /api/subscribe).
//
// The browser never sees the Brevo API key: the newsletter forms POST here, and
// this function asks Brevo to send its double opt-in email. The subscriber only
// lands on the club's list once they click the link in that email, which is
// both the "confirmation message" and the main spam defence — a bot typing in
// someone else's address can't confirm it.
//
// Configure in Vercel → Project → Settings → Environment Variables (NOT prefixed
// with VITE_, so Vite never bundles them into the public site):
//   BREVO_API_KEY            API key from Brevo → SMTP & API → API Keys
//   BREVO_LIST_ID            numeric id of the "Website signups" list
//   BREVO_DOI_TEMPLATE_ID    numeric id of the double opt-in confirmation template
//   SITE_URL                 optional, e.g. https://www.parkleasfc.com.au
//                            (where the confirm link lands; defaults to this host)

const BREVO_DOI = 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Anything faster than this from page load to submit is a script, not a person.
const MIN_FILL_MS = 1500;

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

function clean(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  const body = readBody(req);
  const email = clean(body.email, 254).toLowerCase();
  const firstName = clean(body.firstName, 60);

  // Honeypot / speed trap: pretend it worked so the bot moves on.
  const elapsed = Number(body.elapsed);
  if (body.botcheck || (Number.isFinite(elapsed) && elapsed < MIN_FILL_MS)) {
    return res.status(200).json({ ok: true });
  }

  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: 'invalid_email' });
  }

  const apiKey = process.env.BREVO_API_KEY;
  const listId = Number(process.env.BREVO_LIST_ID);
  const templateId = Number(process.env.BREVO_DOI_TEMPLATE_ID);
  if (!apiKey || !listId || !templateId) {
    console.error('[subscribe] Brevo env vars missing (BREVO_API_KEY / BREVO_LIST_ID / BREVO_DOI_TEMPLATE_ID)');
    return res.status(503).json({ ok: false, error: 'not_configured' });
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const siteUrl = (process.env.SITE_URL || `https://${host}`).replace(/\/$/, '');

  const payload = {
    email,
    includeListIds: [listId],
    templateId,
    redirectionUrl: `${siteUrl}/?subscribed=1#newsletter`,
  };
  if (firstName) payload.attributes = { FIRSTNAME: firstName };

  try {
    const r = await fetch(BREVO_DOI, {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    // 201 = confirmation email sent, 204 = contact already exists/updated.
    if (r.ok) return res.status(200).json({ ok: true });

    const detail = await r.text().catch(() => '');
    console.error(`[subscribe] Brevo responded ${r.status}: ${detail}`);
    // Pass Brevo's own error code/message back (it never contains the key) so a
    // misconfigured template or sender can be diagnosed from the browser.
    let brevo = {};
    try { brevo = JSON.parse(detail); } catch { /* not JSON */ }
    const status = r.status === 400 ? 400 : 502;
    return res.status(status).json({
      ok: false,
      error: status === 400 ? 'rejected' : 'upstream',
      brevoStatus: r.status,
      brevoCode: typeof brevo.code === 'string' ? brevo.code.slice(0, 60) : undefined,
      brevoMessage: typeof brevo.message === 'string' ? brevo.message.slice(0, 300) : undefined,
    });
  } catch (err) {
    console.error('[subscribe] Brevo request failed:', err);
    return res.status(502).json({ ok: false, error: 'upstream' });
  }
};
