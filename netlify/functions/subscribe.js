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

const DOCUMENTED_BREVO_CODES = new Set([
  'invalid_parameter',
  'missing_parameter',
  'out_of_range',
  'campaign_processing',
  'campaign_sent',
  'document_not_found',
  'not_enough_credits',
  'permission_denied',
  'duplicate_parameter',
  'duplicate_request',
  'method_not_allowed',
  'unauthorized',
  'account_under_validation',
  'not_acceptable',
  'bad_request',
  'unprocessable_entity',
  'Domain does not exist',
  'Contact email not found',
  'Attribute not found',
  'Category id not found',
  'Invalid parameters passed',
  'Record(s) for identifier not found',
  'Returned when query params are invalid',
  'Returned when invalid data posted',
  'Feed not found',
  'Campaign ID not found',
  'api-key not found',
  'DMARC policy requires domain authentication',
  'DNS records not properly configured',
  'Invalid OTP code provided',
  'OTP code has expired',
  'Domain already exists in your account',
  'The sum of all IP weights must equal 100',
  'Authentication failed',
  'Insufficient credits',
  'Request already processed',
]);

const SNAKE_CASE_BREVO_CODE = /^[a-z][a-z0-9_]{0,63}$/;

export const DIAGNOSTIC_CATEGORIES = [
  'missing_config',
  'invalid_api_key',
  'insufficient_contacts_permission',
  'insufficient_transactional_email_permission',
  'smtp_or_transactional_activation',
  'invalid_doi_template',
  'invalid_contact_list',
  'invalid_redirect_url',
  'invalid_contact_attributes',
  'rate_limited',
  'network_or_upstream_failure',
  'unrecognized_upstream_error',
];

function sanitizeBrevoCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim();
  if (!code || code.length > 64 || code.includes('@') || /https?:/i.test(code)) return null;
  if (DOCUMENTED_BREVO_CODES.has(code)) return code;
  if (SNAKE_CASE_BREVO_CODE.test(code)) return code;
  return null;
}

function classifyMessage(message) {
  const text = message.slice(0, 500).toLowerCase();

  if (/access denied for resource\s+"?transactional[_ ]?email"?/.test(text) || /transactional email.{0,40}permission/.test(text)) {
    return 'insufficient_transactional_email_permission';
  }
  if (/access denied for resource\s+"?contacts"?/.test(text) || /\bcontacts\b.{0,40}permission/.test(text)) {
    return 'insufficient_contacts_permission';
  }
  if (
    /smtp account needs to be activated/.test(text) ||
    /transactional email.{0,40}activat/.test(text) ||
    /smtp.{0,40}activat/.test(text) ||
    /dmarc policy requires domain authentication/.test(text) ||
    /dns records not properly configured/.test(text)
  ) {
    return 'smtp_or_transactional_activation';
  }
  if (/active doi template/.test(text) || /doi template/.test(text) || /\btemplateid\b/.test(text) || /template id/.test(text)) {
    return 'invalid_doi_template';
  }
  if (/\bincludelistids\b/.test(text) || /list ids?/.test(text) || /list id is not valid/.test(text)) {
    return 'invalid_contact_list';
  }
  if (/\bredirectionurl\b/.test(text) || /redirection url/.test(text) || /redirect url/.test(text)) {
    return 'invalid_redirect_url';
  }
  if (
    /attribute not found/.test(text) ||
    /learner_type/.test(text) ||
    /invalid attribute/.test(text) ||
    /attribute value/.test(text) ||
    /\battributes\b/.test(text)
  ) {
    return 'invalid_contact_attributes';
  }
  if (
    /api[- ]?key not found/.test(text) ||
    /invalid api[- ]?key/.test(text) ||
    /key not found/.test(text) ||
    /authentication failed/.test(text)
  ) {
    return 'invalid_api_key';
  }
  return null;
}

