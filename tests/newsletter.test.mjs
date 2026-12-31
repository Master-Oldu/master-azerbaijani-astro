import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseRssFeed } from '../scripts/newsletter/rss.mjs';
import { validateArticle, validateHistoricalArticle, isValidArticleUrl, isValidCoverImageUrl } from '../scripts/newsletter/validate.mjs';
import { isComingSoonHtml, verifyArticlePublished } from '../scripts/newsletter/publish-check.mjs';
import { evaluateArticle, detectNewsletterCandidates } from '../scripts/newsletter/detect.mjs';
import { renderNewsletterHtml, assertNewsletterHtml, buildPreviewText, buildNewsletterSubject } from '../scripts/newsletter/html.mjs';
import { escapeHtml } from '../scripts/newsletter/escape.mjs';
import {
  bootstrapHistoricalArticles,
  createEmptyLedger,
  hasProcessedGuid,
  campaignLookupKey,
} from '../scripts/newsletter/ledger.mjs';
import { UNSUBSCRIBE_HREF, NEWSLETTER_SUBJECT } from '../scripts/newsletter/constants.mjs';

const NOW = new Date('2026-12-30T18:00:00Z');
const PUBLISHED_HTML = '<html><body><h1>Planning Your Next Chapter</h1><p>The end of the year is a good time.</p></body></html>';
const COMING_SOON_HTML = '<html><body><h1>Post Coming Soon</h1><p>This blog post will be published on:</p></body></html>';

const validArticle = {
  guid: 'https://masterazerbaijani.com/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/',
  title: 'Planning Your Next Chapter: Where to Take Your Azerbaijani in 2027',
  pubDate: 'Wed, 30 Dec 2026 00:00:00 GMT',
  description: 'A new year is a good moment to take stock and decide what you actually want from your Azerbaijani in the next twelve months.',
  coverImageUrl: 'https://masterazerbaijani.com/images/planning-your-azerbaijani-2027.png',
  articleUrl: 'https://masterazerbaijani.com/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/',
};

function htmlResponse(html, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return html;
    },
  };
}

test('RSS parsing extracts GUID, title, date, description, cover, and article URL', async () => {
  const xml = await readFile(new URL('./fixtures/newsletter-rss.xml', import.meta.url), 'utf8');
  const items = parseRssFeed(xml);

  assert.equal(items.length, 2);
  assert.deepEqual(items[0], validArticle);
  assert.equal(items[1].title, 'Numbers, Dates & Time in Azerbaijani: A Practical Guide');
  assert.equal(items[1].guid, items[1].articleUrl);
});

test('RSS parsing rejects empty or malformed feeds', () => {
  assert.throws(() => parseRssFeed(''), /empty/);
  assert.throws(() => parseRssFeed('<html></html>'), /rss channel/);
});

test('historical identity validation ignores presentation metadata', () => {
  const historical = validateHistoricalArticle({
    ...validArticle,
    title: '',
    description: '',
    coverImageUrl: 'https://masterazerbaijani.com/assets/products/poster.png',
  }, { now: NOW });
  assert.equal(historical.ok, true);

  const missingIdentity = validateHistoricalArticle({
    title: 'Only a title',
    coverImageUrl: validArticle.coverImageUrl,
  }, { now: NOW });
  assert.equal(missingIdentity.ok, false);
  assert.ok(missingIdentity.errors.includes('GUID is missing.'));
  assert.ok(missingIdentity.errors.includes('Article URL is missing.'));
  assert.ok(missingIdentity.errors.includes('Publication date is missing.'));
});

test('missing or invalid article data is rejected', () => {
  const missing = validateArticle({ title: 'Only a title' }, { now: NOW });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.includes('GUID is missing.'));
  assert.ok(missing.errors.includes('Description is missing.'));
  assert.ok(missing.errors.includes('Cover image URL is missing.'));

  const invalidDate = validateArticle({ ...validArticle, pubDate: 'not-a-date' }, { now: NOW });
  assert.equal(invalidDate.ok, false);
  assert.ok(invalidDate.errors.includes('Publication date is invalid.'));
});

test('future and unpublished articles are skipped', async () => {
  const future = await evaluateArticle({
    ...validArticle,
    pubDate: 'Sun, 10 Jan 2027 00:00:00 GMT',
  }, { now: NOW, verifyPublished: false });
  assert.equal(future.status, 'skipped_future');

  const unpublished = await evaluateArticle(validArticle, {
    now: NOW,
    fetchImpl: async () => htmlResponse(COMING_SOON_HTML),
  });
  assert.equal(unpublished.status, 'skipped_unpublished');
  assert.equal(isComingSoonHtml(COMING_SOON_HTML), true);
  assert.equal(isComingSoonHtml(PUBLISHED_HTML), false);
});

