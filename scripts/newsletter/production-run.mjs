#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { redactSecrets } from './config.mjs';
import { persistProductionState } from './git-state.mjs';
import { initializeProductionState, runProductionCycle } from './production.mjs';
import { appendFile } from 'node:fs/promises';

function readArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  if (index === -1 || index === process.argv.length - 1) return fallback;
  return process.argv[index + 1];
}

export function buildProductionSummary(result, env = process.env) {
  const rows = [
    '## Automatic Blog Newsletter',
    '',
    `- **Execution mode:** ${result.mode || 'unknown'}`,
    `- **Outcome:** ${result.outcome || 'failed'}`,
    `- **Article title:** ${result.title || 'None'}`,
    `- **Campaign ID:** ${result.campaignId ?? 'Not created'}`,
    `- **Brevo status:** ${result.brevoStatus ?? 'Not called'}`,
    `- **Recipient delivery count:** Not reported`,
    `- **Automation enabled:** ${String(env.NEWSLETTER_AUTOMATION_ENABLED || '').trim().toLowerCase() === 'true' ? 'Yes' : 'No'}`,
  ];

  if (result.historicalCount != null) {
    rows.push(`- **Historical articles recorded:** ${result.historicalCount}`);
  }
  if (result.testedArticleExcluded != null) {
    rows.push(`- **Tested article excluded:** ${result.testedArticleExcluded ? 'Yes' : 'No'}`);
  }
  if (result.initializedAt) {
    rows.push(`- **Initialized at:** ${result.initializedAt}`);
  }
  if (result.reason) rows.push(`- **Reason:** ${result.reason}`);
  if (result.failure) rows.push(`- **Failure:** ${result.failure}`);
  if (result.actionableCause) rows.push(`- **Actionable cause:** ${result.actionableCause}`);

  return `${redactSecrets(rows.join('\n'), env)}\n`;
}

async function writeSummary(result) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  await appendFile(process.env.GITHUB_STEP_SUMMARY, buildProductionSummary(result), 'utf8');
}

function actionableCause(error) {
  const message = String(error?.message || 'Production newsletter run failed.');
  if (error?.kind === 'auth' || /HTTP status 401|HTTP status 403/.test(message)) {
    return 'Brevo rejected the API key. Confirm BREVO_API_KEY has email campaign permissions.';
  }
  if (/missing or corrupted|not initialized|already initialized/i.test(message)) {
    return message;
  }
  if (/backlog/i.test(message)) {
    return 'More than one new article was detected. No campaigns were sent. Review the backlog before the next run.';
  }
  if (/failed with status/i.test(message)) {
    return 'Brevo reported a failed campaign. Inspect the campaign before any further send. This run did not retry delivery.';
  }
  if (/uncertain|not retried/i.test(message)) {
    return 'Inspect the Brevo campaign before any further send. This run did not retry delivery.';
  }
  if (/list 3|segments|campaign name|draft immediately|separate schedule|recipients are missing/i.test(message)) {
    return 'The Brevo campaign failed strict recipient or schedule validation. sendNow was not called.';
  }
  if (/postal address/i.test(message)) {
    return 'Set NEWSLETTER_POSTAL_ADDRESS to a complete postal address before production delivery.';
  }
  if (/Cover image|article/i.test(message)) {
    return message;
  }
  return message;
}

async function main() {
  const mode = readArg('--mode', process.env.NEWSLETTER_MODE || 'production');
  const stateDir = path.resolve(readArg('--state-dir', process.env.NEWSLETTER_STATE_DIR || '.newsletter-state'));
  const persistState = process.env.GITHUB_ACTIONS === 'true' ? persistProductionState : null;

  if (!['initialize', 'dry-run', 'production'].includes(mode)) {
    throw new Error('Production workflow mode must be initialize, dry-run, or production.');
  }

  const result = mode === 'initialize'
    ? await initializeProductionState({ stateDir, persistState })
    : await runProductionCycle({ mode, stateDir, persistState });

  console.log(JSON.stringify({ event: 'newsletter_production_complete', ...result }));
  await writeSummary(result);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  main().catch(async (error) => {
    const message = redactSecrets(error.message);
    console.error(message);
    try {
      await writeSummary({
        mode: process.env.NEWSLETTER_MODE || 'unknown',
        outcome: 'failed',
        failure: message,
        actionableCause: actionableCause({ ...error, message }),
        emailsSent: 0,
      });
    } catch {
      // Summary writing must not hide the original failure.
    }
    process.exit(1);
  });
}
