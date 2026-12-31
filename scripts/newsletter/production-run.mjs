#!/usr/bin/env node
import path from 'node:path';
import { redactSecrets } from './config.mjs';
import { persistProductionState } from './git-state.mjs';
import { initializeProductionState, runProductionCycle } from './production.mjs';
import { appendFile } from 'node:fs/promises';

function readArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  if (index === -1 || index === process.argv.length - 1) return fallback;
  return process.argv[index + 1];
}

function summaryLines(result) {
  return [
    '## Automatic Blog Newsletter',
    '',
    `- **Execution mode:** ${result.mode || 'unknown'}`,
    `- **Outcome:** ${result.outcome || 'failed'}`,
    `- **Article title:** ${result.title || 'None'}`,
    `- **Campaign ID:** ${result.campaignId ?? 'Not created'}`,
    `- **Brevo status:** ${result.brevoStatus ?? 'Not called'}`,
    `- **Emails sent:** ${result.emailsSent ?? 0}`,
    `- **Automation enabled:** ${String(process.env.NEWSLETTER_AUTOMATION_ENABLED || '').trim().toLowerCase() === 'true' ? 'Yes' : 'No'}`,
    result.reason ? `- **Reason:** ${result.reason}` : '',
    result.failure ? `- **Failure:** ${result.failure}` : '',
    result.actionableCause ? `- **Actionable cause:** ${result.actionableCause}` : '',
  ].filter(Boolean).join('\n') + '\n';
}

async function writeSummary(result) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  await appendFile(process.env.GITHUB_STEP_SUMMARY, redactSecrets(summaryLines(result)), 'utf8');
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
  if (/uncertain|not retried/i.test(message)) {
    return 'Inspect the Brevo campaign before any further send. This run did not retry delivery.';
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
