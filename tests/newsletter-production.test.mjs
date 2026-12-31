import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { persistProductionState } from '../scripts/newsletter/git-state.mjs';
import { initializeProductionState, runProductionCycle } from '../scripts/newsletter/production.mjs';
import {
  readLedgerFile,
  recordLedgerArticle,
  writeLedgerFile,
} from '../scripts/newsletter/production-state.mjs';
import { campaignLookupKey } from '../scripts/newsletter/ledger.mjs';
import { TESTED_ARTICLE_GUID } from '../scripts/newsletter/constants.mjs';
import { renderNewsletterHtml } from '../scripts/newsletter/html.mjs';

const execFileAsync = promisify(execFile);
const NOW = new Date('2026-12-31T18:00:00Z');
const API_KEY = 'test-brevo-key';
const POSTAL = '123 Market Street, San Francisco, CA 94105';
const HISTORICAL = {
  guid: TESTED_ARTICLE_GUID,
  title: 'Planning Your Next Chapter: Where to Take Your Azerbaijani in 2027',
  pubDate: 'Wed, 30 Dec 2026 00:00:00 GMT',
  description: 'A new year is a good moment to take stock.',
  coverImageUrl: 'https://masterazerbaijani.com/images/planning-your-azerbaijani-2027.png',
  articleUrl: TESTED_ARTICLE_GUID,
};
const NEW_ARTICLE = {
  guid: 'https://masterazerbaijani.com/blog/new-year-practice-plan/',
  title: 'A New Year Practice Plan',
  pubDate: 'Thu, 31 Dec 2026 00:00:00 GMT',
  description: 'A practical plan for the next chapter.',
  coverImageUrl: 'https://masterazerbaijani.com/images/new-year-practice-plan.png',
  articleUrl: 'https://masterazerbaijani.com/blog/new-year-practice-plan/',
};
const SECOND_ARTICLE = {
  ...NEW_ARTICLE,
  guid: 'https://masterazerbaijani.com/blog/second-new-article/',
  articleUrl: 'https://masterazerbaijani.com/blog/second-new-article/',
  title: 'Second New Article',
  coverImageUrl: 'https://masterazerbaijani.com/images/second-new-article.png',
};

function htmlResponse(html = '<html><body><h1>Published article</h1></body></html>') {
  return { ok: true, status: 200, headers: { get: () => 'text/html' }, async text() { return html; } };
}

function imageResponse() {
  return { ok: true, status: 200, headers: { get: () => 'image/png' }, async text() { return ''; } };
}

async function stateDir() {
  return mkdtemp(path.join(os.tmpdir(), 'newsletter-prod-'));
}

function productionEnv(overrides = {}) {
  return {
    BREVO_API_KEY: API_KEY,
    NEWSLETTER_AUTOMATION_ENABLED: 'true',
    NEWSLETTER_POSTAL_ADDRESS: POSTAL,
    ...overrides,
  };
}

function createFetch({
  campaigns = [],
  sendStatus = 204,
  campaignStatusAfterSend = 'queued',
  createThrows = false,
  sendThrows = false,
  listStatus = 200,
  coverOk = true,
  rssStatus = 200,
} = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    calls.push({ url: href, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });

    if (href.includes('/rss.xml')) {
      return {
        ok: rssStatus >= 200 && rssStatus < 300,
        status: rssStatus,
        async text() { return '<rss><channel></channel></rss>'; },
      };
    }
    if (href.includes('/images/')) {
      if (!coverOk) {
        return { ok: false, status: 404, headers: { get: () => 'text/plain' }, async text() { return ''; } };
      }
      return imageResponse();
    }
    if (href.includes('/blog/')) return htmlResponse();

    if (href.includes('/emailCampaigns?')) {
      return {
        ok: listStatus >= 200 && listStatus < 300,
        status: listStatus,
        async text() { return JSON.stringify({ campaigns, count: campaigns.length }); },
      };
    }
    if (href.endsWith('/emailCampaigns') && options.method === 'POST') {
      if (createThrows) throw new Error('socket hang up');
      const payload = JSON.parse(options.body);
      const created = { id: 21, name: payload.name, status: 'draft', recipients: { lists: [3] } };
      campaigns.push(created);
      return { ok: true, status: 201, async text() { return JSON.stringify({ id: 21 }); } };
    }
    if (/\/emailCampaigns\/\d+\?/.test(href)) {
      const current = campaigns[0] || {
        id: 21,
        status: 'draft',
        name: campaignLookupKey(NEW_ARTICLE.guid),
        recipients: { lists: [3] },
      };
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ ...current, recipients: { lists: [3] } });
        },
      };
    }
    if (href.includes('/sendNow')) {
      if (sendThrows) throw new Error('network timeout');
      if (campaigns[0]) campaigns[0].status = campaignStatusAfterSend;
      return { ok: sendStatus >= 200 && sendStatus < 300, status: sendStatus, async text() { return ''; } };
    }
    if (href.includes('/sendTest') || href.includes('/contacts')) {
      throw new Error(`Unexpected URL ${href}`);
    }
    throw new Error(`Unexpected URL ${href}`);
  };
  return { fetchImpl, calls, campaigns };
}

