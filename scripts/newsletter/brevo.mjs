import {
  BREVO_API_BASE,
  PRODUCTION_LIST_ID,
  SENDER_EMAIL,
  SENDER_NAME,
} from './constants.mjs';

const DEFAULT_TIMEOUT_MS = 20000;

export class BrevoError extends Error {
  constructor(message, { kind, status = 0, ambiguous = false } = {}) {
    super(message);
    this.name = 'BrevoError';
    this.kind = kind;
    this.status = status;
    this.ambiguous = ambiguous;
  }
}

function classifyStatus(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 400 || status === 404 || status === 405) return 'invalid';
  if (status >= 500) return 'server';
  return 'http';
}

async function readBody(response) {
  const text = await response.text();
  if (!text) return { text: '', json: null };
  try {
    return { text, json: JSON.parse(text) };
  } catch {
    return { text, json: null };
  }
}

export async function brevoRequest({
  apiKey,
  method,
  path,
  body,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(`${BREVO_API_BASE}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': apiKey,
      },
      body: body == null ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });

    const parsed = await readBody(response);
    if (!response.ok) {
      const kind = classifyStatus(response.status);
      const ambiguous = response.status >= 500;
      throw new BrevoError(`Brevo request failed with HTTP status ${response.status}.`, {
        kind,
        status: response.status,
        ambiguous,
      });
    }

    return {
      status: response.status,
      json: parsed.json,
      text: parsed.text,
    };
  } catch (error) {
    if (error instanceof BrevoError) throw error;
    throw new BrevoError('Brevo request failed because of a network error or timeout.', {
      kind: 'network',
      ambiguous: true,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function buildTestCampaignPayload({ name, subject, previewText, htmlContent }) {
  const payload = {
    name,
    sender: {
      name: SENDER_NAME,
      email: SENDER_EMAIL,
    },
    replyTo: SENDER_EMAIL,
    subject,
    previewText,
    htmlContent,
  };
  assertNoProductionRecipients(payload);
  return payload;
}

export function assertNoProductionRecipients(payload) {
  const lists = payload?.recipients?.listIds || payload?.recipients?.lists || [];
  if (Array.isArray(lists) && lists.map(Number).includes(PRODUCTION_LIST_ID)) {
    throw new Error('Test campaigns must not target the production subscriber list.');
  }
  if (payload?.recipients) {
    throw new Error('Test campaigns must not include production recipients.');
  }
  if (payload?.scheduledAt) {
    throw new Error('Test campaigns must not be scheduled.');
  }
  return payload;
}

export async function listEmailCampaigns({ apiKey, fetchImpl, timeoutMs } = {}) {
  const campaigns = [];
  let offset = 0;
  const limit = 100;

  while (true) {
    const result = await brevoRequest({
      apiKey,
      method: 'GET',
      path: `/emailCampaigns?type=classic&limit=${limit}&offset=${offset}&excludeHtmlContent=true`,
      fetchImpl,
      timeoutMs,
    });
    const page = Array.isArray(result.json?.campaigns) ? result.json.campaigns : [];
    campaigns.push(...page);
    if (page.length < limit) break;
    offset += limit;
  }

  return campaigns;
}

export async function findCampaignByName({ apiKey, name, fetchImpl, timeoutMs } = {}) {
  const campaigns = await listEmailCampaigns({ apiKey, fetchImpl, timeoutMs });
  return campaigns.find((campaign) => campaign?.name === name) || null;
}

export async function getEmailCampaign({ apiKey, campaignId, fetchImpl, timeoutMs } = {}) {
  const result = await brevoRequest({
    apiKey,
    method: 'GET',
    path: `/emailCampaigns/${campaignId}?excludeHtmlContent=true`,
    fetchImpl,
    timeoutMs,
  });
  return result.json;
}

export async function createEmailCampaign({ apiKey, payload, fetchImpl, timeoutMs } = {}) {
  assertNoProductionRecipients(payload);
  const result = await brevoRequest({
    apiKey,
    method: 'POST',
    path: '/emailCampaigns',
    body: payload,
    fetchImpl,
    timeoutMs,
  });

  const id = Number(result.json?.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new BrevoError('Brevo campaign creation returned an unclear response.', {
      kind: 'ambiguous',
      status: result.status,
      ambiguous: true,
    });
  }

  return { id };
}

export async function sendTestEmail({ apiKey, campaignId, testEmail, fetchImpl, timeoutMs } = {}) {
  if (!testEmail || typeof testEmail !== 'string') {
    throw new Error('A single test email address is required.');
  }

  const result = await brevoRequest({
    apiKey,
    method: 'POST',
    path: `/emailCampaigns/${campaignId}/sendTest`,
    body: { emailTo: [testEmail] },
    fetchImpl,
    timeoutMs,
  });

  if (result.status !== 204 && result.status !== 200) {
    throw new BrevoError('Brevo sendTest returned an unclear response.', {
      kind: 'ambiguous',
      status: result.status,
      ambiguous: true,
    });
  }

  return { status: result.status };
}

export function campaignTargetsProductionList(campaign) {
  const lists = campaign?.recipients?.lists || campaign?.recipients?.listIds || [];
  return Array.isArray(lists) && lists.map(Number).includes(PRODUCTION_LIST_ID);
}

export async function sendCampaignNow() {
  throw new Error('Production campaign sending is disabled in this phase.');
}
