import { decodeXmlEntities } from './escape.mjs';
import { RSS_FEED_URL } from './constants.mjs';

function firstTag(block, tagName) {
  const pattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i');
  const match = block.match(pattern);
  return match ? decodeXmlEntities(match[1].trim()) : '';
}

function enclosureUrl(block) {
  const match = block.match(/<enclosure\b([^>]*)\/?>/i);
  if (!match) return '';
  const urlMatch = match[1].match(/\burl\s*=\s*("([^"]*)"|'([^']*)')/i);
  return urlMatch ? decodeXmlEntities(urlMatch[2] || urlMatch[3] || '').trim() : '';
}

export function parseRssFeed(xml) {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new Error('RSS feed is empty.');
  }
  if (!/<rss[\s>]/i.test(xml) || !/<channel[\s>]/i.test(xml)) {
    throw new Error('RSS feed is missing an rss channel.');
  }

  const items = [];
  const itemPattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemPattern.exec(xml))) {
    const block = match[1];
    const guid = firstTag(block, 'guid');
    const link = firstTag(block, 'link');
    items.push({
      guid: guid || link,
      title: firstTag(block, 'title'),
      pubDate: firstTag(block, 'pubDate'),
      description: firstTag(block, 'description'),
      coverImageUrl: enclosureUrl(block),
      articleUrl: link,
    });
  }

  return items;
}

export async function fetchRssFeed(feedUrl = RSS_FEED_URL, fetchImpl = fetch) {
  const response = await fetchImpl(feedUrl, {
    headers: { accept: 'application/rss+xml, application/xml, text/xml' },
  });
  if (!response.ok) {
    throw new Error(`RSS feed request failed with HTTP status ${response.status}.`);
  }
  return parseRssFeed(await response.text());
}
