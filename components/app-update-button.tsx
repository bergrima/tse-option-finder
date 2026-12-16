'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, LoaderCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { connectLocalUpdater, isLocalDashboard, type UpdateState } from '@/lib/local-update';

const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

export function AppUpdateButton() {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<UpdateState | null>(null);
  const [error, setError] = useState('');
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    // oxlint-disable-next-line react/react-compiler -- Resolve the browser-only origin after hydration.
    setLocal(isLocalDashboard(window.location.hostname, window.location.port));
    return () => { mounted.current = false; };
  }, []);
  async function update() {
    if (running.current) return;
    running.current = true;
    setOpen(true); setBusy(true); setError('');
    try {
      const session = await connectLocalUpdater();
      if (mounted.current) setState(session.initial);
      async function finishOperation() {
        // The helper survives frontend restarts. Poll it directly rather than
        // sending progress requests to the temporarily stopped dashboard.
        for (let i = 0; i < 1800; i++) {
          if (!mounted.current) return null;
          const next = await session.request('/status');
          setState(next);
          if (!next.busy) return next;
          await wait(1000);
        }
        throw new Error('عملیات طولانی شده است؛ برای دیدن نتیجه دوباره این دکمه را بزن.');
      }
      let next;
      if (session.initial.busy) next = await finishOperation();
      else {
        await session.request('/check', {});
        next = await finishOperation();
      }
      if (next?.phase === 'available') {
        await session.request('/install', { target: next.latest });
        next = await finishOperation();
      }
      if (next?.phase === 'updated' && !next.restartRequired) {
        await wait(2000);
        if (mounted.current) window.location.reload();
      }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'به‌روزرسانی انجام نشد.');
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (!local) return null;
  return <div className="relative">
    <Button variant="outline" size="lg" disabled={busy} onClick={() => void update()}>
      {busy ? <LoaderCircle className="animate-spin" /> : <Download />}
      <span>{busy ? 'در حال آپدیت برنامه…' : 'بررسی و نصب آپدیت'}</span>
    </Button>
    {open && <section aria-label="به‌روزرسانی برنامه از گیت‌هاب"
      className="absolute left-0 top-full z-50 mt-2 max-h-[70vh] w-[min(90vw,26rem)] overflow-auto rounded-xl border border-border bg-card p-4 text-sm text-card-foreground shadow-xl">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-bold">به‌روزرسانی برنامه از گیت‌هاب</h2>
        <Button variant="ghost" size="icon-sm" aria-label="بستن وضعیت آپدیت" disabled={busy} onClick={() => setOpen(false)}><X /></Button>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">بررسی و نصب آخرین انتشار پایدارِ تأییدشده؛ موقعیت‌ها و تاریخچهٔ مرورگر حفظ می‌شوند.</p>
      <output className={`block leading-7 ${error || state?.phase === 'error' ? 'text-rose-600 dark:text-rose-400' : ''}`}>
        {error || state?.message || 'اتصال به سرویس آپدیت محلی…'}
      </output>
      {state?.current && <p className="mt-2 text-xs">نسخهٔ فعلی: <bdi className="font-mono">{state.current.slice(0, 7)}</bdi></p>}
      {state?.latest && <p className="mt-1 text-xs">نسخهٔ گیت‌هاب: <bdi className="font-mono">{state.latest.slice(0, 7)}</bdi></p>}
      {state?.release && <p className="mt-1 text-xs">انتشار: <bdi>{state.release}</bdi> · {state.channel === 'preview' ? 'آزمایشی' : 'پایدار'}</p>}
      {state?.description && <p className="mt-2 break-words text-xs text-muted-foreground" dir="auto">{state.description}</p>}
      {!!state?.steps.length && <details className="mt-3 text-xs text-muted-foreground"><summary className="cursor-pointer">مراحل انجام‌شده</summary>
        <ol className="mt-2 list-inside list-decimal space-y-1">{state.steps.map((step, index) => <li key={`${index}:${step}`}>{step}</li>)}</ol>
      </details>}
      {state?.phase === 'updated' && !state.restartRequired && <p className="mt-3 text-xs text-emerald-600 dark:text-emerald-400">در حال بازکردن نسخهٔ جدید…</p>}
    </section>}
  </div>;
}
