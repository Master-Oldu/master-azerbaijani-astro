import { fetchRssFeed } from './rss.mjs';
import { validateArticle } from './validate.mjs';
import { verifyArticlePublished } from './publish-check.mjs';
import { isProductionProcessed, normalizeLedger } from './ledger.mjs';
import { renderNewsletterHtml, assertNewsletterHtml, buildNewsletterSubject, buildPreviewText } from './html.mjs';

export async function evaluateArticle(article, {
  ledger,
  now = new Date(),
  fetchImpl = fetch,
  verifyPublished = true,
  ignoreProductionLedger = false,
} = {}) {
  const validation = validateArticle(article, { now });
  if (!validation.ok) {
    const future = validation.errors.includes('Article publication date is still in the future.');
    return {
      status: future ? 'skipped_future' : 'skipped_invalid',
      reasons: validation.errors,
      article: validation.article,
    };
  }

  if (!ignoreProductionLedger && isProductionProcessed(ledger, validation.article.guid)) {
    return {
      status: 'skipped_duplicate',
      reasons: ['Article GUID is already recorded in the production ledger.'],
      article: validation.article,
    };
  }

  if (verifyPublished) {
    const publication = await verifyArticlePublished(validation.article.articleUrl, fetchImpl);
    if (!publication.published) {
      return {
        status: publication.reason === 'coming_soon' ? 'skipped_unpublished' : 'skipped_unverified',
        reasons: [publication.reason],
        article: validation.article,
      };
    }
  }

  const html = assertNewsletterHtml(renderNewsletterHtml(validation.article, { now }));
  return {
    status: 'ready',
    reasons: [],
    article: validation.article,
    subject: buildNewsletterSubject(),
    previewText: buildPreviewText(validation.article),
    html,
  };
}

export async function detectNewsletterCandidates({
  ledger,
  now = new Date(),
  fetchImpl = fetch,
  feedItems,
  ignoreProductionLedger = false,
} = {}) {
  const items = feedItems || await fetchRssFeed(undefined, fetchImpl);
  const normalizedLedger = normalizeLedger(ledger);
  const results = [];

  for (const item of items) {
    results.push(await evaluateArticle(item, {
      ledger: normalizedLedger,
      now,
      fetchImpl,
      ignoreProductionLedger,
    }));
  }

  return results;
}
