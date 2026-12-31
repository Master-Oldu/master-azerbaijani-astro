#!/usr/bin/env node
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { runDryRun, DEFAULT_SLUG, DEFAULT_PREVIEW_PATH } from './delivery.mjs';

function readArg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  if (index === -1 || index === process.argv.length - 1) return fallback;
  return process.argv[index + 1];
}

async function main() {
  const slug = readArg('--slug', DEFAULT_SLUG);
  const outputPath = path.resolve(readArg('--out', DEFAULT_PREVIEW_PATH));
  const result = await runDryRun({ slug, outputPath });
  const mobilePath = outputPath.replace(/\.html$/i, '-mobile.html');
  await copyFile(outputPath, mobilePath);

  console.log(JSON.stringify({
    event: 'newsletter_preview_written',
    senderName: result.senderName,
    senderEmail: result.senderEmail,
    subject: result.subject,
    previewText: result.previewText,
    guid: result.guid,
    articleUrl: result.articleUrl,
    outputPath,
    mobilePath,
    productionLedgerUpdated: false,
    brevoCalls: 0,
  }));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
