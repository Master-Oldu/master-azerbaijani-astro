import assert from 'node:assert/strict';
import test from 'node:test';
import subscribe, { config, resetRateLimits } from '../netlify/functions/subscribe.js';

const SUCCESS_MESSAGE =
  "Thanks for signing up! If confirmation is needed, you'll receive an email shortly. Please check your spam folder too.";

const ENV = {
  BREVO_API_KEY: 'test-brevo-key',
  BREVO_LIST_ID: '3',
  BREVO_DOI_TEMPLATE_ID: '1',
  BREVO_DOI_REDIRECT_URL: 'https://masterazerbaijani.com/newsletter-confirmed/',
};

function applyEnv(overrides = {}) {
  for (const [key, value] of Object.entries({ ...ENV, ...overrides })) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
}

function makeRequest(body, headers = {}) {
  return new Request('https://masterazerbaijani.com/.netlify/functions/subscribe', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://masterazerbaijani.com',
      host: 'masterazerbaijani.com',
      'x-nf-client-connection-ip': headers.ip || '203.0.113.10',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function mockBrevo({ contactStatus = 404, contact = null, doiStatus = 201, doiOk = true } = {}) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/v3/contacts/doubleOptinConfirmation')) {
      return new Response(doiStatus === 204 ? null : (doiOk ? '' : 'nope'), { status: doiStatus });
    }
    if (String(url).includes('/v3/contacts/')) {
      if (contactStatus === 404) return new Response('missing', { status: 404 });
      return new Response(JSON.stringify(contact), {
        status: contactStatus,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return calls;
}

function captureLogs() {
  const lines = [];
  const original = console.error;
  console.error = (...args) => {
    lines.push(args.map(String).join(' '));
  };
  return {
    lines,
    restore() {
      console.error = original;
    },
  };
}

test.beforeEach(() => {
  applyEnv();
  resetRateLimits();
});

test('valid submission starts Brevo double opt-in and hides list membership', async () => {
  const calls = mockBrevo();
  const response = await subscribe(makeRequest({
    email: 'Learner@Example.com',
    learnerType: 'Heritage learner reconnecting with Azerbaijani',
  }));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.message, SUCCESS_MESSAGE);
  assert.equal(JSON.stringify(body).includes('already'), false);

  const doi = calls.find((call) => call.url.includes('doubleOptinConfirmation'));
  assert.ok(doi);
  const payload = JSON.parse(doi.options.body);
  assert.deepEqual(payload, {
    email: 'learner@example.com',
    includeListIds: [3],
    templateId: 1,
    redirectionUrl: 'https://masterazerbaijani.com/newsletter-confirmed/',
    attributes: { LEARNER_TYPE: 'Heritage learner reconnecting with Azerbaijani' },
  });
  assert.equal(doi.options.headers['api-key'], 'test-brevo-key');
});

test('optional learner type can be omitted', async () => {
  const calls = mockBrevo({ doiStatus: 204 });
  const response = await subscribe(makeRequest({ email: 'new@example.com' }));
  assert.equal(response.status, 200);
  const payload = JSON.parse(calls.find((call) => call.url.includes('doubleOptinConfirmation')).options.body);
  assert.equal(payload.attributes, undefined);
});

test('invalid email and learner type are rejected', async () => {
  mockBrevo();
  const badEmail = await subscribe(makeRequest({ email: 'not-an-email' }));
  assert.equal(badEmail.status, 400);

  const badType = await subscribe(makeRequest({
    email: 'ok@example.com',
    learnerType: 'Something else',
  }));
  assert.equal(badType.status, 400);
});

test('honeypot submissions succeed without calling Brevo', async () => {
  const calls = mockBrevo();
  const response = await subscribe(makeRequest({
    email: 'bot@example.com',
    company: 'Acme',
  }));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 0);
});

test('oversized requests are rejected', async () => {
  mockBrevo();
  const response = await subscribe(makeRequest(`{"email":"ok@example.com","pad":"${'x'.repeat(3000)}"}`));
  assert.equal(response.status, 413);
});

test('already subscribed contacts get the same success response and no DOI write', async () => {
  const calls = mockBrevo({
    contactStatus: 200,
    contact: { email: 'member@example.com', emailBlacklisted: false, listIds: [3], listUnsubscribed: [] },
  });
  const response = await subscribe(makeRequest({ email: 'member@example.com' }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.message, SUCCESS_MESSAGE);
  assert.equal(calls.some((call) => call.url.includes('doubleOptinConfirmation')), false);
});

test('unsubscribed contacts are not rewritten or unblocked', async () => {
  const calls = mockBrevo({
    contactStatus: 200,
    contact: { email: 'left@example.com', emailBlacklisted: true, listIds: [], listUnsubscribed: [3] },
  });
  const response = await subscribe(makeRequest({ email: 'left@example.com' }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.message, SUCCESS_MESSAGE);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.includes('/v3/contacts/left%40example.com'), true);
  assert.equal(calls.some((call) => call.options.method === 'PUT' || call.options.method === 'DELETE'), false);
});

test('Brevo API failures return a generic error', async () => {
  mockBrevo({ doiStatus: 500, doiOk: false });
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({
      email: 'fail@example.com',
      learnerType: 'Heritage learner reconnecting with Azerbaijani',
    }));
    const body = await response.json();
    assert.equal(response.status, 502);
    assert.equal(body.ok, false);
    assert.equal(JSON.stringify(body).includes('test-brevo-key'), false);
    assert.equal(logs.lines.length, 1);
    const entry = JSON.parse(logs.lines[0]);
    assert.deepEqual(entry, {
      event: 'subscribe_failed',
      stage: 'doi_confirmation',
      brevoStatus: 500,
      brevoCode: null,
    });
    assert.equal(logs.lines[0].includes('fail@example.com'), false);
    assert.equal(logs.lines[0].includes('test-brevo-key'), false);
    assert.equal(logs.lines[0].includes('Heritage learner'), false);
    assert.equal(logs.lines[0].includes('nope'), false);
  } finally {
    logs.restore();
  }
});

