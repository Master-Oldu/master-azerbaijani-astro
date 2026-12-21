import { getCollection } from 'astro:content';
import rss from '@astrojs/rss';
import fs from 'node:fs';
import path from 'node:path';

const RSS_TITLE = 'Master Azerbaijani';
const RSS_DESCRIPTION =
  'Learn Azerbaijani through practical language tips, cultural insights, and resources for everyday communication.';

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function getCoverEnclosure(coverImage, site) {
  if (typeof coverImage !== 'string') return undefined;

  const trimmed = coverImage.trim();
  if (!trimmed) return undefined;

  let pathname;
  try {
    pathname =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? new URL(trimmed).pathname
        : trimmed;
  } catch {
    return undefined;
  }

  if (!pathname.startsWith('/')) pathname = `/${pathname}`;

  const relativePath = pathname.replace(/^\/+/, '');
  if (!relativePath || relativePath.split('/').includes('..')) return undefined;

  const publicRoot = path.resolve(process.cwd(), 'public');
  const filePath = path.resolve(publicRoot, relativePath);
  if (filePath !== publicRoot && !filePath.startsWith(publicRoot + path.sep)) {
    return undefined;
  }

  const mimeType = MIME_BY_EXT[path.extname(filePath).toLowerCase()];
  if (!mimeType) return undefined;

  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) return undefined;

    return {
      url: new URL(pathname, site).href,
      length: stats.size,
      type: mimeType,
    };
  } catch {
    return undefined;
  }
}

export async function GET(context) {
  const posts = (await getCollection('blog'))
    .filter((post) => {
      if (import.meta.env.DEV) return true;
      return new Date(post.data.pubDate) <= new Date();
    })
    .sort((a, b) => new Date(b.data.pubDate) - new Date(a.data.pubDate));

  return rss({
    title: RSS_TITLE,
    description: RSS_DESCRIPTION,
    site: context.site,
    items: posts.map((post) => {
      const enclosure = getCoverEnclosure(post.data.coverImage, context.site);
      return {
        ...post.data,
        link: `/blog/${post.slug}/`,
        ...(enclosure ? { enclosure } : {}),
      };
    }),
  });
}
