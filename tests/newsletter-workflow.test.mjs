import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseArticleSlug, parseNewsletterMode } from '../scripts/newsletter/inputs.mjs';
import { buildWorkflowSummary, publicRunResult } from '../scripts/newsletter/summary.mjs';
import { runTestDelivery } from '../scripts/newsletter/delivery.mjs';
import { mkdtemp, writeFile as writeState } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { testCampaignLookupKey } from '../scripts/newsletter/ledger.mjs';

const SLUG = 'planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027';
const GUID = `https://masterazerbaijani.com/blog/${SLUG}/`;
const NOW = new Date('2026-12-30T18:00:00Z');
const TEST_EMAIL = 'tester@example.com';
const API_KEY = 'test-brevo-key';

const validArticle = {
  guid: GUID,
  title: 'Planning Your Next Chapter: Where to Take Your Azerbaijani in 2027',
  pubDate: 'Wed, 30 Dec 2026 00:00:00 GMT',
  description: 'A new year is a good moment to take stock and decide what you actually want from your Azerbaijani in the next twelve months.',
  coverImageUrl: 'https://masterazerbaijani.com/images/planning-your-azerbaijani-2027.png',
  articleUrl: GUID,
};

test('workflow inputs reject invalid modes and slugs', () => {
  assert.equal(parseNewsletterMode('dry-run'), 'dry-run');
  assert.equal(parseNewsletterMode('test'), 'test');
  assert.throws(() => parseNewsletterMode('production'), /dry-run or test/);
  assert.throws(() => parseNewsletterMode(''), /dry-run or test/);
  assert.equal(parseArticleSlug(SLUG), SLUG);
  assert.throws(() => parseArticleSlug(''), /missing/);
  assert.throws(() => parseArticleSlug('../secret'), /invalid/);
  assert.throws(() => parseArticleSlug('Bad Slug'), /invalid/);
});

test('workflow summary is sanitized and reports production delivery as disabled', () => {
  const summary = buildWorkflowSummary({
    mode: 'test',
    title: validArticle.title,
    campaignId: 42,
    brevoStatus: 204,
    testSendAccepted: true,
    productionLedgerUpdated: false,
  }, {
    BREVO_API_KEY: API_KEY,
    BREVO_TEST_EMAIL: TEST_EMAIL,
  });

  assert.ok(summary.includes(validArticle.title));
  assert.ok(summary.includes('Execution mode'));
  assert.ok(summary.includes('42'));
  assert.ok(summary.includes('204'));
  assert.ok(summary.includes('Test send accepted'));
  assert.ok(summary.includes('Disabled'));
  assert.equal(summary.includes(API_KEY), false);
  assert.equal(summary.includes(TEST_EMAIL), false);

  const logged = JSON.stringify(publicRunResult({
    mode: 'test',
    title: validArticle.title,
    campaignId: 42,
    brevoStatus: 204,
    testSendAccepted: true,
  }));
  assert.equal(logged.includes(TEST_EMAIL), false);
  assert.equal(logged.includes(API_KEY), false);
});

test('ephemeral runners reuse the Brevo campaign name instead of local test state', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-ci-'));
  const testStatePath = path.join(dir, 'test-state.json');
  await writeState(testStatePath, `${JSON.stringify({
    version: 1,
    articles: {
      [GUID]: { status: 'send_uncertain', campaignId: 42 },
    },
  })}\n`);

  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    calls.push({ url: href, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (href.includes('/blog/')) {
      return { ok: true, status: 200, async text() { return '<html><body><h1>Published</h1></body></html>'; } };
    }
    if (href.includes('/emailCampaigns?')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ campaigns: [{ id: 42, name: testCampaignLookupKey(GUID) }], count: 1 });
        },
      };
    }
    if (/\/emailCampaigns\/\d+\?/.test(href)) {
      return { ok: true, status: 200, async text() { return JSON.stringify({ id: 42, recipients: {} }); } };
    }
    if (href.includes('/sendTest')) {
      return { ok: true, status: 204, async text() { return ''; } };
    }
    throw new Error(`Unexpected URL ${href}`);
  };

  const result = await runTestDelivery({
    slug: SLUG,
    outputPath: path.join(dir, 'preview.html'),
    lockPath: path.join(dir, 'run.lock'),
    testStatePath,
    env: { BREVO_API_KEY: API_KEY, BREVO_TEST_EMAIL: TEST_EMAIL },
    now: NOW,
    fetchImpl,
    feedItems: [validArticle],
    ephemeralRunner: true,
  });

  assert.equal(result.campaignId, 42);
  assert.equal(result.testSendAccepted, true);
  assert.equal(calls.some((call) => call.method === 'POST' && call.url.endsWith('/emailCampaigns')), false);
  assert.deepEqual(calls.find((call) => call.url.includes('/sendTest')).body.emailTo, [TEST_EMAIL]);
});

test('newsletter test workflow is manual, least-privilege, and secret-safe', async () => {
  const workflow = await readFile(new URL('../.github/workflows/newsletter-test.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('name: Test Blog Newsletter'));
  assert.ok(workflow.includes('workflow_dispatch:'));
  assert.equal(workflow.includes('schedule:'), false);
  assert.equal(workflow.includes('pull_request:'), false);
  assert.equal(/\n\s+push:/.test(workflow), false);
  assert.ok(workflow.includes('default: dry-run'));
  assert.ok(workflow.includes(`default: ${SLUG}`));
  assert.ok(workflow.includes('contents: read'));
  assert.ok(workflow.includes('group: newsletter-test'));
  assert.ok(workflow.includes('cancel-in-progress: false'));
  assert.ok(workflow.includes('node --test tests/newsletter.test.mjs tests/newsletter-delivery.test.mjs tests/newsletter-workflow.test.mjs tests/newsletter-production.test.mjs tests/subscribe.test.mjs'));
  assert.ok(workflow.includes('actions/checkout@v7'));
  assert.ok(workflow.includes('actions/setup-node@v7'));
  assert.ok(workflow.indexOf('Run newsletter and subscription tests') < workflow.indexOf('Run controlled Brevo test delivery'));
  assert.ok(workflow.includes('BREVO_API_KEY: ${{ secrets.BREVO_API_KEY }}'));
  assert.ok(workflow.includes('BREVO_TEST_EMAIL: ${{ secrets.BREVO_TEST_EMAIL }}'));
  assert.equal(workflow.includes('sendNow'), false);
  assert.equal(workflow.includes('${{ inputs.slug }}') && workflow.includes('node scripts/newsletter/run.mjs --mode "${NEWSLETTER_MODE}"'), true);

  const dryRunBlock = workflow.split('Run dry-run newsletter generation')[1].split('Run controlled Brevo test delivery')[0];
  assert.equal(dryRunBlock.includes('BREVO_API_KEY'), false);
  assert.equal(dryRunBlock.includes('BREVO_TEST_EMAIL'), false);
});
