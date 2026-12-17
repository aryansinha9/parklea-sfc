// Newsletter signup handler.
// Wires up every form marked with data-newsletter — the footer signup on every
// page and the larger signup band on the homepage — so they POST to our own
// /api/subscribe function, which hands the address to Brevo. Brevo then emails
// a confirmation link; nobody is added to the list until they click it.

const ENDPOINT = '/api/subscribe';
const loadedAt = Date.now();

const MESSAGES = {
  sending: 'Sending…',
  ok: 'Nearly there — check your inbox and click the link to confirm your subscription.',
  invalid: 'That email address doesn\'t look right. Please check it and try again.',
  fail: 'Something went wrong signing you up. Please try again in a moment.',
};

const labelNode = (btn) => btn.querySelector('span:not(.btn-arrow)') || btn;

// The footer form has no room for a status line, so it reports through its
// button (data-status="button"); the homepage band shows a message underneath.
function setStatus(form, state, text) {
  if (form.dataset.status === 'button') return;
  let el = form.querySelector('.form-status');
  if (!el) {
    el = document.createElement('div');
    el.className = 'form-status';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    form.appendChild(el);
  }
  el.textContent = text;
  el.className = `form-status${state ? ` is-${state}` : ''}${text ? ' is-shown' : ''}`;
}

function flashButton(btn, label, original, text) {
  label.textContent = text;
  btn.classList.add('is-flashed');
  setTimeout(() => {
    label.textContent = original;
    btn.classList.remove('is-flashed');
    btn.disabled = false;
  }, 3500);
}

async function submit(form) {
  const btn = form.querySelector('button[type="submit"], button:not([type])');
  const label = btn ? labelNode(btn) : null;
  const original = label ? label.textContent : '';
  if (btn) { btn.disabled = true; label.textContent = MESSAGES.sending; }
  setStatus(form, 'pending', MESSAGES.sending);

  const data = Object.fromEntries(new FormData(form).entries());
  const body = {
    email: data.email || '',
    firstName: data.firstName || '',
    botcheck: data.botcheck ? '1' : '',
    elapsed: Date.now() - loadedAt,
  };

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      const err = new Error([json.error || `HTTP ${res.status}`, json.brevoMessage].filter(Boolean).join(': '));
      err.code = json.error;
      throw err;
    }
    form.reset();
    setStatus(form, 'ok', MESSAGES.ok);
    if (btn) flashButton(btn, label, original, 'Check your inbox');
  } catch (err) {
    console.error('[newsletter] signup failed:', err);
    // Only our own format check means the visitor typed something wrong; a
    // Brevo rejection is almost always a setup problem on the club's side.
    const invalid = err.code === 'invalid_email';
    setStatus(form, 'error', invalid ? MESSAGES.invalid : MESSAGES.fail);
    if (btn) flashButton(btn, label, original, 'Try again');
  }
}

document.querySelectorAll('form[data-newsletter]').forEach((form) => {
  form.setAttribute('novalidate', '');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    submit(form);
  });
});

// Brevo's confirmation link sends people back to /?subscribed=1#newsletter.
const params = new URLSearchParams(window.location.search);
if (params.get('subscribed') === '1') {
  const band = document.getElementById('newsletter');
  const form = band && band.querySelector('form[data-newsletter]');
  if (form) setStatus(form, 'ok', 'You\'re subscribed — welcome to the Parklea SFC mailing list!');
}
