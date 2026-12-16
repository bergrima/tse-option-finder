'use client';

import { useEffect, useId, useState } from 'react';
import type { UnderlyingOrderBook } from '@/domain/market';
import { fetchDeduped } from '@/lib/api-client';
import { checkExtension, requestExtension } from '@/lib/rivas-extension';
import { verifyUnderlyingOrder } from '@/lib/verify-order-quote';
import { formatNumber } from '@/lib/format';
import { DashboardInspectorItem } from '@/components/dashboard-inspector';
import { Input } from '@/components/ui/input';

export function FundPurchaseCard({ orderValue }: { orderValue: number }) {
  const fieldId = useId();
  const [symbol, setSymbol] = useState('');
  const [quote, setQuote] = useState<{ symbol: string; book: UnderlyingOrderBook } | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  const selectedSymbol = symbol.trim();
  const book = quote?.symbol === selectedSymbol ? quote.book : null;
  useEffect(() => {
    if (!selectedSymbol) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetchDeduped(`/api/underlying-quote?fundSymbol=${encodeURIComponent(selectedSymbol)}`, { signal: controller.signal, ttlMs: 1000 });
        const payload = await response.json() as UnderlyingOrderBook & { error?: string };
        if (!response.ok) throw new Error(payload.error || 'قیمت صندوق دریافت نشد.');
        if (!controller.signal.aborted) { setQuote({ symbol: selectedSymbol, book: payload }); setError(''); }
      } catch (reason) {
        if (!controller.signal.aborted) { setQuote(null); setError(reason instanceof Error ? reason.message : 'قیمت صندوق دریافت نشد.'); }
      } finally { if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), 5000); }
    }
    timer = setTimeout(() => void refresh(), 600);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [selectedSymbol]);
  const quantity = book && book.ask > 0 ? Math.floor(orderValue / book.ask) : 0;
  const ready = Boolean(book && !book.buyBlockedReason && Number.isSafeInteger(quantity) && quantity > 0 && quantity <= book.askVolume && Number.isSafeInteger(book.ask));
  async function prepare() {
    if (!ready || !book || sending) return;
    setSending(true);
    try {
      const order = { side: 'buy' as const, ticker: selectedSymbol, price: book.ask, quantity };
      await verifyUnderlyingOrder(order, book.insCode);
      if (await checkExtension(true) !== 'connected') {
        await navigator.clipboard.writeText(`خرید ${selectedSymbol}\nقیمت: ${order.price}\nتعداد: ${quantity}`);
        setStatus('مشخصات خرید صندوق کپی شد.');
      } else {
        const result = await requestExtension('rivas-prepare', order);
        setStatus(result?.ok ? 'پیش‌نویس خرید صندوق به ریواس ارسال شد؛ ثبت نهایی در کارگزاری انجام می‌شود.' : 'آماده‌سازی پیش‌نویس صندوق انجام نشد. تب ریواس را بررسی کن.');
      }
    } catch (reason) { setStatus(reason instanceof Error ? reason.message : 'آماده‌سازی سفارش انجام نشد.'); }
    finally { setSending(false); }
  }
  return <DashboardInspectorItem kind="orders"><section aria-label="خرید صندوق درآمد ثابت">
    <h3 className="font-bold">3 · خرید صندوق درآمد ثابت</h3>
    <p className="my-2 text-xs text-muted-foreground">مبلغ خریدِ محاسبه‌شدهٔ همین ردیف: <bdi>{formatNumber(orderValue)}</bdi> ریال</p>
    <label htmlFor={fieldId} className="grid gap-1 text-xs">نماد صندوق<Input id={fieldId} value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="مثلاً لبخند" maxLength={40} /></label>
    <button data-order-side="buy" className="trade-action-button entry-order-card mt-3" type="button" disabled={!ready || sending} onClick={() => void prepare()}><strong>خرید {selectedSymbol || 'صندوق انتخابی'}</strong><span>Ask: <bdi>{formatNumber(book?.ask)}</bdi> · تعداد: <bdi>{formatNumber(quantity)}</bdi> واحد</span><small className="trade-action-cta" aria-hidden="true">آماده‌سازی در ریواس ↗</small></button>
    <p className="mt-2 text-xs text-muted-foreground">فقط صندوق درآمد ثابت متناظر با نرخ واردشده را انتخاب کن؛ تعداد از مبلغ همین ردیف و Ask محاسبه می‌شود.</p>
    {error && <p className="mt-2 text-xs text-amber-500">{error}</p>}<output className="mt-2 block text-xs" aria-live="polite">{status}</output>
  </section></DashboardInspectorItem>;
}
