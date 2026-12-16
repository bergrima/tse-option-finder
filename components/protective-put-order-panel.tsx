'use client';

import { DashboardInspectorItem } from '@/components/dashboard-inspector';

import { verifyOptionOrder, verifyUnderlyingOrder } from '@/lib/verify-order-quote';
import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { UnderlyingOrderBook } from '@/domain/market';
import { protectivePutOrderDrafts, type ProtectivePutResult } from '@/lib/protective-put';
import { formatNumber, normalizePersian } from '@/lib/format';
import { checkExtension, connectionLabels, requestExtension } from '@/lib/rivas-extension';
import { useRivasConnection } from '@/hooks/use-rivas-connection';
import { Button } from '@/components/ui/button';

export function ProtectivePutOrderPanel({ result, assetVolume, book, onClose }: {
  result: ProtectivePutResult;
  assetVolume: number;
  book: UnderlyingOrderBook | null;
  onClose: () => void;
}) {
  const [connection, setConnection] = useRivasConnection();
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const { legs, reasons } = protectivePutOrderDrafts(result, assetVolume, book);

  async function prepareOrder(key: string) {
    const leg = legs.find(item => item.key === key);
    if (!leg || leg.disabled || sending) return;
    const order = { ...leg.order, ticker: normalizePersian(leg.order.ticker) };
    setSending(true);
    setStatus('در حال بررسی دوبارهٔ قیمت و حجم سرخط…');
    try {
      if (leg.key === 'stock') await verifyUnderlyingOrder(order, result.option.underlyingInsCode);
      else await verifyOptionOrder(order, result.option);
      if (connection !== 'connected') {
        setConnection('checking');
        const value = await checkExtension();
        setConnection(value);
        if (value !== 'connected') {
          await navigator.clipboard.writeText(`خرید ${order.ticker}\nقیمت: ${order.price}\nتعداد: ${order.quantity}`);
          setStatus('مشخصات سفارش کپی شد. می‌توانی آن را در فرم ریواس وارد کنی.');
          return;
        }
      }
      const reply = await requestExtension('rivas-prepare', order);
      if (reply?.ok) {
        setStatus(reply.pendingLoad
          ? 'تب جدید ریواس باز شد. پس از بارگذاری، افزونه فرم سفارش را آماده می‌کند.'
          : 'پیش‌نویس به تب ریواس رسید. نتیجه پرکردن فرم را در ریواس بررسی کن.');
      } else if (reply?.error === 'rivas-refresh-required') {
        setStatus('تب ریواس را با Ctrl+R تازه‌سازی کن؛ پیش‌نویس ذخیره شده و پس از بارگذاری اجرا می‌شود.');
      } else {
        setConnection('unavailable');
        setStatus('افزونه پاسخ معتبر نداد. تب ریواس و اتصال افزونه را بررسی کن.');
      }
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'انتقال یا کپی سفارش انجام نشد.');
    } finally {
      setSending(false);
    }
  }

  return <DashboardInspectorItem kind="orders"><section className="mt-4 rounded-xl border border-border bg-card p-4 scroll-mt-24" aria-label="آماده‌سازی سفارش پروتکتیو پوت">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">پروتکتیو پوت انتخاب‌شده · {normalizePersian(result.option.underlying)} / {normalizePersian(result.option.ticker)}</h3>
      <Button variant="ghost" size="sm" onClick={onClose}>بستن</Button>
    </div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {legs.map(leg => <button key={leg.key} type="button" disabled={leg.disabled || sending}
        onClick={() => void prepareOrder(leg.key)}
        data-order-side={leg.order.side} className={`trade-action-button block rounded-lg border border-emerald-500/50 p-4 text-start transition-colors ${leg.disabled || sending ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-muted focus-visible:outline-2'}`}>
        <div className="flex items-center justify-between gap-2"><strong className="text-emerald-600 dark:text-emerald-400">{leg.label}</strong><ArrowUpRight className="size-4" /></div>
        <div className="mt-2 font-bold">{normalizePersian(leg.order.ticker)}</div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <div><span className="text-xs text-muted-foreground">قیمت (ریال)</span><strong className="block">{formatNumber(leg.order.price)}</strong></div>
          <div><span className="text-xs text-muted-foreground">{leg.key === 'stock' ? 'تعداد سهم / واحد' : 'تعداد قرارداد'}</span><strong className="block">{formatNumber(leg.order.quantity)}</strong></div>
        </div>
        <small className={`mt-3 block text-muted-foreground ${leg.disabled ? '' : 'trade-action-connection'}`}>{leg.disabled ? leg.reasons.join(' · ') : connection === 'connected' ? 'آماده‌سازی سفارش در ریواس' : 'اتصال به افزونه ریواس'}</small>
      <span className="trade-action-cta" aria-hidden="true">آماده‌سازی در ریواس ↗</span>
      </button>)}
    </div>
    {reasons.length > 0 && <p className="mt-2 text-sm text-muted-foreground">{reasons.join(' · ')}</p>}
    <p className="mt-2 text-xs text-muted-foreground">اگر سهم را داری، فقط کارت خرید پوت را استفاده کن. خرید دارایی پایه اختیاری و با بهترین عرضه (Ask) است؛ مبنای محاسبات جدول، قیمت اعمال پوت است.</p>
    <p className="mt-2 text-xs text-muted-foreground">{connectionLabels[connection]} قیمت و حجم با بازار تغییر می‌کند. ثبت نهایی هر سفارش در ریواس انجام می‌شود.</p>
    <output aria-live="polite" className="mt-1 block text-xs">{status}</output>
  </section></DashboardInspectorItem>;
}
