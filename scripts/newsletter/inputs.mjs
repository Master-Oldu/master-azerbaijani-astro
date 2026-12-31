const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseNewsletterMode(value) {
  const mode = typeof value === 'string' ? value.trim() : '';
  if (mode !== 'dry-run' && mode !== 'test') {
    throw new Error('Execution mode must be dry-run or test.');
  }
  return mode;
}

export function parseArticleSlug(value) {
  const slug = typeof value === 'string' ? value.trim() : '';
  if (!slug) {
    throw new Error('Article slug is missing.');
  }
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error('Article slug is invalid.');
  }
  return slug;
}

export function isEphemeralRunner(env = process.env) {
  return env.GITHUB_ACTIONS === 'true';
}
