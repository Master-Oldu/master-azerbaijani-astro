export const SITE_ORIGIN = 'https://masterazerbaijani.com';
export const RSS_FEED_URL = `${SITE_ORIGIN}/rss.xml`;
export const LOGO_URL = `${SITE_ORIGIN}/images/logo-1.png`;

export const BRAND = {
  navy: '#013a78',
  navyDeep: '#01284f',
  gold: '#a9782a',
  goldSoft: '#f6ead2',
  cream: '#f4efe6',
  paper: '#fffdf9',
  ink: '#1c2430',
  muted: '#5f584e',
  line: '#e4d8c4',
  white: '#ffffff',
};

export const SENDER_NAME = 'Master Azerbaijani';
export const SENDER_EMAIL = 'hello@masterazerbaijani.com';
export const NEWSLETTER_SUBJECT = 'New on the Master Azerbaijani Blog 🇦🇿';
export const UNSUBSCRIBE_HREF = '{{ unsubscribe }}';
export const FOOTER_DESCRIPTION =
  'Learn Azerbaijani with lessons, stories, and practical tips from a native speaker.';
export const DEFAULT_FOOTER_LOCATION = 'San Francisco, CA';
export const PRODUCTION_LIST_ID = 3;
export const BREVO_API_BASE = 'https://api.brevo.com/v3';
export const PRODUCTION_STATE_BRANCH = 'newsletter-production-state';
export const PRODUCTION_STATE_FILE = 'ledger.json';
export const TESTED_ARTICLE_GUID =
  'https://masterazerbaijani.com/blog/planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027/';
export const MAX_AUTOMATIC_ARTICLES_PER_RUN = 1;
export const SENT_CAMPAIGN_STATUSES = ['sent'];
export const PENDING_CAMPAIGN_STATUSES = ['queued', 'in_process'];
export const FAILED_CAMPAIGN_STATUSES = ['suspended', 'cancelled', 'cancelling'];

export function getFooterLocation(env = process.env) {
  const configured = typeof env.NEWSLETTER_FOOTER_LOCATION === 'string'
    ? env.NEWSLETTER_FOOTER_LOCATION.trim()
    : '';
  return configured || DEFAULT_FOOTER_LOCATION;
}

export function getPostalAddress(env = process.env) {
  return typeof env.NEWSLETTER_POSTAL_ADDRESS === 'string'
    ? env.NEWSLETTER_POSTAL_ADDRESS.trim()
    : '';
}

export function requirePostalAddress(env = process.env) {
  const address = getPostalAddress(env);
  if (!address) {
    throw new Error('NEWSLETTER_POSTAL_ADDRESS is missing. Production campaigns require a complete postal address.');
  }
  if (address.length < 12 || !/\d/.test(address) || !/[A-Za-z]/.test(address)) {
    throw new Error('NEWSLETTER_POSTAL_ADDRESS is incomplete. Provide a full postal address before production delivery.');
  }
  return address;
}

export function isAutomationEnabled(env = process.env) {
  return String(env.NEWSLETTER_AUTOMATION_ENABLED || '').trim().toLowerCase() === 'true';
}

export const COMING_SOON_MARKERS = [
  'Post Coming Soon',
  'This blog post will be published on:',
];