async function initializeWith(dir, fetchImpl, feedItems = [HISTORICAL]) {
  return initializeProductionState({
    stateDir: dir,
    fetchImpl,
    feedItems,
    now: NOW,
  });
}

test('initialization records published articles, excludes the tested article from sending, and creates no campaigns', async () => {
  const dir = await stateDir();
  const { fetchImpl, calls } = createFetch();
  const result = await initializeWith(dir, fetchImpl);

  assert.equal(result.outcome, 'initialized');
  assert.equal(result.campaignsCreated, 0);
  assert.equal(result.emailsSent, 0);
  assert.equal(result.testedArticleExcluded, true);
  assert.equal(calls.some((call) => call.url.includes('api.brevo.com')), false);

  const ledger = await readLedgerFile(dir);
  assert.equal(ledger.initialized, true);
  assert.equal(ledger.articles[TESTED_ARTICLE_GUID].status, 'historical_skipped');
  assert.equal(ledger.articles[TESTED_ARTICLE_GUID].excludedReason, 'already_tested');

  await assert.rejects(
    () => initializeWith(dir, fetchImpl),
    /already initialized/,
  );
});

test('initialization fails when the live feed has no published articles', async () => {
  const dir = await stateDir();
  await assert.rejects(
    () => initializeWith(dir, createFetch().fetchImpl, []),
    /no published RSS articles/,
  );
  assert.equal(await readLedgerFile(dir), null);
});

test('production automation stays off unless the repository variable is true', async () => {
  const dir = await stateDir();
  await initializeWith(dir, createFetch().fetchImpl);
  const result = await runProductionCycle({
    mode: 'production',
    stateDir: dir,
    env: productionEnv({ NEWSLETTER_AUTOMATION_ENABLED: 'false' }),
    fetchImpl: createFetch().fetchImpl,
    feedItems: [HISTORICAL, NEW_ARTICLE],
    now: NOW,
  });
  assert.equal(result.outcome, 'skipped');
  assert.equal(result.emailsSent, 0);
});

test('missing production state fails safely after activation', async () => {
  const dir = await stateDir();
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: createFetch().fetchImpl,
      feedItems: [NEW_ARTICLE],
      now: NOW,
    }),
    /missing or corrupted/,
  );
});

test('corrupted production state fails safely', async () => {
  const dir = await stateDir();
  await writeLedgerFile(dir, {
    version: 1,
    initialized: true,
    initializedAt: NOW.toISOString(),
    articles: {},
  });
  await writeFile(path.join(dir, 'ledger.json'), '{not-json', 'utf8');
  await assert.rejects(() => readLedgerFile(dir), /corrupted/);
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: createFetch().fetchImpl,
      feedItems: [NEW_ARTICLE],
      now: NOW,
    }),
    /corrupted/,
  );
});

