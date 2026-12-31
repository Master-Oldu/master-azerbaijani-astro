import { SITE_ORIGIN } from './constants.mjs';

const ARTICLE_PATH = /^\/blog\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/;
const IMAGE_PATH = /^\/images\/[A-Za-z0-9._-]+\.(?:png|jpe?g|gif|webp)$/i;

function parseHttpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function isValidArticleUrl(value) {
  const url = parseHttpsUrl(value);
  if (!url) return false;
  if (url.origin !== SITE_ORIGIN) return false;
  if (url.search || url.hash) return false;
  return ARTICLE_PATH.test(url.pathname);
}

export function isValidCoverImageUrl(value) {
  const url = parseHttpsUrl(value);
  if (!url) return false;
  if (url.origin !== SITE_ORIGIN) return false;
  if (url.search || url.hash) return false;
  return IMAGE_PATH.test(url.pathname);
}

export function parsePublicationDate(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function validateHistoricalArticle(article, { now = new Date() } = {}) {
  const errors = [];
  if (!article || typeof article !== 'object') {
    return { ok: false, errors: ['Article data is missing.'] };
  }

  const guid = typeof article.guid === 'string' ? article.guid.trim() : '';
  const title = typeof article.title === 'string' ? article.title.trim() : '';
  const description = typeof article.description === 'string' ? article.description.trim() : '';
  const articleUrl = typeof article.articleUrl === 'string' ? article.articleUrl.trim() : '';
  const coverImageUrl = typeof article.coverImageUrl === 'string' ? article.coverImageUrl.trim() : '';
  const pubDate = parsePublicationDate(article.pubDate);

  if (!guid) errors.push('GUID is missing.');
  else if (!isValidArticleUrl(guid)) errors.push('GUID is invalid.');
  if (!article.pubDate) errors.push('Publication date is missing.');
  else if (!pubDate) errors.push('Publication date is invalid.');
  if (!articleUrl) errors.push('Article URL is missing.');
  else if (!isValidArticleUrl(articleUrl)) errors.push('Article URL is invalid.');
  if (guid && articleUrl && guid !== articleUrl) {
    errors.push('GUID does not match the article URL.');
  }
  if (pubDate && pubDate.getTime() > now.getTime()) {
    errors.push('Article publication date is still in the future.');
  }

  return {
    ok: errors.length === 0,
    errors,
    article: {
      guid,
      title,
      description,
      pubDate: pubDate ? pubDate.toISOString() : '',
      articleUrl,
      coverImageUrl,
    },
  };
}

export function validateArticle(article, { now = new Date() } = {}) {
  const errors = [];
  if (!article || typeof article !== 'object') {
    return { ok: false, errors: ['Article data is missing.'] };
  }

  const guid = typeof article.guid === 'string' ? article.guid.trim() : '';
  const title = typeof article.title === 'string' ? article.title.trim() : '';
  const description = typeof article.description === 'string' ? article.description.trim() : '';
  const articleUrl = typeof article.articleUrl === 'string' ? article.articleUrl.trim() : '';
  const coverImageUrl = typeof article.coverImageUrl === 'string' ? article.coverImageUrl.trim() : '';
  const pubDate = parsePublicationDate(article.pubDate);

  if (!guid) errors.push('GUID is missing.');
  if (!title) errors.push('Title is missing.');
  if (!description) errors.push('Description is missing.');
  if (!article.pubDate) errors.push('Publication date is missing.');
  else if (!pubDate) errors.push('Publication date is invalid.');
  if (!articleUrl) errors.push('Article URL is missing.');
  else if (!isValidArticleUrl(articleUrl)) errors.push('Article URL is invalid.');
  if (!coverImageUrl) errors.push('Cover image URL is missing.');
  else if (!isValidCoverImageUrl(coverImageUrl)) errors.push('Cover image URL is invalid.');
  if (guid && articleUrl && guid !== articleUrl) {
    errors.push('GUID does not match the article URL.');
  }
  if (pubDate && pubDate.getTime() > now.getTime()) {
    errors.push('Article publication date is still in the future.');
  }

  return {
    ok: errors.length === 0,
    errors,
    article: {
      guid,
      title,
      description,
      pubDate: pubDate ? pubDate.toISOString() : '',
      articleUrl,
      coverImageUrl,
    },
  };
}
