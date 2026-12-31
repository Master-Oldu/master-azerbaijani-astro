export function createEmptyLedger() {
  return {
    version: 1,
    bootstrapCompletedAt: null,
    articles: {},
  };
}

export function normalizeLedger(ledger) {
  if (!ledger || typeof ledger !== 'object') return createEmptyLedger();
  return {
    version: 1,
    bootstrapCompletedAt: ledger.bootstrapCompletedAt || null,
    articles: ledger.articles && typeof ledger.articles === 'object' ? { ...ledger.articles } : {},
  };
}

export function hasProcessedGuid(ledger, guid) {
  const normalized = normalizeLedger(ledger);
  return Boolean(guid && normalized.articles[guid]);
}

export function recordArticle(ledger, guid, entry) {
  const normalized = normalizeLedger(ledger);
  normalized.articles[guid] = {
    ...entry,
    guid,
    recordedAt: entry.recordedAt || new Date().toISOString(),
  };
  return normalized;
}

export function bootstrapHistoricalArticles(ledger, articles, { now = new Date() } = {}) {
  let next = normalizeLedger(ledger);
  for (const article of articles) {
    if (!article?.guid || hasProcessedGuid(next, article.guid)) continue;
    next = recordArticle(next, article.guid, {
      status: 'historical_skipped',
      title: article.title || '',
      articleUrl: article.articleUrl || '',
    });
  }
  next.bootstrapCompletedAt = now.toISOString();
  return next;
}

export function campaignLookupKey(guid) {
  return `blog-newsletter:${guid}`;
}

export function testCampaignLookupKey(guid) {
  return `blog-newsletter-test:${guid}`;
}

export function isProductionProcessed(ledger, guid) {
  const entry = normalizeLedger(ledger).articles[guid];
  if (!entry) return false;
  return ['historical_skipped', 'draft_created', 'send_pending', 'sent'].includes(entry.status);
}