test('contact lookup failures log a sanitized Brevo code', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    code: 'permission_denied',
    message: 'Access denied for learner@example.com',
  }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'learner@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(logs.lines[0]);
    assert.equal(entry.stage, 'contact_lookup');
    assert.equal(entry.brevoStatus, 401);
    assert.equal(entry.brevoCode, 'permission_denied');
    assert.equal(logs.lines[0].includes('learner@example.com'), false);
    assert.equal(logs.lines[0].includes('Access denied'), false);
  } finally {
    logs.restore();
  }
});

test('unsafe Brevo error codes are omitted from logs', async () => {
  mockBrevo({ doiStatus: 400, doiOk: false });
  globalThis.fetch = async (url) => {
    if (String(url).includes('/v3/contacts/doubleOptinConfirmation')) {
      return new Response(JSON.stringify({
        code: 'bad code for fail@example.com',
        message: 'raw brevo body',
      }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
    return new Response('missing', { status: 404 });
  };
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(logs.lines[0]);
    assert.equal(entry.brevoCode, null);
    assert.equal(logs.lines[0].includes('fail@example.com'), false);
    assert.equal(logs.lines[0].includes('raw brevo body'), false);
  } finally {
    logs.restore();
  }
});

test('rate limiting blocks repeated submissions from the same IP', async () => {
  mockBrevo();
  for (let i = 0; i < 5; i += 1) {
    const response = await subscribe(makeRequest({ email: `user${i}@example.com` }, { ip: '198.51.100.20' }));
    assert.equal(response.status, 200);
  }
  const blocked = await subscribe(makeRequest({ email: 'user5@example.com' }, { ip: '198.51.100.20' }));
  assert.equal(blocked.status, 429);
});

test('exports a free-plan Netlify rate limit on the existing function path', () => {
  assert.equal(config.path, '/.netlify/functions/subscribe');
  assert.deepEqual(config.rateLimit, {
    windowLimit: 5,
    windowSize: 180,
    aggregateBy: ['ip', 'domain'],
  });
});

test('missing Brevo configuration fails closed', async () => {
  applyEnv({ BREVO_API_KEY: null, BREVO_DOI_TEMPLATE_ID: null });
  mockBrevo();
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'ok@example.com' }));
    assert.equal(response.status, 503);
    const entry = JSON.parse(logs.lines[0]);
    assert.equal(entry.stage, 'config');
    assert.deepEqual(entry.missingEnv, ['BREVO_API_KEY', 'BREVO_DOI_TEMPLATE_ID']);
    assert.equal(logs.lines[0].includes('ok@example.com'), false);
  } finally {
    logs.restore();
  }
});
