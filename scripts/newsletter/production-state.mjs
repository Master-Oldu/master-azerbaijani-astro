import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PRODUCTION_STATE_FILE } from './constants.mjs';

const ALLOWED_STATUSES = new Set([
  'historical_skipped',
  'draft_created',
  'send_intent',
  'send_pending',
  'send_uncertain',
  'send_failed',
  'sent',
]);

export function createUninitializedLedger() {
  return {
    version: 1,
    initialized: false,
    initializedAt: null,
    articles: {},
  };
}

export function validateLedger(ledger) {
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) {
    throw new Error('Production state is missing or corrupted.');
  }
  if (ledger.version !== 1) {
    throw new Error('Production state is missing or corrupted.');
  }
  if (typeof ledger.initialized !== 'boolean') {
    throw new Error('Production state is missing or corrupted.');
  }
  if (!ledger.articles || typeof ledger.articles !== 'object' || Array.isArray(ledger.articles)) {
    throw new Error('Production state is missing or corrupted.');
  }
  if (ledger.initialized && !ledger.initializedAt) {
    throw new Error('Production state is missing or corrupted.');
  }

  for (const [guid, entry] of Object.entries(ledger.articles)) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Production state is missing or corrupted.');
    }
    if (entry.guid !== guid || !entry.articleUrl || !ALLOWED_STATUSES.has(entry.status)) {
      throw new Error('Production state is missing or corrupted.');
    }
  }

  return ledger;
}

export function requireInitializedLedger(ledger) {
  const valid = validateLedger(ledger);
  if (!valid.initialized) {
    throw new Error('Production state is not initialized.');
  }
  return valid;
}

export async function readLedgerFile(stateDir) {
  const filePath = path.join(stateDir, PRODUCTION_STATE_FILE);
  try {
    const raw = await readFile(filePath, 'utf8');
    return validateLedger(JSON.parse(raw));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) {
      throw new Error('Production state is missing or corrupted.');
    }
    throw error;
  }
}

export async function writeLedgerFile(stateDir, ledger) {
  const valid = validateLedger(ledger);
  await mkdir(stateDir, { recursive: true });
  const filePath = path.join(stateDir, PRODUCTION_STATE_FILE);
  await writeFile(filePath, `${JSON.stringify(valid, null, 2)}\n`, 'utf8');
  return valid;
}

export function recordLedgerArticle(ledger, guid, entry, now = new Date()) {
  const next = validateLedger({
    ...ledger,
    articles: { ...ledger.articles },
  });
  const previous = next.articles[guid] || {};
  next.articles[guid] = {
    ...previous,
    ...entry,
    guid,
    articleUrl: entry.articleUrl || previous.articleUrl,
    createdAt: previous.createdAt || entry.createdAt || now.toISOString(),
    updatedAt: now.toISOString(),
  };
  return validateLedger(next);
}

export function isHistoricalOrProcessed(ledger, guid, articleUrl = guid) {
  if (!ledger?.articles || typeof ledger.articles !== 'object') return false;
  if (guid && ledger.articles[guid]) return true;

  const url = articleUrl || guid;
  return Object.values(ledger.articles).some((entry) => (
    entry?.guid === guid
    || entry?.guid === url
    || entry?.articleUrl === guid
    || entry?.articleUrl === url
  ));
}

export function isOnOrBeforeInitialization(article, ledger) {
  const initializedAt = Date.parse(ledger?.initializedAt || '');
  const pubDate = Date.parse(article?.pubDate || '');
  if (Number.isNaN(initializedAt) || Number.isNaN(pubDate)) {
    throw new Error('Production state is missing or corrupted.');
  }
  return pubDate <= initializedAt;
}
