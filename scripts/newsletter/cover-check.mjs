import { isValidCoverImageUrl } from './validate.mjs';

export async function verifyCoverImage(coverImageUrl, fetchImpl = fetch) {
  if (!isValidCoverImageUrl(coverImageUrl)) {
    return { ok: false, reason: 'invalid_cover_url' };
  }

  let response;
  try {
    response = await fetchImpl(coverImageUrl, {
      method: 'GET',
      headers: { accept: 'image/*' },
      redirect: 'follow',
    });
  } catch {
    return { ok: false, reason: 'cover_fetch_failed' };
  }

  if (!response.ok) {
    return { ok: false, reason: `cover_http_${response.status}` };
  }

  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    return { ok: false, reason: 'cover_not_image' };
  }

  return { ok: true, reason: 'accessible' };
}
