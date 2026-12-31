import { fetchRssFeed } from './rss.mjs';
import { validateArticle } from './validate.mjs';
import { verifyArticlePublished } from './publish-check.mjs';
import { verifyCoverImage } from './cover-check.mjs';
import {
  assertNewsletterHtml,
  buildNewsletterSubject,
  buildPreviewText,
  renderNewsletterHtml,
} from './html.mjs';
import {
  campaignLookupKey,
} from './ledger.mjs';
import {
  BrevoError,
  buildProductionCampaignPayload,
  campaignSendAccepted,
  campaignTargetsProductionList,
  createProductionEmailCampaign,
  findCampaignByName,
  getEmailCampaign,
  sendCampaignNow,
} from './brevo.mjs';
import {
  MAX_AUTOMATIC_ARTICLES_PER_RUN,
  TESTED_ARTICLE_GUID,
  getFooterLocation,
  isAutomationEnabled,
  requirePostalAddress,
} from './constants.mjs';
import { escapeHtml } from './escape.mjs';
import { requireApiKey } from './config.mjs';
import {
  createUninitializedLedger,
  isHistoricalOrProcessed,
  readLedgerFile,
  recordLedgerArticle,
  requireInitializedLedger,
  writeLedgerFile,
} from './production-state.mjs';

async function persist(stateDir, ledger, persistState, message) {
  await writeLedgerFile(stateDir, ledger);
  if (persistState) {
    await persistState({ stateDir, message });
  }
  return ledger;
}

async function loadPublishedArticles({ feedItems, fetchImpl, now, failOnInvalid = false }) {
  const items = feedItems || await fetchRssFeed(undefined, fetchImpl);
  const published = [];

  for (const item of items) {
    const validation = validateArticle(item, { now });
    if (!validation.ok) {
      const future = validation.errors.includes('Article publication date is still in the future.');
      if (failOnInvalid && !future) {
        throw new Error(`Invalid article data during initialization for ${item.guid || 'unknown article'}: ${validation.errors.join('; ')}`);
      }
      continue;
    }
    const publication = await verifyArticlePublished(validation.article.articleUrl, fetchImpl);
    if (!publication.published) continue;
    published.push(validation.article);
  }

  return published;
}

export async function initializeProductionState({
  stateDir,
  fetchImpl = fetch,
  feedItems,
  now = new Date(),
  persistState,
} = {}) {
  const existing = await readLedgerFile(stateDir);
  if (existing?.initialized) {
    throw new Error('Production state is already initialized. Initialization will not run again.');
  }

  const published = await loadPublishedArticles({ feedItems, fetchImpl, now, failOnInvalid: true });
  if (published.length === 0) {
    throw new Error('Initialization found no published RSS articles. Production state was not written.');
  }
  let ledger = createUninitializedLedger();

  for (const article of published) {
    ledger = recordLedgerArticle(ledger, article.guid, {
      status: 'historical_skipped',
      title: article.title,
      articleUrl: article.articleUrl,
      campaignId: null,
      excludedReason: article.guid === TESTED_ARTICLE_GUID ? 'already_tested' : 'historical',
    }, now);
  }

  ledger.initialized = true;
  ledger.initializedAt = now.toISOString();
  await persist(stateDir, ledger, persistState, 'Initialize newsletter production state');

  return {
    mode: 'initialize',
    outcome: 'initialized',
    historicalCount: published.length,
    testedArticleExcluded: published.some((article) => article.guid === TESTED_ARTICLE_GUID),
    campaignsCreated: 0,
    emailsSent: 0,
  };
}

