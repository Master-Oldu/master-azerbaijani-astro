#!/usr/bin/env node
import { runNewsletter, DEFAULT_SLUG, DEFAULT_PREVIEW_PATH } from './delivery.mjs';
import { redactSecrets } from './config.mjs';
import { isEphemeralRunner, parseArticleSlug, parseNewsletterMode } from './inputs.mjs';
import { actionableCause, publicRunResult, writeWorkflowSummary } from './summary.mjs';

function readArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  if (index === -1 || index === process.argv.length - 1) return fallback;
  return process.argv[index + 1];
}

async function main() {
  const mode = parseNewsletterMode(readArg('--mode', process.env.NEWSLETTER_MODE || 'dry-run'));
  const slug = parseArticleSlug(readArg('--slug', process.env.NEWSLETTER_SLUG || DEFAULT_SLUG));
  const outputPath = readArg('--out', DEFAULT_PREVIEW_PATH);

  const result = await runNewsletter({
    mode,
    slug,
    outputPath,
    ephemeralRunner: isEphemeralRunner(),
  });
  const safe = publicRunResult(result);
  console.log(JSON.stringify({
    event: mode === 'dry-run' ? 'newsletter_dry_run_complete' : 'newsletter_test_complete',
    ...safe,
  }));
  await writeWorkflowSummary(safe);
}

main().catch(async (error) => {
  const message = redactSecrets(error.message);
  const failure = {
    mode: process.env.NEWSLETTER_MODE || 'unknown',
    title: 'Unavailable',
    campaignId: error.campaignId ?? null,
    brevoStatus: error.status || null,
    failure: message,
    actionableCause: actionableCause({ ...error, message }),
    testSendAccepted: false,
    productionLedgerUpdated: false,
  };
  console.error(message);
  try {
    await writeWorkflowSummary(failure);
  } catch {
    // Summary writing must not hide the original failure.
  }
  process.exit(1);
});
