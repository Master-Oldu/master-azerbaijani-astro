import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseSingleTestEmail, readTestDeliveryConfig, redactSecrets } from '../scripts/newsletter/config.mjs';
import { acquireRunLock } from '../scripts/newsletter/lock.mjs';
import { renderNewsletterHtml } from '../scripts/newsletter/html.mjs';
import { getFooterLocation } from '../scripts/newsletter/constants.mjs';
import { runDryRun, runNewsletter, runTestDelivery } from '../scripts/newsletter/delivery.mjs';
import { testCampaignLookupKey } from '../scripts/newsletter/ledger.mjs';
import { sendCampaignNow } from '../scripts/newsletter/brevo.mjs';

const NOW = new Date('2026-12-30T18:00:00Z');
const SLUG = 'planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027';
const GUID = `https://masterazerbaijani.com/blog/${SLUG}/`;
const TEST_EMAIL = 'tester@example.com';
const API_KEY = 'test-brevo-key';
const PUBLISHED_HTML = '<html><body><h1>Planning Your Next Chapter</h1></body></html>';

const validArticle = {
  guid: GUID,
  title: 'Planning Your Next Chapter: Where to Take Your Azerbaijani in 2027',
  pubDate: 'Wed, 30 Dec 2026 00:00:00 GMT',
  description: 'A new year is a good moment to take stock and decide what you actually want from your Azerbaijani in the next twelve months.',
  coverImageUrl: 'https://masterazerbaijani.com/images/planning-your-azerbaijani-2027.png',
  articleUrl: GUID,
};

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return body == null ? '' : JSON.stringify(body);
    },
  };
}

function htmlResponse(html, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return html;
    },
  };
}

async function tempPaths() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-'));
  return {
    dir,
    outputPath: path.join(dir, 'preview.html'),
    lockPath: path.join(dir, 'run.lock'),
    testStatePath: path.join(dir, 'test-state.json'),
  };
}

function createBrevoMock({
  campaigns = [],
  createStatus = 201,
  createBody = { id: 42 },
  createThrows = false,
  listStatus = 200,
  sendStatus = 204,
  sendThrows = false,
  sendBody = null,
  campaignDetails = { id: 42, name: testCampaignLookupKey(GUID), recipients: {} },
} = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    calls.push({
      url: href,
      method: options.method || 'GET',
      body: options.body ? JSON.parse(options.body) : null,
      headers: options.headers || {},
    });

    if (href.includes('/blog/')) return htmlResponse(PUBLISHED_HTML);
    if (href.includes('/rss.xml')) {
      throw new Error('Tests should pass feedItems instead of fetching RSS.');
    }

    if (href.includes('api.brevo.com') && (options.headers?.['api-key'] !== API_KEY)) {
      return jsonResponse(401, { code: 'unauthorized' });
    }

    if (href.includes('/emailCampaigns?')) {
      if (listStatus !== 200) return jsonResponse(listStatus, { code: 'error' });
      return jsonResponse(200, { campaigns, count: campaigns.length });
    }

    if (href.endsWith('/emailCampaigns') && options.method === 'POST') {
      if (createThrows) throw new Error('socket hang up');
      if (createStatus === 201 && createBody?.id) {
        campaigns.push({ id: createBody.id, name: JSON.parse(options.body).name });
      }
      return jsonResponse(createStatus, createBody);
    }

    if (/\/emailCampaigns\/\d+\?/.test(href)) {
      return jsonResponse(200, campaignDetails);
    }

    if (href.includes('/sendTest')) {
      if (sendThrows) throw new Error('network timeout');
      return jsonResponse(sendStatus, sendBody);
    }

    if (href.includes('/sendNow')) {
      throw new Error('sendNow must not be called');
    }

    throw new Error(`Unexpected URL ${href}`);
  };

  return { fetchImpl, calls, campaigns };
}

function testEnv(overrides = {}) {
  return {
    BREVO_API_KEY: API_KEY,
    BREVO_TEST_EMAIL: TEST_EMAIL,
    ...overrides,
  };
}

