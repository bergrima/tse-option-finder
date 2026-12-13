'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { dataFreshness, type FeedSource } from '@/lib/data-freshness';
import { timingStore } from '@/lib/performance-metrics';

const number = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 });
const labels = { fresh: 'به‌روز', stale: 'داده قدیمی', failed: 'ارتباط نامطمئن', missing: 'در انتظار داده' };

export function DataFreshness({ sources }: { sources: FeedSource[] }) {
  // Only this small status strip ticks; the market tables do not rerender on
  // behalf of the age counter.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    window.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('visibilitychange', tick); };
  }, []);
  return <div className="flex flex-wrap gap-2 text-xs" aria-label="تازگی داده‌های دریافتی">
    {sources.map(source => {
      const { seconds, status } = dataFreshness(source.fetchedAt, now ?? Number.NaN, source.healthy);
      return <div key={source.label} title={source.error || 'زمان از آخرین دریافت موفق از منبع؛ زمان آخرین معامله ممکن است متفاوت باشد.'}
        className={`rounded-lg border px-3 py-2 ${status === 'fresh' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
        <strong>{source.label}</strong> · {labels[status]}
        {seconds !== null && <span className="mr-2 tabular-nums">{number.format(seconds)} ثانیه از آخرین دریافت</span>}
        {source.error && <span className="mt-1 block max-w-xl text-[11px]">{source.error}</span>}
      </div>;
    })}
  </div>;
}

export function PerformanceDetails() {
  const metrics = useSyncExternalStore(timingStore.subscribe, timingStore.getSnapshot, timingStore.getServerSnapshot);
  return <details className="mt-2 text-xs text-muted-foreground">
    <summary className="cursor-pointer">سرعت دریافت و محاسبه</summary>
    <p className="my-2">زمان‌ها مربوط به همین نشست و حداکثر ۱۰۰ نمونهٔ اخیر هستند. دریافت دادهٔ تازه لزوماً به معنای انجام معاملهٔ جدید در بازار نیست.</p>
    {metrics.length ? <div className="overflow-x-auto"><table className="w-full max-w-2xl text-right tabular-nums">
      <thead><tr>{['بخش', 'آخرین (میلی‌ثانیه)', 'میانه', 'صدک ۹۵', 'تعداد اجرا'].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{metrics.map(metric => <tr key={metric.name}><td className="p-2">{metric.name}</td>
        {[metric.lastMs, metric.medianMs, metric.p95Ms, metric.count].map((value, i) => <td className="p-2" key={i}>{number.format(value)}</td>)}
      </tr>)}</tbody>
    </table></div> : <p>در انتظار اولین نمونه…</p>}
  </details>;
}

export function AnalysisStatus({ updating, error, updatedAt }: { updating: boolean; error: string; updatedAt: string }) {
  return <output className={`my-3 block rounded-lg border p-3 text-xs ${error ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 text-muted-foreground'}`}>
    {error ? `${updatedAt ? 'به‌روزرسانی محاسبه ناموفق بود؛ نتیجهٔ قبلی حفظ شده است.' : 'محاسبه ناموفق بود.'} ${error}`
      : updating ? 'در حال به‌روزرسانی محاسبات…'
      : updatedAt ? `محاسبه موفق · ${new Date(updatedAt).toLocaleTimeString('fa-IR')} · با ثابت ماندن ورودی‌ها، نتیجه دوباره استفاده می‌شود.`
      : 'در انتظار محاسبه'}
  </output>;
}
