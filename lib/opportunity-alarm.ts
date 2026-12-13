export const ALARM_QUOTE_MAX_AGE_MS = 15_000;
export const ALARM_REENTRY_COOLDOWN_MS = 30_000;

export type OpportunityAlarmState = {
  scope: string;
  matchingIds: string[];
  lastNotified: Record<string, number>;
};

export function isAlarmQuoteFresh(fetchedAt: string | undefined, now: number) {
  const age = now - Date.parse(fetchedAt ?? '');
  return Number.isFinite(age) && age >= -5_000 && age <= ALARM_QUOTE_MAX_AGE_MS;
}

// An unhealthy snapshot must not clear the previous matches: recovery alone is
// not a new opportunity. Sorting and price changes also must not repeat alerts.
export function evaluateOpportunityAlarm(previous: OpportunityAlarmState | null, {
  scope, matchingIds, healthy, now,
}: { scope: string; matchingIds: string[]; healthy: boolean; now: number }) {
  if (!healthy) return { state: previous, newIds: [] as string[] };
  const currentIds = [...new Set(matchingIds)].sort();
  const seen = new Set(previous?.scope === scope ? previous.matchingIds : []);
  const lastNotified = Object.fromEntries(Object.entries(previous?.lastNotified ?? {})
    .filter(([, time]) => now - time < ALARM_REENTRY_COOLDOWN_MS));
  const newIds = currentIds.filter(id => !seen.has(id) &&
    (lastNotified[id] === undefined || now - lastNotified[id] >= ALARM_REENTRY_COOLDOWN_MS));
  for (const id of newIds) lastNotified[id] = now;
  return { state: { scope, matchingIds: currentIds, lastNotified }, newIds };
}
