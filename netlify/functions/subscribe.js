const BREVO_DOI_URL = 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation';
const BREVO_CONTACT_URL = 'https://api.brevo.com/v3/contacts';
const MAX_BODY_BYTES = 2048;
const MAX_EMAIL_LENGTH = 254;
const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_REQUESTS = 5;
const EMAIL_WINDOW_MS = 60 * 60 * 1000;
const EMAIL_MAX_REQUESTS = 3;

export const LEARNER_TYPES = [
  'Heritage learner reconnecting with Azerbaijani',
  'Parent looking for an app to teach Azerbaijani to my child(ren)',
  'Beginner learning Azerbaijani for travel',
  'Spouse/partner/family member/friend of an Azerbaijani speaker',
  'Language enthusiast/polyglot interested in Azerbaijani',
  'Student or professional learning Azerbaijani',
  'Current Master Azerbaijani app user',
];

const SUCCESS_MESSAGE =
  "Thanks for signing up! If confirmation is needed, you'll receive an email shortly. Please check your spam folder too.";

const SUCCESS_BODY = {
  ok: true,
  message: SUCCESS_MESSAGE,
};

const ipHits = new Map();
const emailHits = new Map();

export function resetRateLimits() {
  ipHits.clear();
  emailHits.clear();
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function genericError(status = 502) {
  return json(status, {
    ok: false,
    message: 'Unable to complete your subscription right now. Please try again later.',
  });
}

function pruneHits(store, key, windowMs, now) {
  const recent = (store.get(key) || []).filter((stamp) => now - stamp < windowMs);
  store.set(key, recent);
  return recent;
}

function isRateLimited(store, key, windowMs, max, now) {
  const recent = pruneHits(store, key, windowMs, now);
  if (recent.length >= max) return true;
  recent.push(now);
  store.set(key, recent);
  return false;
}

function clientIp(req) {
  return (
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function requestOriginAllowed(req) {
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const host = req.headers.get('host');
  if (!host) return false;

  const allowed = new Set([`https://${host}`, `http://${host}`]);
  if (origin) return allowed.has(origin);

  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }

  return false;
}

function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  const value = email.trim();
  if (!value || value.length > MAX_EMAIL_LENGTH) return false;
  if (value.includes('..') || value.startsWith('.') || value.endsWith('.')) return false;
  return /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(value);
}

function readConfig() {
  const apiKey = process.env.BREVO_API_KEY;
  const listId = Number(process.env.BREVO_LIST_ID);
  const templateId = Number(process.env.BREVO_DOI_TEMPLATE_ID);
  const redirectUrl = process.env.BREVO_DOI_REDIRECT_URL;

  if (!apiKey || !Number.isInteger(listId) || listId <= 0 || !Number.isInteger(templateId) || templateId <= 0) {
    return null;
  }

  try {
    const parsed = new URL(redirectUrl);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  return { apiKey, listId, templateId, redirectUrl };
}

async function brevoFetch(url, apiKey, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      accept: 'application/json',
      'api-key': apiKey,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
}

async function getExistingContact(email, apiKey) {
  const response = await brevoFetch(`${BREVO_CONTACT_URL}/${encodeURIComponent(email)}`, apiKey);
  if (response.status === 404) return null;
  if (!response.ok) {
    const error = new Error('contact_lookup_failed');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function isUnsubscribed(contact, listId) {
  if (!contact) return false;
  if (contact.emailBlacklisted === true) return true;
  return Array.isArray(contact.listUnsubscribed) && contact.listUnsubscribed.includes(listId);
}

function isAlreadySubscribed(contact, listId) {
  if (!contact || isUnsubscribed(contact, listId)) return false;
  return Array.isArray(contact.listIds) && contact.listIds.includes(listId);
}

export default async (req) => {
  if (req.method !== 'POST') {
    return json(405, { ok: false, message: 'Method not allowed.' });
  }

  if (!requestOriginAllowed(req)) {
    return json(403, { ok: false, message: 'Unable to complete your subscription right now. Please try again later.' });
  }

  const contentType = req.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return json(415, { ok: false, message: 'Unable to complete your subscription right now. Please try again later.' });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json(413, { ok: false, message: 'Unable to complete your subscription right now. Please try again later.' });
  }

  let payload;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    return json(400, { ok: false, message: 'Please enter a valid email address.' });
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return json(400, { ok: false, message: 'Please enter a valid email address.' });
  }

  // Bots that fill the hidden field get the same success response and no Brevo call.
  if (typeof payload.company === 'string' && payload.company.trim() !== '') {
    return json(200, SUCCESS_BODY);
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!isValidEmail(email)) {
    return json(400, { ok: false, message: 'Please enter a valid email address.' });
  }

  const learnerType = typeof payload.learnerType === 'string' ? payload.learnerType.trim() : '';
  if (learnerType && !LEARNER_TYPES.includes(learnerType)) {
    return json(400, { ok: false, message: 'Please choose a valid option from the list.' });
  }

  const now = Date.now();
  if (
    isRateLimited(ipHits, clientIp(req), IP_WINDOW_MS, IP_MAX_REQUESTS, now) ||
    isRateLimited(emailHits, email, EMAIL_WINDOW_MS, EMAIL_MAX_REQUESTS, now)
  ) {
    return json(429, { ok: false, message: 'Please wait a few minutes before trying again.' });
  }

  const config = readConfig();
  if (!config) {
    return json(503, { ok: false, message: 'Unable to complete your subscription right now. Please try again later.' });
  }

  try {
    const existing = await getExistingContact(email, config.apiKey);

    // Never unblock or rewrite an unsubscribed contact, and never reveal that the address exists.
    if (isUnsubscribed(existing, config.listId) || isAlreadySubscribed(existing, config.listId)) {
      return json(200, SUCCESS_BODY);
    }

    const body = {
      email,
      includeListIds: [config.listId],
      templateId: config.templateId,
      redirectionUrl: config.redirectUrl,
    };
    if (learnerType) {
      body.attributes = { LEARNER_TYPE: learnerType };
    }

    const doiResponse = await brevoFetch(BREVO_DOI_URL, config.apiKey, {
      method: 'POST',
      body: JSON.stringify(body),
    });

    if (doiResponse.status === 201 || doiResponse.status === 204) {
      return json(200, SUCCESS_BODY);
    }

    return genericError(502);
  } catch {
    return genericError(502);
  }
};

// Free-plan code-based rule. Path must stay on the existing function URL
// because a custom path would disable /.netlify/functions/subscribe.
export const config = {
  path: '/.netlify/functions/subscribe',
  rateLimit: {
    windowLimit: 5,
    windowSize: 180,
    aggregateBy: ['ip', 'domain'],
  },
};
