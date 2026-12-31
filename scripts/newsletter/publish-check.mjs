import { COMING_SOON_MARKERS } from './constants.mjs';
import { isValidArticleUrl } from './validate.mjs';

export function isComingSoonHtml(html) {
  if (typeof html !== 'string' || !html.trim()) return true;
  return COMING_SOON_MARKERS.some((marker) => html.includes(marker));
}

export async function verifyArticlePublished(articleUrl, fetchImpl = fetch) {
  if (!isValidArticleUrl(articleUrl)) {
    return { published: false, reason: 'invalid_article_url' };
  }

  let response;
  try {
    response = await fetchImpl(articleUrl, {
      headers: { accept: 'text/html' },
      redirect: 'follow',
    });
  } catch {
    return { published: false, reason: 'article_fetch_failed' };
  }

  if (!response.ok) {
    return { published: false, reason: `article_http_${response.status}` };
  }

  const html = await response.text();
  if (isComingSoonHtml(html)) {
    return { published: false, reason: 'coming_soon' };
  }

  return { published: true, reason: 'published' };
}
