import assert from 'node:assert/strict';
import test from 'node:test';
import subscribe, { config, DIAGNOSTIC_CATEGORIES, resetRateLimits } from '../netlify/functions/subscribe.js';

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

function jsonResponse(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockBrevoError({ stage = 'doi_confirmation', status, body }) {
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (stage === 'contact_lookup') return jsonResponse(status, body);
    if (target.includes('/v3/contacts/doubleOptinConfirmation')) return jsonResponse(status, body);
    return new Response('missing', { status: 404 });
  };
}

function assertSafeLog(line, secrets = []) {
  for (const secret of [
    'fail@example.com',
    'learner@example.com',
    'test-brevo-key',
    'Heritage learner',
    'confirm-token-abc123',
    'https://masterazerbaijani.com/newsletter-confirmed/?token=confirm-token-abc123',
    ...secrets,
  ]) {
    assert.equal(line.includes(secret), false, `log leaked ${secret}`);
  }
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
      category: 'network_or_upstream_failure',
    });
    assertSafeLog(logs.lines[0], ['nope']);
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
    assert.equal(entry.category, 'insufficient_contacts_permission');
    assertSafeLog(logs.lines[0], ['Access denied']);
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
    assert.equal(entry.category, 'unrecognized_upstream_error');
    assertSafeLog(logs.lines[0], ['raw brevo body']);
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
    assert.equal(entry.category, 'missing_config');
    assert.deepEqual(entry.missingEnv, ['BREVO_API_KEY', 'BREVO_DOI_TEMPLATE_ID']);
    assert.equal(logs.lines[0].includes('ok@example.com'), false);
  } finally {
    logs.restore();
  }
});

test('documented Brevo error codes with spaces, hyphens, and parentheses are kept', async () => {
  mockBrevoError({
    status: 400,
    body: {
      code: 'api-key not found',
      message: 'Key not found for fail@example.com',
    },
  });
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(logs.lines[0]);
    assert.equal(entry.brevoCode, 'api-key not found');
    assert.equal(entry.category, 'invalid_api_key');
    assertSafeLog(logs.lines[0], ['Key not found']);
  } finally {
    logs.restore();
  }

  mockBrevoError({
    status: 400,
    body: {
      code: 'Record(s) for identifier not found',
      message: 'No record for fail@example.com',
    },
  });
  const recordLogs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(recordLogs.lines[0]);
    assert.equal(entry.brevoCode, 'Record(s) for identifier not found');
    assert.equal(entry.category, 'unrecognized_upstream_error');
    assertSafeLog(recordLogs.lines[0]);
  } finally {
    recordLogs.restore();
  }
});

test('recognized Brevo failures are classified without logging raw messages', async () => {
  const cases = [
    {
      stage: 'contact_lookup',
      status: 401,
      body: { code: 'unauthorized', message: 'Key not found' },
      category: 'invalid_api_key',
    },
    {
      stage: 'doi_confirmation',
      status: 401,
      body: { code: 'unauthorized', message: 'authentication failed for key test-brevo-key' },
      category: 'invalid_api_key',
    },
    {
      stage: 'contact_lookup',
      status: 403,
      body: {
        code: 'permission_denied',
        message: 'Access denied for resource "contacts". The API key does not include the required permission.',
      },
      category: 'insufficient_contacts_permission',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: {
        code: 'permission_denied',
        message: 'Access denied for resource "transactionalEmail". The API key does not include the required permission.',
      },
      category: 'insufficient_transactional_email_permission',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: {
        code: 'permission_denied',
        message: 'Your SMTP account needs to be activated to use this endpoint. Please contact us at contact@sendinblue.com to request activation.',
      },
      category: 'smtp_or_transactional_activation',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: { code: 'invalid_parameter', message: 'An active DOI template does not exist' },
      category: 'invalid_doi_template',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: { code: 'invalid_parameter', message: 'Invalid list id in includeListIds' },
      category: 'invalid_contact_list',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: { code: 'invalid_parameter', message: 'Invalid redirectionUrl' },
      category: 'invalid_redirect_url',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: { code: 'Attribute not found', message: 'Attribute LEARNER_TYPE does not exist' },
      category: 'invalid_contact_attributes',
    },
    {
      stage: 'doi_confirmation',
      status: 429,
      body: { code: 'too_many_requests', message: 'Rate limit exceeded' },
      category: 'rate_limited',
    },
    {
      stage: 'doi_confirmation',
      status: 400,
      body: { code: 'permission_denied', message: 'Access denied' },
      category: 'unrecognized_upstream_error',
    },
  ];

  assert.equal(DIAGNOSTIC_CATEGORIES.includes('unrecognized_upstream_error'), true);

  for (const item of cases) {
    resetRateLimits();
    mockBrevoError(item);
    const logs = captureLogs();
    try {
      const response = await subscribe(makeRequest({
        email: 'fail@example.com',
        learnerType: 'Heritage learner reconnecting with Azerbaijani',
      }));
      const body = await response.json();
      assert.equal(response.status, 502);
      assert.equal(body.message, 'Unable to complete your subscription right now. Please try again later.');
      const entry = JSON.parse(logs.lines[0]);
      assert.equal(entry.event, 'subscribe_failed');
      assert.equal(entry.stage, item.stage);
      assert.equal(entry.brevoStatus, item.status);
      assert.equal(entry.category, item.category);
      assert.equal(
        entry.brevoCode,
        item.body.code === 'too_many_requests' ? null : item.body.code,
      );
      assertSafeLog(logs.lines[0], [item.body.message, 'contact@sendinblue.com']);
    } finally {
      logs.restore();
    }
  }
});