test('footer location is configurable and copyright year is dynamic', () => {
  assert.equal(getFooterLocation({}), 'San Francisco, CA');
  assert.equal(getFooterLocation({ NEWSLETTER_FOOTER_LOCATION: 'Oakland, CA' }), 'Oakland, CA');

  const html = renderNewsletterHtml(validArticle, {
    now: new Date('2027-01-02T00:00:00Z'),
    footerLocation: 'San Francisco, CA',
  });
  assert.ok(html.includes('Learn Azerbaijani with lessons, stories, and practical tips from a native speaker.'));
  assert.ok(html.includes('San Francisco, CA'));
  assert.ok(html.includes('&copy; 2027 Master Azerbaijani'));
  assert.ok(html.includes('href="{{ unsubscribe }}"'));
  assert.ok(html.includes(validArticle.articleUrl));
  assert.ok(html.includes(validArticle.coverImageUrl));
});

test('test email validation rejects missing, empty, invalid, and multiple addresses', () => {
  assert.throws(() => parseSingleTestEmail(undefined), /missing/);
  assert.throws(() => parseSingleTestEmail(''), /empty/);
  assert.throws(() => parseSingleTestEmail('   '), /empty/);
  assert.throws(() => parseSingleTestEmail('not-an-email@'), /invalid/);
  assert.throws(() => parseSingleTestEmail('not-an-email'), /exactly one/);
  assert.throws(() => parseSingleTestEmail('one@example.com,two@example.com'), /exactly one/);
  assert.throws(() => parseSingleTestEmail('one@example.com two@example.com'), /exactly one/);
  assert.equal(parseSingleTestEmail(` ${TEST_EMAIL} `), TEST_EMAIL);
  assert.throws(() => readTestDeliveryConfig({ BREVO_TEST_EMAIL: TEST_EMAIL }), /BREVO_API_KEY/);
});

test('dry-run writes HTML and makes no Brevo API calls', async () => {
  const paths = await tempPaths();
  const { fetchImpl, calls } = createBrevoMock();
  const result = await runDryRun({
    slug: SLUG,
    ...paths,
    now: NOW,
    fetchImpl,
    feedItems: [validArticle],
  });

  assert.equal(result.mode, 'dry-run');
  assert.equal(result.brevoCalls, 0);
  assert.equal(result.productionLedgerUpdated, false);
  assert.equal(calls.some((call) => call.url.includes('api.brevo.com')), false);
  const html = await readFile(paths.outputPath, 'utf8');
  assert.ok(html.includes('San Francisco, CA'));
  assert.ok(html.includes('{{ unsubscribe }}'));
});

test('successful test delivery creates a draft without production recipients and sendTests one address', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock();
  const result = await runTestDelivery({
    slug: SLUG,
    ...paths,
    env: testEnv(),
    now: NOW,
    fetchImpl: mock.fetchImpl,
    feedItems: [validArticle],
  });

  assert.equal(result.mode, 'test');
  assert.equal(result.campaignId, 42);
  assert.equal(result.productionLedgerUpdated, false);
  assert.equal(result.testRecipientConfigured, true);
  assert.equal(result.title, validArticle.title);
  assert.equal(result.brevoStatus, 204);
  assert.equal(result.testSendAccepted, true);
  assert.equal(result.productionDeliveryDisabled, true);

  const createCall = mock.calls.find((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns'));
  assert.ok(createCall);
  assert.equal(createCall.body.name, testCampaignLookupKey(GUID));
  assert.equal(createCall.body.sender.name, 'Master Azerbaijani');
  assert.equal(createCall.body.sender.email, 'hello@masterazerbaijani.com');
  assert.equal(createCall.body.subject, 'New on the Master Azerbaijani Blog 🇦🇿');
  assert.equal(createCall.body.previewText, validArticle.title);
  assert.equal(createCall.body.recipients, undefined);
  assert.equal(JSON.stringify(createCall.body).includes('"lists"'), false);

  const sendCall = mock.calls.find((call) => call.url.includes('/sendTest'));
  assert.deepEqual(sendCall.body, { emailTo: [TEST_EMAIL] });
  assert.equal(mock.calls.some((call) => call.url.includes('/sendNow')), false);

  const state = JSON.parse(await readFile(paths.testStatePath, 'utf8'));
  assert.equal(state.articles[GUID].status, 'test_sent');
  assert.equal(JSON.stringify(state).includes(TEST_EMAIL), false);
  assert.equal(JSON.stringify(state).includes(API_KEY), false);
});

test('existing test campaign is reused and a second create is not issued', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock({
    campaigns: [{ id: 77, name: testCampaignLookupKey(GUID) }],
    campaignDetails: { id: 77, recipients: {} },
  });

  const result = await runTestDelivery({
    slug: SLUG,
    ...paths,
    env: testEnv(),
    now: NOW,
    fetchImpl: mock.fetchImpl,
    feedItems: [validArticle],
  });

  assert.equal(result.campaignId, 77);
  assert.equal(mock.calls.some((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns')), false);
});

test('authentication failures stop the run without creating a campaign', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock({ listStatus: 401 });
  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /HTTP status 401/,
  );
  assert.equal(mock.calls.some((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns')), false);
});

test('invalid test recipients are rejected by Brevo and are not retried as a production send', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock({
    sendStatus: 400,
    sendBody: { code: 'invalid_parameter', message: 'invalid recipient' },
  });

  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /HTTP status 400/,
  );
  assert.equal(mock.calls.filter((call) => call.url.includes('/sendTest')).length, 1);
  assert.equal(mock.calls.some((call) => call.url.includes('/sendNow')), false);
});

test('rate limits fail without retrying campaign creation or sending', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock({ createStatus: 429, createBody: { code: 'too_many_requests' } });
  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /HTTP status 429/,
  );
  assert.equal(mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns')).length, 1);
  assert.equal(mock.calls.some((call) => call.url.includes('/sendTest')), false);
});

test('network errors during create recover by lookup and do not create a second campaign', async () => {
  const paths = await tempPaths();
  const campaigns = [];
  const mock = createBrevoMock({ campaigns, createThrows: true });
  const originalFetch = mock.fetchImpl;
  let createAttempts = 0;
  mock.fetchImpl = async (url, options = {}) => {
    if (String(url).endsWith('/emailCampaigns') && options.method === 'POST') {
      createAttempts += 1;
      campaigns.push({ id: 88, name: testCampaignLookupKey(GUID) });
      throw new Error('socket hang up');
    }
    return originalFetch(url, options);
  };

  const result = await runTestDelivery({
    slug: SLUG,
    ...paths,
    env: testEnv(),
    now: NOW,
    fetchImpl: mock.fetchImpl,
    feedItems: [validArticle],
  });

  assert.equal(createAttempts, 1);
  assert.equal(result.campaignId, 88);
});

test('uncertain create with no matching campaign is not retried', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock({ createThrows: true });
  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /Create was not retried/,
  );

  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /Create was not retried/,
  );
  assert.equal(mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns')).length, 1);
});

