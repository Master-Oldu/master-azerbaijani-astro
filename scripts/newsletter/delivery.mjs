import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchRssFeed } from './rss.mjs';
import { evaluateArticle } from './detect.mjs';
import { createEmptyLedger } from './ledger.mjs';
import { testCampaignLookupKey } from './ledger.mjs';
import { SENDER_EMAIL, SENDER_NAME } from './constants.mjs';
import { readTestDeliveryConfig, redactSecrets } from './config.mjs';
import { acquireRunLock } from './lock.mjs';
import {
  BrevoError,
  buildTestCampaignPayload,
  campaignTargetsProductionList,
  createEmailCampaign,
  findCampaignByName,
  getEmailCampaign,
  sendCampaignNow,
  sendTestEmail,
} from './brevo.mjs';
import { readTestState, recordTestArticle, writeTestState } from './state.mjs';

export const DEFAULT_SLUG = 'planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027';
export const DEFAULT_PREVIEW_PATH = 'tmp/newsletter-preview-dec-30.html';
export const DEFAULT_LOCK_PATH = 'tmp/newsletter-run.lock';
export const DEFAULT_TEST_STATE_PATH = 'tmp/newsletter-test-state.json';
export const PRODUCTION_LEDGER_PATH = 'data/newsletter-ledger.json';

function findArticleBySlug(items, slug) {
  const expectedPath = `/blog/${slug}/`;
  return items.find((item) => {
    try {
      return new URL(item.articleUrl).pathname === expectedPath;
    } catch {
      return false;
    }
  }) || null;
}

async function writePreview(outputPath, html, metadata) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, 'utf8');
  await writeFile(`${outputPath}.json`, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
}

async function resolveReadyArticle({
  slug,
  now,
  fetchImpl,
  feedItems,
  verifyPublished,
}) {
  const items = feedItems || await fetchRssFeed(undefined, fetchImpl);
  const article = findArticleBySlug(items, slug);
  if (!article) {
    throw new Error(`No RSS item found for slug ${slug}.`);
  }

  const result = await evaluateArticle(article, {
    ledger: createEmptyLedger(),
    now,
    fetchImpl,
    verifyPublished,
    ignoreProductionLedger: true,
  });

  if (result.status !== 'ready') {
    throw new Error(`Article is not ready: ${result.status} (${result.reasons.join('; ')})`);
  }

  return result;
}

async function recoverCreatedCampaign({ apiKey, name, fetchImpl, timeoutMs }) {
  const existing = await findCampaignByName({ apiKey, name, fetchImpl, timeoutMs });
  if (existing?.id) return existing;
  throw new BrevoError('Campaign creation was uncertain and no matching draft was found. Create was not retried.', {
    kind: 'ambiguous',
    ambiguous: true,
  });
}

export async function runDryRun({
  slug = DEFAULT_SLUG,
  outputPath = DEFAULT_PREVIEW_PATH,
  lockPath = DEFAULT_LOCK_PATH,
  now = new Date(),
  fetchImpl = fetch,
  feedItems,
  verifyPublished = true,
} = {}) {
  const lock = await acquireRunLock(lockPath);
  try {
    const result = await resolveReadyArticle({
      slug,
      now,
      fetchImpl,
      feedItems,
      verifyPublished,
    });
    const metadata = {
      mode: 'dry-run',
      senderName: SENDER_NAME,
      senderEmail: SENDER_EMAIL,
      title: result.article.title,
      subject: result.subject,
      previewText: result.previewText,
      guid: result.article.guid,
      articleUrl: result.article.articleUrl,
      outputPath: path.resolve(outputPath),
      productionLedgerUpdated: false,
      productionDeliveryDisabled: true,
      brevoCalls: 0,
      brevoStatus: null,
      testSendAccepted: false,
    };
    await writePreview(outputPath, result.html, metadata);
    return { ...metadata, html: result.html, article: result.article };
  } finally {
    await lock.release();
  }
}

