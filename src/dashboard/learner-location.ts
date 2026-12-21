/** Keep account ids in the fragment so hosting logs do not receive them. */
export function learnerHref(id: string): string {
  return `/dashboard/learners/view/#id=${encodeURIComponent(id)}`;
}

/**
 * Reads a learner id from the fragment, with a query-string fallback for older links.
 * A query id is rewritten into the fragment immediately so it does not stay in the address bar.
 */
export function readLearnerIdFromLocation(location: Location = window.location): string {
  const hash = location.hash.startsWith('#') ? location.hash.slice(1) : location.hash;
  const fromHash = new URLSearchParams(hash).get('id')?.trim() ?? '';
  if (fromHash) return fromHash;

  const fromQuery = new URLSearchParams(location.search).get('id')?.trim() ?? '';
  if (!fromQuery) return '';

  const next = `${location.pathname}#id=${encodeURIComponent(fromQuery)}`;
  window.history.replaceState(null, '', next);
  return fromQuery;
}