test('duplicate article detection skips a GUID already in the ledger', async () => {
  const ledger = bootstrapHistoricalArticles(createEmptyLedger(), [validArticle], { now: NOW });
  assert.equal(hasProcessedGuid(ledger, validArticle.guid), true);

  const result = await evaluateArticle(validArticle, {
    ledger,
    now: NOW,
    fetchImpl: async () => htmlResponse(PUBLISHED_HTML),
  });
  assert.equal(result.status, 'skipped_duplicate');
  assert.equal(campaignLookupKey(validArticle.guid), `blog-newsletter:${validArticle.guid}`);
});

test('HTML escaping protects titles, excerpts, and URLs', () => {
  const html = renderNewsletterHtml({
    ...validArticle,
    title: 'Learn <script>alert(1)</script> & more',
    description: 'Use "quotes" and <tags>',
  });

  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.ok(html.includes('Learn &lt;script&gt;alert(1)&lt;/script&gt; &amp; more'));
  assert.ok(html.includes('Use &quot;quotes&quot; and &lt;tags&gt;'));
  assert.equal(escapeHtml(`'"&<>`), '&#39;&quot;&amp;&lt;&gt;');
});

test('invalid image and article URLs are rejected', () => {
  assert.equal(isValidArticleUrl('https://masterazerbaijani.com/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/'), true);
  assert.equal(isValidArticleUrl('http://masterazerbaijani.com/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/'), false);
  assert.equal(isValidArticleUrl('https://evil.example/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/'), false);
  assert.equal(isValidArticleUrl('https://masterazerbaijani.com/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/?utm=1'), false);

  assert.equal(isValidCoverImageUrl('https://masterazerbaijani.com/images/planning-your-azerbaijani-2027.png'), true);
  assert.equal(isValidCoverImageUrl('https://cdn.example/images/planning-your-azerbaijani-2027.png'), false);
  assert.equal(isValidCoverImageUrl('https://masterazerbaijani.com/images/../secret.png'), false);
  assert.equal(isValidCoverImageUrl('javascript:alert(1)'), false);

  const invalid = validateArticle({
    ...validArticle,
    articleUrl: 'https://example.com/not-the-blog/',
    guid: 'https://example.com/not-the-blog/',
    coverImageUrl: 'https://example.com/cover.png',
  }, { now: NOW });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.includes('Article URL is invalid.'));
  assert.ok(invalid.errors.includes('Cover image URL is invalid.'));
});

test('newsletter HTML includes the Brevo unsubscribe link and branding fields', () => {
  const html = assertNewsletterHtml(renderNewsletterHtml(validArticle));
  assert.ok(html.includes(`href="${UNSUBSCRIBE_HREF}"`));
  assert.ok(html.includes('Unsubscribe'));
  assert.ok(html.includes('Read the full article'));
  assert.ok(html.includes(validArticle.title));
  assert.ok(html.includes(validArticle.description));
  assert.ok(html.includes(validArticle.coverImageUrl));
  assert.ok(html.includes('https://masterazerbaijani.com/images/logo-1.png'));
  assert.ok(html.includes('December 30, 2026'));
  assert.ok(html.includes('Learn Azerbaijani with lessons, stories, and practical tips from a native speaker.'));
  assert.ok(html.includes('San Francisco, CA'));
  assert.ok(html.includes(`&copy; ${new Date().getUTCFullYear()} Master Azerbaijani`));
  assert.equal(buildNewsletterSubject(), NEWSLETTER_SUBJECT);
  assert.equal(buildPreviewText(validArticle), validArticle.title);
});

test('published article verification accepts a real article page', async () => {
  const result = await verifyArticlePublished(validArticle.articleUrl, async () => htmlResponse(PUBLISHED_HTML));
  assert.deepEqual(result, { published: true, reason: 'published' });
});

test('candidate detection classifies mixed RSS items without calling Brevo', async () => {
  const xml = await readFile(new URL('./fixtures/newsletter-rss.xml', import.meta.url), 'utf8');
  const items = parseRssFeed(xml);
  const results = await detectNewsletterCandidates({
    feedItems: items,
    now: NOW,
    fetchImpl: async (url) => {
      if (String(url).includes('planning-your-next-chapter')) return htmlResponse(PUBLISHED_HTML);
      return htmlResponse(COMING_SOON_HTML);
    },
  });

  assert.equal(results[0].status, 'ready');
  assert.equal(results[1].status, 'skipped_unpublished');
  assert.ok(results[0].html.includes(UNSUBSCRIBE_HREF));
});