test('uncertain sendTest is recorded and not retried', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock({ sendThrows: true });
  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /sendTest was not retried/,
  );

  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv(),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /sendTest was not retried/,
  );
  assert.equal(mock.calls.filter((call) => call.url.includes('/sendTest')).length, 1);
});

test('overlapping runs are rejected by the lock', async () => {
  const paths = await tempPaths();
  const lock = await acquireRunLock(paths.lockPath);
  try {
    await assert.rejects(
      () => runDryRun({
        slug: SLUG,
        ...paths,
        now: NOW,
        fetchImpl: async () => htmlResponse(PUBLISHED_HTML),
        feedItems: [validArticle],
      }),
      /already in progress/,
    );
  } finally {
    await lock.release();
  }
});

test('missing or multiple test addresses never fall back to a Brevo list', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock();
  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv({ BREVO_TEST_EMAIL: '' }),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /empty/,
  );
  await assert.rejects(
    () => runTestDelivery({
      slug: SLUG,
      ...paths,
      env: testEnv({ BREVO_TEST_EMAIL: 'one@example.com,two@example.com' }),
      now: NOW,
      fetchImpl: mock.fetchImpl,
      feedItems: [validArticle],
    }),
    /exactly one/,
  );
  assert.equal(mock.calls.length, 0);
});

test('test CLI rejects production mode and sendNow requires campaign details', async () => {
  await assert.rejects(() => runNewsletter({ mode: 'production' }), /production newsletter workflow/);
  await assert.rejects(() => sendCampaignNow(), /API key and campaign ID/);
});

test('secret values are redacted from error text', () => {
  const redacted = redactSecrets(`failed for ${API_KEY} and ${TEST_EMAIL}`, testEnv());
  assert.equal(redacted.includes(API_KEY), false);
  assert.equal(redacted.includes(TEST_EMAIL), false);
});

test('December 30 test delivery does not write a production ledger', async () => {
  const paths = await tempPaths();
  const mock = createBrevoMock();
  await runTestDelivery({
    slug: SLUG,
    ...paths,
    env: testEnv(),
    now: NOW,
    fetchImpl: mock.fetchImpl,
    feedItems: [validArticle],
  });
  await assert.rejects(() => readFile('data/newsletter-ledger.json', 'utf8'), /ENOENT/);
});