test('automatic delivery creates a list 3 campaign and sends it once', async () => {
  const dir = await stateDir();
  const mock = createFetch();
  const persisted = [];
  await initializeWith(dir, mock.fetchImpl);

  const result = await runProductionCycle({
    mode: 'production',
    stateDir: dir,
    env: productionEnv(),
    fetchImpl: mock.fetchImpl,
    feedItems: [HISTORICAL, NEW_ARTICLE],
    now: NOW,
    persistState: async () => {
      const ledger = await readLedgerFile(dir);
      persisted.push(ledger.articles[NEW_ARTICLE.guid]?.status || null);
    },
  });

  assert.equal(result.outcome, 'sent');
  assert.equal(result.campaignId, 21);
  assert.equal(result.emailsSent, 1);
  assert.deepEqual(persisted, ['draft_created', 'send_intent', 'sent']);
  const createCall = mock.calls.find((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns'));
  assert.deepEqual(createCall.body.recipients, { listIds: [3] });
  assert.equal(createCall.body.name, campaignLookupKey(NEW_ARTICLE.guid));
  assert.equal(createCall.body.subject, 'New on the Master Azerbaijani Blog 🇦🇿');
  assert.equal(createCall.body.previewText, NEW_ARTICLE.title);
  assert.equal(createCall.body.sender.email, 'hello@masterazerbaijani.com');
  assert.ok(createCall.body.htmlContent.includes(POSTAL));
  assert.ok(createCall.body.htmlContent.includes('{{ unsubscribe }}'));
  assert.equal(mock.calls.filter((call) => call.url.includes('/sendNow')).length, 1);
  assert.equal(mock.calls.some((call) => call.url.includes('/sendTest')), false);
  const sendIndex = mock.calls.findIndex((call) => call.url.includes('/sendNow'));
  assert.ok(persisted.indexOf('send_intent') !== -1);
  assert.ok(sendIndex > 0);

  const ledger = await readLedgerFile(dir);
  assert.equal(ledger.articles[NEW_ARTICLE.guid].status, 'sent');
  assert.equal(ledger.articles[NEW_ARTICLE.guid].campaignId, 21);
  assert.ok(ledger.articles[NEW_ARTICLE.guid].updatedAt);

  const second = await runProductionCycle({
    mode: 'production',
    stateDir: dir,
    env: productionEnv(),
    fetchImpl: mock.fetchImpl,
    feedItems: [HISTORICAL, NEW_ARTICLE],
    now: NOW,
  });
  assert.equal(second.outcome, 'no_new_article');
  assert.equal(mock.calls.filter((call) => call.url.includes('/sendNow')).length, 1);
});

test('editing an already recorded article does not send another newsletter', async () => {
  const dir = await stateDir();
  const mock = createFetch();
  await initializeWith(dir, mock.fetchImpl);
  const edited = { ...HISTORICAL, title: 'Updated title', description: 'Updated excerpt' };
  const result = await runProductionCycle({
    mode: 'production',
    stateDir: dir,
    env: productionEnv(),
    fetchImpl: mock.fetchImpl,
    feedItems: [edited],
    now: NOW,
  });
  assert.equal(result.outcome, 'no_new_article');
  assert.equal(mock.calls.some((call) => call.url.includes('/sendNow')), false);
});

test('a backlog of new articles stops delivery without sending', async () => {
  const dir = await stateDir();
  const mock = createFetch();
  await initializeWith(dir, mock.fetchImpl);
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: mock.fetchImpl,
      feedItems: [HISTORICAL, NEW_ARTICLE, SECOND_ARTICLE],
      now: NOW,
    }),
    /backlog/,
  );
  assert.equal(mock.calls.some((call) => call.url.endsWith('/emailCampaigns') && call.method === 'POST'), false);
});

test('a missing cover image stops delivery without creating a campaign', async () => {
  const dir = await stateDir();
  const mock = createFetch({ coverOk: false });
  await initializeWith(dir, createFetch().fetchImpl);
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: mock.fetchImpl,
      feedItems: [HISTORICAL, NEW_ARTICLE],
      now: NOW,
    }),
    /Cover image is not accessible/,
  );
  assert.equal(mock.calls.some((call) => call.url.includes('api.brevo.com')), false);
});

test('RSS retrieval failures stop the production cycle', async () => {
  const dir = await stateDir();
  await initializeWith(dir, createFetch().fetchImpl);
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: createFetch({ rssStatus: 503 }).fetchImpl,
      now: NOW,
    }),
    /RSS feed request failed/,
  );
});

test('Brevo authentication failures stop delivery', async () => {
  const dir = await stateDir();
  await initializeWith(dir, createFetch().fetchImpl);
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: createFetch({ listStatus: 401 }).fetchImpl,
      feedItems: [HISTORICAL, NEW_ARTICLE],
      now: NOW,
    }),
    /HTTP status 401/,
  );
});

test('uncertain sendNow is recorded and not retried', async () => {
  const dir = await stateDir();
  const mock = createFetch({ sendThrows: true });
  await initializeWith(dir, mock.fetchImpl);
  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: mock.fetchImpl,
      feedItems: [HISTORICAL, NEW_ARTICLE],
      now: NOW,
    }),
    /not retried/,
  );
  const ledger = await readLedgerFile(dir);
  assert.equal(ledger.articles[NEW_ARTICLE.guid].status, 'send_uncertain');

  await assert.rejects(
    () => runProductionCycle({
      mode: 'production',
      stateDir: dir,
      env: productionEnv(),
      fetchImpl: mock.fetchImpl,
      feedItems: [HISTORICAL, NEW_ARTICLE],
      now: NOW,
    }),
    /not retried/,
  );
  assert.equal(mock.calls.filter((call) => call.url.includes('/sendNow')).length, 1);
});