test('unknown Brevo error codes are omitted from logs', async () => {
  mockBrevoError({
    status: 400,
    body: { code: 'some_new_brevo_code', message: 'Unexpected upstream failure' },
  });
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(logs.lines[0]);
    assert.equal(entry.brevoCode, null);
    assert.equal(entry.category, 'unrecognized_upstream_error');
    assert.equal(logs.lines[0].includes('some_new_brevo_code'), false);
    assertSafeLog(logs.lines[0], ['Unexpected upstream failure']);
  } finally {
    logs.restore();
  }
});

test('unexpected error formats and sensitive payloads stay unclassified and unlogged', async () => {
  mockBrevoError({
    status: 400,
    body: {
      code: 'xkeysib-secret-token-confirm-token-abc123',
      message: {
        email: 'fail@example.com',
        token: 'confirm-token-abc123',
        url: 'https://masterazerbaijani.com/newsletter-confirmed/?token=confirm-token-abc123',
      },
    },
  });
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(logs.lines[0]);
    assert.equal(entry.brevoCode, null);
    assert.equal(entry.category, 'unrecognized_upstream_error');
    assertSafeLog(logs.lines[0], ['xkeysib-secret-token-confirm-token-abc123']);
  } finally {
    logs.restore();
  }

  mockBrevoError({
    status: 400,
    body: 'plain failure for fail@example.com with confirm-token-abc123',
  });
  const textLogs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(textLogs.lines[0]);
    assert.equal(entry.brevoStatus, 400);
    assert.equal(entry.brevoCode, null);
    assert.equal(entry.category, 'unrecognized_upstream_error');
    assertSafeLog(textLogs.lines[0], ['plain failure']);
  } finally {
    textLogs.restore();
  }
});

test('network exceptions log a network category without request details', async () => {
  globalThis.fetch = async () => {
    throw new Error('connect failed for fail@example.com with test-brevo-key');
  };
  const logs = captureLogs();
  try {
    const response = await subscribe(makeRequest({
      email: 'fail@example.com',
      learnerType: 'Heritage learner reconnecting with Azerbaijani',
    }));
    const body = await response.json();
    assert.equal(response.status, 502);
    assert.equal(body.ok, false);
    const entry = JSON.parse(logs.lines[0]);
    assert.deepEqual(entry, {
      event: 'subscribe_failed',
      stage: 'contact_lookup',
      brevoStatus: null,
      brevoCode: null,
      category: 'network_or_upstream_failure',
    });
    assertSafeLog(logs.lines[0], ['connect failed']);
  } finally {
    logs.restore();
  }

  globalThis.fetch = async (url) => {
    if (String(url).includes('/v3/contacts/doubleOptinConfirmation')) {
      throw new Error('doi timeout for fail@example.com');
    }
    return new Response('missing', { status: 404 });
  };
  const doiLogs = captureLogs();
  try {
    const response = await subscribe(makeRequest({ email: 'fail@example.com' }));
    assert.equal(response.status, 502);
    const entry = JSON.parse(doiLogs.lines[0]);
    assert.equal(entry.stage, 'doi_confirmation');
    assert.equal(entry.category, 'network_or_upstream_failure');
    assertSafeLog(doiLogs.lines[0], ['doi timeout']);
  } finally {
    doiLogs.restore();
  }
});
