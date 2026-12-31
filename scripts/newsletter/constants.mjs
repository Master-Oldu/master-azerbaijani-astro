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

export function getFooterLocation(env = process.env) {
  const configured = typeof env.NEWSLETTER_FOOTER_LOCATION === 'string'
    ? env.NEWSLETTER_FOOTER_LOCATION.trim()
    : '';
  return configured || DEFAULT_FOOTER_LOCATION;
}

export const COMING_SOON_MARKERS = [
  'Post Coming Soon',
  'This blog post will be published on:',
];
