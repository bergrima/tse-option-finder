export type TimingMetric = {
  name: string;
  count: number;
  lastMs: number;
  medianMs: number;
  p95Ms: number;
};
const samples = new Map<string, number[]>();
const counts = new Map<string, number>();
const listeners = new Set<() => void>();
const empty: TimingMetric[] = [];
let snapshot = empty;

export function recordTiming(name: string, durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const values = [...(samples.get(name) ?? []), durationMs].slice(-100);
  samples.set(name, values);
  counts.set(name, (counts.get(name) ?? 0) + 1);
  snapshot = [...samples].map(([key, values]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return { name: key, count: counts.get(key)!, lastMs: values.at(-1)!,
      medianMs: (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2,
      p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
  });
  for (const listener of listeners) listener();
}

export const timingStore = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  getSnapshot: () => snapshot,
  getServerSnapshot: () => empty,
};
