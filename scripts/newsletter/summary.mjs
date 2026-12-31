import { appendFile } from 'node:fs/promises';
import { redactSecrets } from './config.mjs';

function line(label, value) {
  return `- **${label}:** ${value}`;
}

export function actionableCause(error) {
  const message = String(error?.message || 'Newsletter run failed.');
  if (error?.kind === 'auth' || /HTTP status 401|HTTP status 403/.test(message)) {
    return 'Brevo rejected the API key. Confirm BREVO_API_KEY is present and has email campaign permissions.';
  }
  if (error?.kind === 'rate_limit' || /HTTP status 429/.test(message)) {
    return 'Brevo rate-limited the request. Wait, then start a new manual run. This run did not retry.';
  }
  if (error?.ambiguous || error?.kind === 'network' || error?.kind === 'ambiguous') {
    return 'The Brevo response was uncertain. Inspect the test campaign in Brevo before starting another run. This run did not retry create or send.';
  }
  if (/HTTP status 400/.test(message)) {
    return 'Brevo rejected the request. Confirm BREVO_TEST_EMAIL is one valid address allowed for campaign tests.';
  }
  if (/BREVO_API_KEY|BREVO_TEST_EMAIL|slug|mode|secret/i.test(message)) {
    return message;
  }
  return message;
}

export function buildWorkflowSummary(result, env = process.env) {
  const rows = [
    '## Test Blog Newsletter',
    '',
    line('Article title', result.title || result.previewText || 'Unavailable'),
    line('Execution mode', result.mode || 'unknown'),
    line('Campaign ID', result.campaignId ?? 'Not created'),
    line('Brevo API response status', result.brevoStatus ?? 'Not called'),
    line('Test send accepted', result.testSendAccepted ? 'Yes' : 'No'),
    line('Production delivery', 'Disabled'),
    line('Production list 3', 'Not attached'),
    line('Production ledger updated', result.productionLedgerUpdated ? 'Yes' : 'No'),
  ];

  if (result.failure) {
    rows.push(line('Failure', result.failure));
    rows.push(line('Actionable cause', result.actionableCause || result.failure));
  }

  return `${redactSecrets(rows.join('\n'), env)}\n`;
}

export async function writeWorkflowSummary(result, env = process.env) {
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  await appendFile(summaryPath, buildWorkflowSummary(result, env), 'utf8');
}

export function publicRunResult(result) {
  return {
    mode: result.mode,
    title: result.title || result.previewText || '',
    subject: result.subject,
    previewText: result.previewText,
    guid: result.guid,
    articleUrl: result.articleUrl,
    campaignId: result.campaignId ?? null,
    brevoStatus: result.brevoStatus ?? null,
    testSendAccepted: Boolean(result.testSendAccepted),
    productionDeliveryDisabled: true,
    productionLedgerUpdated: false,
    brevoCalls: result.brevoCalls ?? (result.mode === 'dry-run' ? 0 : undefined),
  };
}
