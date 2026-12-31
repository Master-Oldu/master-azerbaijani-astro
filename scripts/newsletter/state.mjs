import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function createEmptyTestState() {
  return {
    version: 1,
    articles: {},
  };
}

export function normalizeTestState(state) {
  if (!state || typeof state !== 'object') return createEmptyTestState();
  return {
    version: 1,
    articles: state.articles && typeof state.articles === 'object' ? { ...state.articles } : {},
  };
}

export async function readJsonFile(filePath, fallback) {
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function writeJsonFile(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export async function readTestState(filePath) {
  return normalizeTestState(await readJsonFile(filePath, createEmptyTestState()));
}

export async function writeTestState(filePath, state) {
  await writeJsonFile(filePath, normalizeTestState(state));
}

export function recordTestArticle(state, guid, entry) {
  const next = normalizeTestState(state);
  next.articles[guid] = {
    ...entry,
    guid,
    recordedAt: entry.recordedAt || new Date().toISOString(),
  };
  return next;
}
