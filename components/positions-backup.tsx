'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { POSITION_STORAGE_KEY, positionPortfolioName } from '@/lib/positions';
import { decodePositionBackup, encodePositionBackup, encodeStoredPositionBackup, RECOVERY_STORAGE_KEY, type PositionLedger } from '@/lib/position-ledger';

function download(ledger: PositionLedger | string, prefix = 'option-finder-positions') {
  const contents = typeof ledger === 'string' ? encodeStoredPositionBackup(ledger) : encodePositionBackup(ledger);
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}-${new Date().toISOString().replaceAll(':', '-')}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PositionsBackup({ ledger, onRestore }: {
  ledger: PositionLedger;
  onRestore: (ledger: PositionLedger, mode: 'merge' | 'replace') => Promise<boolean>;
}) {
  const [preview, setPreview] = useState<{ name: string; ledger: PositionLedger } | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hasRecovery, setHasRecovery] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // oxlint-disable-next-line react/react-compiler -- Read browser-only recovery storage after hydration.
    try { setHasRecovery(!!window.localStorage.getItem(RECOVERY_STORAGE_KEY)); } catch { /* Export remains available. */ }
  }, []);
  const basketCount = preview ? new Set([...preview.ledger.positions, ...preview.ledger.history.map(item => item.position)]
    .map(positionPortfolioName).filter(Boolean)).size : 0;
  const fmt = (value: number) => value.toLocaleString('fa-IR');

  return <details className="my-4 rounded-xl border border-slate-200 bg-white p-4">
    <summary className="cursor-pointer text-sm font-bold">پشتیبان‌گیری و بازیابی موقعیت‌ها</summary>
    <p className="my-3 text-xs leading-6 text-muted-foreground">فایل شامل تمام موقعیت‌های فعال، تاریخچه، سبدها و اطلاعات تضمین است. روی دستگاهت دانلود می‌شود و به سرور ارسال نمی‌شود. اطلاعات همچنان در همین مرورگر ذخیره می‌شوند.</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={busy} onClick={() => {
        try {
          const raw = window.localStorage.getItem(POSITION_STORAGE_KEY);
          download(raw ?? ledger);
          setNotice('فایل پشتیبان برای دانلود آماده شد. آن را در جای مطمئن نگه دار.'); setError('');
        } catch { setError('خواندن اطلاعات برای تهیهٔ پشتیبان ممکن نشد.'); }
      }}>دانلود پشتیبان کامل</Button>
      <Button variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>انتخاب فایل برای بازیابی</Button>
      {hasRecovery && <Button variant="ghost" disabled={busy} onClick={() => {
        try {
          const raw = window.localStorage.getItem(RECOVERY_STORAGE_KEY);
          if (!raw) throw new Error();
          download(raw, 'option-finder-before-restore');
        } catch { setError('نسخهٔ قبل از بازیابی قابل خواندن نیست.'); }
      }}>دانلود نسخهٔ قبل از آخرین بازیابی</Button>}
      <input ref={inputRef} className="sr-only" type="file" accept=".json,application/json" aria-label="فایل پشتیبان موقعیت‌ها" disabled={busy}
        onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setPreview(null); setConfirmed(false); setError(''); setNotice(''); setBusy(true); setMode('merge');
          try {
            if (file.size > 10 * 1024 * 1024) throw new Error('حجم فایل باید حداکثر ۱۰ مگابایت باشد.');
            const restored = decodePositionBackup(await file.text());
            setPreview({ name: file.name, ledger: restored });
          } catch (reason) {
            setError(reason instanceof SyntaxError ? 'فایل JSON معتبر نیست.' : reason instanceof Error ? reason.message : 'فایل پشتیبان معتبر نیست.');
          } finally { setBusy(false); }
        }} />
    </div>
    {preview && <div className="mt-4 rounded-lg border border-slate-200 p-3 text-sm">
      <p className="break-all font-bold">{preview.name}</p>
      <p className="my-2">{fmt(preview.ledger.positions.length)} موقعیت فعال · {fmt(preview.ledger.history.length)} سابقه · {fmt(basketCount)} سبد</p>
      <label className="my-3 flex flex-wrap items-center gap-2">روش بازیابی
        <select className="rounded border p-2" value={mode} disabled={busy} onChange={event => { setMode(event.target.value as 'merge' | 'replace'); setConfirmed(false); }}>
          <option value="merge">ادغام؛ اطلاعات فعلی حفظ شود</option>
          <option value="replace">جایگزینی کامل با اطلاعات فایل</option>
        </select>
      </label>
      <p className="my-2 text-xs text-muted-foreground">در ادغام، موارد یکسان تکرار نمی‌شوند و موارد متفاوت با شناسهٔ یکسان بدون اجازه بازنویسی نمی‌شوند. پیش از هر بازیابی، نسخهٔ فعلی در همین مرورگر نگهداری می‌شود.</p>
      {mode === 'replace' && <label className="my-3 flex items-start gap-2 text-xs text-amber-900">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
        جایگزینی تمام {fmt(ledger.positions.length)} موقعیت فعال و {fmt(ledger.history.length)} سابقهٔ فعلی با محتوای فایل را تأیید می‌کنم.
      </label>}
      <div className="flex gap-2">
        <Button disabled={busy || (mode === 'replace' && !confirmed)} onClick={async () => {
          setBusy(true); setError('');
          try {
            if (await onRestore(preview.ledger, mode)) {
              setHasRecovery(true); setPreview(null); setConfirmed(false); setNotice('بازیابی با موفقیت انجام شد.');
            }
          } catch (reason) { setError(reason instanceof Error ? reason.message : 'بازیابی انجام نشد.'); }
          finally { setBusy(false); }
        }}>{busy ? 'در حال بررسی…' : 'بازیابی فایل'}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setPreview(null)}>انصراف</Button>
      </div>
    </div>}
    {error && <p className="mt-3 text-sm text-rose-700" role="alert">{error}</p>}
    {notice && <output className="mt-3 block text-sm text-emerald-700">{notice}</output>}
  </details>;
}
