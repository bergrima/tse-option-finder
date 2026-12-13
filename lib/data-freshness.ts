export type FeedSource = {
  label: string;
  fetchedAt: string;
  healthy: boolean;
  error?: string;
};

export function dataFreshness(fetchedAt: string, now: number, healthy = true) {
  const timestamp = Date.parse(fetchedAt);
  const valid = Number.isFinite(timestamp) && timestamp <= now + 5_000;
  const seconds = valid ? Math.max(0, Math.floor((now - timestamp) / 1000)) : null;
  const status = seconds === null ? 'missing' : !healthy ? 'failed' : seconds >= 15 ? 'stale' : 'fresh';
  return { seconds, status } as const;
}

// The age of a combined feed is the age of its oldest constituent, never the
// time at which a cached response happened to reach this browser.
export function oldestQuoteTimestamp(rows: { quoteFetchedAt?: string }[]) {
  if (!rows.length) return '';
  let oldest = Infinity;
  for (const row of rows) {
    const time = Date.parse(row.quoteFetchedAt ?? '');
    if (!Number.isFinite(time)) return '';
    oldest = Math.min(oldest, time);
  }
  return new Date(oldest).toISOString();
}