export async function runTestDelivery({
  slug = DEFAULT_SLUG,
  outputPath = DEFAULT_PREVIEW_PATH,
  lockPath = DEFAULT_LOCK_PATH,
  testStatePath = DEFAULT_TEST_STATE_PATH,
  env = process.env,
  now = new Date(),
  fetchImpl = fetch,
  feedItems,
  verifyPublished = true,
  timeoutMs,
  ephemeralRunner = false,
} = {}) {
  const { apiKey, testEmail } = readTestDeliveryConfig(env);
  const lock = await acquireRunLock(lockPath);
  let campaignIdForSummary = null;

  try {
    const result = await resolveReadyArticle({
      slug,
      now,
      fetchImpl,
      feedItems,
      verifyPublished,
    });

    const lookupName = testCampaignLookupKey(result.article.guid);
    const testState = ephemeralRunner
      ? { version: 1, articles: {} }
      : await readTestState(testStatePath);
    const previous = testState.articles[result.article.guid];

    if (!ephemeralRunner && previous?.status === 'send_uncertain') {
      throw new Error('A previous test send had an uncertain result. sendTest was not retried.');
    }
    if (!ephemeralRunner && previous?.status === 'create_uncertain') {
      throw new Error('A previous campaign create had an uncertain result. Create was not retried.');
    }

    let campaign = await findCampaignByName({
      apiKey,
      name: lookupName,
      fetchImpl,
      timeoutMs,
    });

    if (!campaign) {
      const payload = buildTestCampaignPayload({
        name: lookupName,
        subject: result.subject,
        previewText: result.previewText,
        htmlContent: result.html,
      });

      try {
        const created = await createEmailCampaign({
          apiKey,
          payload,
          fetchImpl,
          timeoutMs,
        });
        campaign = { id: created.id, name: lookupName };
      } catch (error) {
        if (error instanceof BrevoError && error.ambiguous) {
          try {
            campaign = await recoverCreatedCampaign({
              apiKey,
              name: lookupName,
              fetchImpl,
              timeoutMs,
            });
          } catch (recoveryError) {
            if (!ephemeralRunner) {
              await writeTestState(testStatePath, recordTestArticle(testState, result.article.guid, {
                status: 'create_uncertain',
                lookupName,
              }));
            }
            throw recoveryError;
          }
        } else {
          throw error;
        }
      }
    }

    const campaignId = Number(campaign.id);
    campaignIdForSummary = campaignId;
    const details = await getEmailCampaign({
      apiKey,
      campaignId,
      fetchImpl,
      timeoutMs,
    });
    if (campaignTargetsProductionList(details)) {
      throw new Error('Refusing to send a test because the campaign targets the production list.');
    }

    if (!ephemeralRunner && previous?.status === 'test_sent' && Number(previous.campaignId) === campaignId) {
      const metadata = {
        mode: 'test',
        title: result.article.title,
        senderName: SENDER_NAME,
        senderEmail: SENDER_EMAIL,
        subject: result.subject,
        previewText: result.previewText,
        guid: result.article.guid,
        articleUrl: result.article.articleUrl,
        campaignId,
        testRecipientConfigured: true,
        productionLedgerUpdated: false,
        productionDeliveryDisabled: true,
        sendTestSkipped: true,
        brevoStatus: null,
        testSendAccepted: false,
        reason: 'Test delivery already completed for this article.',
      };
      await writePreview(outputPath, result.html, metadata);
      return { ...metadata, html: result.html, article: result.article };
    }

    let sendResult;
    try {
      sendResult = await sendTestEmail({
        apiKey,
        campaignId,
        testEmail,
        fetchImpl,
        timeoutMs,
      });
    } catch (error) {
      if (error instanceof BrevoError && error.ambiguous) {
        if (!ephemeralRunner) {
          await writeTestState(testStatePath, recordTestArticle(testState, result.article.guid, {
            status: 'send_uncertain',
            campaignId,
            lookupName,
          }));
        }
        throw new BrevoError('Test send was uncertain. sendTest was not retried.', {
          kind: 'ambiguous',
          status: error.status,
          ambiguous: true,
        });
      }
      throw error;
    }

    if (!ephemeralRunner) {
      await writeTestState(testStatePath, recordTestArticle(testState, result.article.guid, {
        status: 'test_sent',
        campaignId,
        lookupName,
      }));
    }

    const metadata = {
      mode: 'test',
      title: result.article.title,
      senderName: SENDER_NAME,
      senderEmail: SENDER_EMAIL,
      subject: result.subject,
      previewText: result.previewText,
      guid: result.article.guid,
      articleUrl: result.article.articleUrl,
      campaignId,
      testRecipientConfigured: true,
      productionLedgerUpdated: false,
      productionDeliveryDisabled: true,
      sendNowCalled: false,
      brevoStatus: sendResult.status,
      testSendAccepted: true,
    };
    await writePreview(outputPath, result.html, metadata);
    return { ...metadata, html: result.html, article: result.article };
  } catch (error) {
    const safeMessage = redactSecrets(error.message, env);
    const wrapped = new Error(safeMessage);
    wrapped.kind = error.kind;
    wrapped.status = error.status;
    wrapped.ambiguous = error.ambiguous;
    wrapped.campaignId = campaignIdForSummary;
    throw wrapped;
  } finally {
    await lock.release();
  }
}

export async function runNewsletter(options = {}) {
  const mode = options.mode || 'dry-run';
  if (mode === 'dry-run') return runDryRun(options);
  if (mode === 'test') return runTestDelivery(options);
  if (mode === 'production') {
    throw new Error('Use the production newsletter workflow for automatic delivery.');
  }
  throw new Error(`Unsupported newsletter mode: ${mode}`);
}