test('a leftover draft campaign can resume without creating a second campaign', async () => {
  const dir = await stateDir();
  const mock = createFetch({
    campaigns: [{
      id: 21,
      name: campaignLookupKey(NEW_ARTICLE.guid),
      status: 'draft',
      recipients: { lists: [3] },
    }],
  });
  await initializeWith(dir, mock.fetchImpl);
  let ledger = await readLedgerFile(dir);
  ledger = recordLedgerArticle(ledger, NEW_ARTICLE.guid, {
    status: 'draft_created',
    title: NEW_ARTICLE.title,
    articleUrl: NEW_ARTICLE.articleUrl,
    campaignId: 21,
    brevoStatus: 'draft',
  }, NOW);
  await writeLedgerFile(dir, ledger);

  const result = await runProductionCycle({
    mode: 'production',
    stateDir: dir,
    env: productionEnv(),
    fetchImpl: mock.fetchImpl,
    feedItems: [HISTORICAL, NEW_ARTICLE],
    now: NOW,
  });

  assert.equal(result.outcome, 'sent');
  assert.equal(mock.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns')).length, 0);
  assert.equal(mock.calls.filter((call) => call.url.includes('/sendNow')).length, 1);
});

test('production dry-run does not call Brevo or send email', async () => {
  const dir = await stateDir();
  const mock = createFetch();
  await initializeWith(dir, mock.fetchImpl);
  const result = await runProductionCycle({
    mode: 'dry-run',
    stateDir: dir,
    env: productionEnv({ NEWSLETTER_AUTOMATION_ENABLED: 'false' }),
    fetchImpl: mock.fetchImpl,
    feedItems: [HISTORICAL, NEW_ARTICLE],
    now: NOW,
  });
  assert.equal(result.outcome, 'dry_run_ready');
  assert.equal(mock.calls.some((call) => call.url.includes('api.brevo.com')), false);
});

test('durable git state persists the ledger across workflow runs', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'newsletter-git-'));
  const remote = path.join(root, 'remote.git');
  const checkout = path.join(root, 'checkout');
  const stateCheckout = path.join(root, 'state');
  await execFileAsync('git', ['init', '--bare', remote]);
  await execFileAsync('git', ['clone', remote, checkout]);
  await execFileAsync('git', ['-C', checkout, 'checkout', '--orphan', 'newsletter-production-state']);
  await writeLedgerFile(checkout, {
    version: 1,
    initialized: true,
    initializedAt: NOW.toISOString(),
    articles: {
      [TESTED_ARTICLE_GUID]: {
        guid: TESTED_ARTICLE_GUID,
        articleUrl: TESTED_ARTICLE_GUID,
        status: 'historical_skipped',
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
    },
  });
  await persistProductionState({
    stateDir: checkout,
    message: 'Initialize newsletter production state',
  });

  await execFileAsync('git', ['clone', '--branch', 'newsletter-production-state', remote, stateCheckout]);
  const restored = await readLedgerFile(stateCheckout);
  assert.equal(restored.initialized, true);
  assert.equal(restored.articles[TESTED_ARTICLE_GUID].status, 'historical_skipped');
});

test('production HTML includes the postal address and unsubscribe link', () => {
  const html = renderNewsletterHtml(NEW_ARTICLE, { now: NOW, postalAddress: POSTAL });
  assert.ok(html.includes(POSTAL));
  assert.ok(html.includes('{{ unsubscribe }}'));
});

test('production workflow is scheduled, concurrency-safe, and disabled by default', async () => {
  const workflow = await readFile(new URL('../.github/workflows/newsletter-production.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('name: Automatic Blog Newsletter'));
  assert.ok(workflow.includes('cron: "17 */6 * * *"'));
  assert.ok(workflow.includes('workflow_dispatch:'));
  assert.ok(workflow.includes('group: newsletter-production'));
  assert.ok(workflow.includes('cancel-in-progress: false'));
  assert.ok(workflow.includes('vars.NEWSLETTER_AUTOMATION_ENABLED'));
  assert.ok(workflow.includes('newsletter-production-state'));
  assert.ok(workflow.includes('actions/checkout@v7'));
  assert.ok(workflow.includes('actions/setup-node@v7'));
  assert.equal(workflow.includes('actions/checkout@v4'), false);
  assert.ok(workflow.includes('if: failure()'));
  assert.ok(workflow.includes('production-run.mjs'));
  assert.equal(workflow.includes('sendNow'), false);
});