async function findEligibleArticles({ ledger, feedItems, fetchImpl, now, resumeGuid = null }) {
  const items = feedItems || await fetchRssFeed(undefined, fetchImpl);
  const eligible = [];
  const skipped = [];

  for (const item of items) {
    const validation = validateArticle(item, { now });
    if (!validation.ok) {
      const future = validation.errors.includes('Article publication date is still in the future.');
      if (!future && !isHistoricalOrProcessed(ledger, validation.article?.guid || item.guid)) {
        throw new Error(`Invalid article data for ${item.guid || 'unknown article'}: ${validation.errors.join('; ')}`);
      }
      skipped.push({ guid: item.guid, reason: validation.errors.join('; ') });
      continue;
    }
    if (isHistoricalOrProcessed(ledger, validation.article.guid) && validation.article.guid !== resumeGuid) {
      skipped.push({ guid: validation.article.guid, reason: 'already_recorded' });
      continue;
    }

    const publication = await verifyArticlePublished(validation.article.articleUrl, fetchImpl);
    if (!publication.published) {
      skipped.push({ guid: validation.article.guid, reason: publication.reason });
      continue;
    }

    const cover = await verifyCoverImage(validation.article.coverImageUrl, fetchImpl);
    if (!cover.ok) {
      throw new Error(`Cover image is not accessible for ${validation.article.guid}: ${cover.reason}`);
    }

    eligible.push(validation.article);
  }

  return { eligible, skipped };
}

async function recoverPendingArticle({
  entry,
  ledger,
  stateDir,
  env,
  fetchImpl,
  now,
  persistState,
  mode,
}) {
  const apiKey = requireApiKey(env.BREVO_API_KEY);
  const campaign = await reconcileCampaign({ apiKey, guid: entry.guid, fetchImpl });

  if (campaign && campaignSendAccepted(campaign)) {
    const nextLedger = recordLedgerArticle(ledger, entry.guid, {
      status: 'sent',
      campaignId: campaign.id,
      brevoStatus: campaign.status,
      sentAt: now.toISOString(),
    }, now);
    await persist(stateDir, nextLedger, persistState, `Record reconciled newsletter send for ${entry.guid}`);
    return {
      mode,
      outcome: 'already_sent',
      title: entry.title,
      guid: entry.guid,
      campaignId: campaign.id,
      brevoStatus: campaign.status,
      emailsSent: 0,
    };
  }

  if (entry.status === 'draft_created' && campaign && String(campaign.status || 'draft') === 'draft') {
    return { resume: true, ledger };
  }

  const nextLedger = recordLedgerArticle(ledger, entry.guid, {
    status: 'send_uncertain',
    campaignId: campaign?.id || entry.campaignId || null,
    brevoStatus: campaign?.status || 'unknown',
  }, now);
  await persist(stateDir, nextLedger, persistState, `Record uncertain newsletter send for ${entry.guid}`);
  throw new Error('Previous production send is uncertain. sendNow was not retried.');
}

async function reconcileCampaign({ apiKey, guid, fetchImpl }) {
  const campaign = await findCampaignByName({
    apiKey,
    name: campaignLookupKey(guid),
    fetchImpl,
  });
  if (!campaign) return null;
  const details = await getEmailCampaign({
    apiKey,
    campaignId: campaign.id,
    fetchImpl,
  });
  return details || campaign;
}