function classifyBrevoFailure({ stage, brevoStatus = null, brevoCode = null, message = '', network = false }) {
  if (network) return 'network_or_upstream_failure';
  if (brevoStatus === 429) return 'rate_limited';
  if (typeof brevoStatus === 'number' && brevoStatus >= 500) return 'network_or_upstream_failure';

  const fromMessage = typeof message === 'string' && message ? classifyMessage(message) : null;
  if (fromMessage) return fromMessage;

  if (brevoCode === 'Attribute not found') return 'invalid_contact_attributes';
  if (
    brevoCode === 'DMARC policy requires domain authentication' ||
    brevoCode === 'DNS records not properly configured' ||
    brevoCode === 'Domain does not exist'
  ) {
    return 'smtp_or_transactional_activation';
  }
  if (brevoCode === 'permission_denied' || brevoStatus === 403) {
    if (stage === 'contact_lookup') return 'insufficient_contacts_permission';
    return 'unrecognized_upstream_error';
  }
  if (brevoCode === 'api-key not found' || brevoCode === 'Authentication failed' || brevoCode === 'unauthorized') {
    return 'invalid_api_key';
  }
  if (brevoStatus === 401) return 'invalid_api_key';

  return 'unrecognized_upstream_error';
}

async function readBrevoError(response) {
  try {
    const data = await response.clone().json();
    return {
      brevoCode: sanitizeBrevoCode(data?.code),
      message: typeof data?.message === 'string' ? data.message : '',
    };
  } catch {
    return { brevoCode: null, message: '' };
  }
}

function logSubscribeFailure({
  stage,
  brevoStatus = null,
  brevoCode = null,
  category = 'unrecognized_upstream_error',
  missingEnv = null,
}) {
  const entry = {
    event: 'subscribe_failed',
    stage,
    brevoStatus,
    brevoCode,
    category,
  };
  if (Array.isArray(missingEnv) && missingEnv.length > 0) {
    entry.missingEnv = missingEnv;
  }
  console.error(JSON.stringify(entry));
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
  const missingEnv = [];

  if (!apiKey) missingEnv.push('BREVO_API_KEY');
  if (!Number.isInteger(listId) || listId <= 0) missingEnv.push('BREVO_LIST_ID');
  if (!Number.isInteger(templateId) || templateId <= 0) missingEnv.push('BREVO_DOI_TEMPLATE_ID');

  try {
    const parsed = new URL(redirectUrl);
    if (parsed.protocol !== 'https:') missingEnv.push('BREVO_DOI_REDIRECT_URL');
  } catch {
    missingEnv.push('BREVO_DOI_REDIRECT_URL');
  }

  if (missingEnv.length > 0) return { missingEnv };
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
  if (response.status === 404) return { contact: null };
  if (!response.ok) {
    const error = await readBrevoError(response);
    return {
      failed: true,
      brevoStatus: response.status,
      brevoCode: error.brevoCode,
      category: classifyBrevoFailure({
        stage: 'contact_lookup',
        brevoStatus: response.status,
        brevoCode: error.brevoCode,
        message: error.message,
      }),
    };
  }
  try {
    return { contact: await response.json() };
  } catch {
    return {
      failed: true,
      brevoStatus: response.status,
      brevoCode: null,
      category: 'unrecognized_upstream_error',
    };
  }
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
  if (config.missingEnv) {
    logSubscribeFailure({ stage: 'config', category: 'missing_config', missingEnv: config.missingEnv });
    return json(503, { ok: false, message: 'Unable to complete your subscription right now. Please try again later.' });
  }

  let existing;
  try {
    const lookup = await getExistingContact(email, config.apiKey);
    if (lookup.failed) {
      logSubscribeFailure({
        stage: 'contact_lookup',
        brevoStatus: lookup.brevoStatus,
        brevoCode: lookup.brevoCode,
        category: lookup.category,
      });
      return genericError(502);
    }
    existing = lookup.contact;
  } catch {
    logSubscribeFailure({
      stage: 'contact_lookup',
      category: classifyBrevoFailure({ stage: 'contact_lookup', network: true }),
    });
    return genericError(502);
  }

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

  try {
    const doiResponse = await brevoFetch(BREVO_DOI_URL, config.apiKey, {
      method: 'POST',
      body: JSON.stringify(body),
    });

    if (doiResponse.status === 201 || doiResponse.status === 204) {
      return json(200, SUCCESS_BODY);
    }

    const error = await readBrevoError(doiResponse);
    logSubscribeFailure({
      stage: 'doi_confirmation',
      brevoStatus: doiResponse.status,
      brevoCode: error.brevoCode,
      category: classifyBrevoFailure({
        stage: 'doi_confirmation',
        brevoStatus: doiResponse.status,
        brevoCode: error.brevoCode,
        message: error.message,
      }),
    });
    return genericError(502);
  } catch {
    logSubscribeFailure({
      stage: 'doi_confirmation',
      category: classifyBrevoFailure({ stage: 'doi_confirmation', network: true }),
    });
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
