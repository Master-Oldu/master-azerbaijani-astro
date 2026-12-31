import {
  BRAND,
  FOOTER_DESCRIPTION,
  LOGO_URL,
  NEWSLETTER_SUBJECT,
  SENDER_EMAIL,
  SENDER_NAME,
  SITE_ORIGIN,
  UNSUBSCRIBE_HREF,
  getFooterLocation,
} from './constants.mjs';
import { escapeHtml } from './escape.mjs';

export function formatPublicationDate(isoDate) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function buildNewsletterSubject() {
  return NEWSLETTER_SUBJECT;
}

export function buildPreviewText(article) {
  return article?.title ? String(article.title).trim() : '';
}

export function renderNewsletterHtml(article, {
  now = new Date(),
  footerLocation = getFooterLocation(),
  postalAddress = '',
} = {}) {
  const title = escapeHtml(article.title);
  const excerpt = escapeHtml(article.description);
  const articleUrl = escapeHtml(article.articleUrl);
  const coverImageUrl = escapeHtml(article.coverImageUrl);
  const publishedOn = escapeHtml(formatPublicationDate(article.pubDate));
  const previewText = escapeHtml(buildPreviewText(article));
  const year = now.getUTCFullYear();
  const location = escapeHtml(footerLocation);
  const postal = postalAddress ? escapeHtml(postalAddress) : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <title>${escapeHtml(NEWSLETTER_SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND.cream};color:${BRAND.ink};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    ${previewText}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${BRAND.cream};">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${BRAND.paper};border:1px solid ${BRAND.line};">
          <tr>
            <td style="background:${BRAND.paper};padding:24px 28px 16px;text-align:center;">
              <img src="${escapeHtml(LOGO_URL)}" alt="${escapeHtml(SENDER_NAME)}" width="220" style="display:block;margin:0 auto;width:220px;max-width:70%;height:auto;border:0;">
            </td>
          </tr>
          <tr>
            <td style="height:6px;background:${BRAND.gold};font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 28px 8px;font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.gold};">
              New on the blog
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 16px;">
              <img src="${coverImageUrl}" alt="${title}" width="544" style="display:block;width:100%;max-width:544px;height:auto;border:0;">
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 0;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.3;color:${BRAND.navyDeep};">
              ${title}
            </td>
          </tr>
          <tr>
            <td style="padding:10px 28px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:${BRAND.muted};">
              ${publishedOn}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 8px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:${BRAND.ink};">
              ${excerpt}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:20px 28px 32px;">
              <a href="${articleUrl}" style="display:inline-block;background:${BRAND.navy};color:${BRAND.white};font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:4px;border:2px solid ${BRAND.gold};">
                Read the full article
              </a>
            </td>
          </tr>
          <tr>
            <td style="background:${BRAND.navyDeep};padding:24px 28px;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;color:${BRAND.white};">
              <div style="font-weight:bold;margin-bottom:8px;">${escapeHtml(SENDER_NAME)}</div>
              <div>${escapeHtml(FOOTER_DESCRIPTION)}</div>
              <div style="margin-top:8px;">${location}</div>
              ${postal ? `<div style="margin-top:8px;">${postal}</div>` : ''}
              <div style="margin-top:8px;"><a href="${escapeHtml(SITE_ORIGIN)}/" style="color:${BRAND.goldSoft};text-decoration:underline;">masterazerbaijani.com</a></div>
              <div style="margin-top:8px;"><a href="mailto:${escapeHtml(SENDER_EMAIL)}" style="color:${BRAND.goldSoft};text-decoration:underline;">${escapeHtml(SENDER_EMAIL)}</a></div>
              <div style="margin-top:12px;">
                <a href="${UNSUBSCRIBE_HREF}" style="color:${BRAND.goldSoft};text-decoration:underline;">Unsubscribe</a>
              </div>
              <div style="margin-top:12px;color:${BRAND.goldSoft};">&copy; ${year} ${escapeHtml(SENDER_NAME)}. All rights reserved.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
}

export function assertNewsletterHtml(html) {
  if (typeof html !== 'string' || !html.includes(`href="${UNSUBSCRIBE_HREF}"`)) {
    throw new Error('Newsletter HTML is missing the Brevo unsubscribe link.');
  }
  if (!html.includes('https://masterazerbaijani.com/')) {
    throw new Error('Newsletter HTML is missing absolute site URLs.');
  }
  return html;
}