export async function runProductionCycle({
  mode = 'production',
  stateDir,
  env = process.env,
  fetchImpl = fetch,
  feedItems,
  now = new Date(),
  persistState,
} = {}) {
  const automationEnabled = isAutomationEnabled(env);

  if (mode === 'production' && !automationEnabled) {
    return {
      mode,
      outcome: 'skipped',
      reason: 'NEWSLETTER_AUTOMATION_ENABLED is not true.',
      emailsSent: 0,
      campaignsCreated: 0,
    };
  }

  let ledger = await readLedgerFile(stateDir);
  if (!ledger) {
    throw new Error('Production state is missing or corrupted.');
  }
  requireInitializedLedger(ledger);
  let resumeGuid = null;

  if (mode === 'production') {
    const pending = Object.values(ledger.articles).filter((entry) =>
      ['draft_created', 'send_intent', 'send_pending', 'send_uncertain'].includes(entry.status),
    );
    if (pending.length > 1) {
      throw new Error('Duplicate prevention found multiple unfinished production campaigns.');
    }
    if (pending.length === 1) {
      const recovered = await recoverPendingArticle({
        entry: pending[0],
        ledger,
        stateDir,
        env,
        fetchImpl,
        now,
        persistState,
        mode,
      });
      if (!recovered?.resume) return recovered;
      ledger = recovered.ledger;
      resumeGuid = pending[0].guid;
    }
  }

  const { eligible, skipped } = await findEligibleArticles({
    ledger,
    feedItems,
    fetchImpl,
    now,
    resumeGuid,
  });

  if (resumeGuid && !eligible.some((article) => article.guid === resumeGuid)) {
    throw new Error('A draft campaign exists but the article is no longer eligible for delivery.');
  }
  if (resumeGuid) {
    eligible.splice(0, eligible.length, ...eligible.filter((article) => article.guid === resumeGuid));
  }

  if (eligible.length === 0) {
    return {
      mode,
      outcome: 'no_new_article',
      skippedCount: skipped.length,
      emailsSent: 0,
      campaignsCreated: 0,
    };
  }

  if (eligible.length > MAX_AUTOMATIC_ARTICLES_PER_RUN) {
    throw new Error(`Unexpected backlog of ${eligible.length} new articles. Automatic delivery stopped without sending.`);
  }

  const article = eligible[0];
  const postalAddress = requirePostalAddress(env);
  const html = assertNewsletterHtml(renderNewsletterHtml(article, {
    now,
    footerLocation: getFooterLocation(env),
    postalAddress,
  }));
  if (!html.includes(escapeHtml(postalAddress))) {
    throw new Error('Newsletter HTML is missing the production postal address.');
  }

  if (mode === 'dry-run') {
    return {
      mode,
      outcome: 'dry_run_ready',
      title: article.title,
      guid: article.guid,
      articleUrl: article.articleUrl,
      emailsSent: 0,
      campaignsCreated: 0,
    };
  }

  const apiKey = requireApiKey(env.BREVO_API_KEY);
  let nextLedger = ledger;
  let campaign = await reconcileCampaign({ apiKey, guid: article.guid, fetchImpl });

  if (campaign && String(campaign.name || '').startsWith('blog-newsletter-test:')) {
    throw new Error('Refusing to send a test campaign to production.');
  }

  if (campaign && campaignSendAccepted(campaign)) {
    nextLedger = recordLedgerArticle(nextLedger, article.guid, {
      status: 'sent',
      title: article.title,
      articleUrl: article.articleUrl,
      campaignId: campaign.id,
      brevoStatus: campaign.status,
      sentAt: now.toISOString(),
    }, now);
    await persist(stateDir, nextLedger, persistState, `Record reconciled newsletter send for ${article.guid}`);
    return {
      mode,
      outcome: 'already_sent',
      title: article.title,
      guid: article.guid,
      campaignId: campaign.id,
      brevoStatus: campaign.status,
      emailsSent: 0,
    };
  }

  if (campaign && ['send_intent', 'send_pending', 'send_uncertain'].includes(ledger.articles[article.guid]?.status)) {
    nextLedger = recordLedgerArticle(nextLedger, article.guid, {
      status: 'send_uncertain',
      title: article.title,
      articleUrl: article.articleUrl,
      campaignId: campaign.id,
      brevoStatus: campaign.status || 'unknown',
    }, now);
    await persist(stateDir, nextLedger, persistState, `Record uncertain newsletter send for ${article.guid}`);
    throw new Error('Previous production send is uncertain. sendNow was not retried.');
  }

  if (!campaign) {
    const payload = buildProductionCampaignPayload({
      name: campaignLookupKey(article.guid),
      subject: buildNewsletterSubject(),
      previewText: buildPreviewText(article),
      htmlContent: html,
    });

    try {
      const created = await createProductionEmailCampaign({ apiKey, payload, fetchImpl });
      campaign = { id: created.id, name: payload.name, status: 'draft' };
    } catch (error) {
      if (error instanceof BrevoError && error.ambiguous) {
        campaign = await reconcileCampaign({ apiKey, guid: article.guid, fetchImpl });
        if (!campaign) {
          throw new BrevoError('Campaign creation was uncertain and no matching campaign was found. Create was not retried.', {
            kind: 'ambiguous',
            ambiguous: true,
          });
        }
      } else {
        throw error;
      }
    }
  }

  const details = await getEmailCampaign({ apiKey, campaignId: campaign.id, fetchImpl });
  if (!campaignTargetsProductionList(details)) {
    throw new Error('Production campaign is not attached to subscriber list 3.');
  }
  if (String(details.name || campaign.name || '').startsWith('blog-newsletter-test:')) {
    throw new Error('Refusing to send a test campaign to production.');
  }

  nextLedger = recordLedgerArticle(nextLedger, article.guid, {
    status: 'draft_created',
    title: article.title,
    articleUrl: article.articleUrl,
    campaignId: campaign.id,
    brevoStatus: details.status || 'draft',
  }, now);
  await persist(stateDir, nextLedger, persistState, `Record newsletter draft for ${article.guid}`);

  nextLedger = recordLedgerArticle(nextLedger, article.guid, {
    status: 'send_intent',
    campaignId: campaign.id,
  }, now);
  await persist(stateDir, nextLedger, persistState, `Persist newsletter send intent for ${article.guid}`);

  let sendStatus;
  try {
    const sent = await sendCampaignNow({ apiKey, campaignId: campaign.id, fetchImpl });
    sendStatus = sent.status;
  } catch (error) {
    if (error instanceof BrevoError && error.ambiguous) {
      const recovered = await getEmailCampaign({ apiKey, campaignId: campaign.id, fetchImpl });
      if (campaignSendAccepted(recovered)) {
        nextLedger = recordLedgerArticle(nextLedger, article.guid, {
          status: 'sent',
          campaignId: campaign.id,
          brevoStatus: recovered.status,
          sentAt: now.toISOString(),
        }, now);
        await persist(stateDir, nextLedger, persistState, `Record confirmed newsletter send for ${article.guid}`);
        return {
          mode,
          outcome: 'sent',
          title: article.title,
          guid: article.guid,
          campaignId: campaign.id,
          brevoStatus: recovered.status,
          emailsSent: 1,
        };
      }
      nextLedger = recordLedgerArticle(nextLedger, article.guid, {
        status: 'send_uncertain',
        campaignId: campaign.id,
        brevoStatus: recovered?.status || 'unknown',
      }, now);
      await persist(stateDir, nextLedger, persistState, `Record uncertain newsletter send for ${article.guid}`);
      throw new BrevoError('Production send was uncertain. sendNow was not retried.', {
        kind: 'ambiguous',
        ambiguous: true,
      });
    }
    throw error;
  }

  const confirmed = await getEmailCampaign({ apiKey, campaignId: campaign.id, fetchImpl });
  if (!campaignSendAccepted(confirmed)) {
    nextLedger = recordLedgerArticle(nextLedger, article.guid, {
      status: 'send_uncertain',
      campaignId: campaign.id,
      brevoStatus: confirmed?.status || 'unknown',
    }, now);
    await persist(stateDir, nextLedger, persistState, `Record uncertain newsletter send for ${article.guid}`);
    throw new Error('Brevo did not confirm campaign delivery. sendNow was not retried.');
  }

  nextLedger = recordLedgerArticle(nextLedger, article.guid, {
    status: 'sent',
    campaignId: campaign.id,
    brevoStatus: confirmed.status,
    sendNowStatus: sendStatus,
    sentAt: now.toISOString(),
  }, now);
  await persist(stateDir, nextLedger, persistState, `Record newsletter send for ${article.guid}`);

  return {
    mode,
    outcome: 'sent',
    title: article.title,
    guid: article.guid,
    articleUrl: article.articleUrl,
    campaignId: campaign.id,
    brevoStatus: confirmed.status,
    sendNowStatus: sendStatus,
    emailsSent: 1,
    campaignsCreated: 1,
  };
}
