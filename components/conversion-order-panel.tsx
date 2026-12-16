'use client';

import { DashboardInspectorItem } from '@/components/dashboard-inspector';

import { verifyOptionOrder, verifyUnderlyingOrder } from '@/lib/verify-order-quote';
import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { OptionRow } from '@/domain/market';
import { formatNumber, normalizePersian } from '@/lib/format';
import { checkExtension, connectionLabels, requestExtension, type RivasOrder } from '@/lib/rivas-extension';
import { conversionOrderCollateral, rivasCollateralLabel } from '@/lib/rivas-collateral';
import type { CollateralHolding, StrategyCollateralFilter } from '@/lib/strategy-collateral';
import { useRivasConnection } from '@/hooks/use-rivas-connection';
import { Button } from '@/components/ui/button';

export function ConversionOrderPanel({ call, put, active, callQuantity, putQuantity, underlyingAsk, underlyingAskVolume, ownsUnderlying, executableVolume, collateralFilter, collateralHolding, onClose }: {
  collateralFilter: StrategyCollateralFilter;
  collateralHolding?: CollateralHolding;
  call: OptionRow;
  put: OptionRow;
  active: boolean;
  callQuantity: number;
  putQuantity: number;
  underlyingAsk: number;
  underlyingAskVolume: number;
  ownsUnderlying: boolean;
  executableVolume: number;
  onClose: () => void;
}) {
  const [connection, setConnection] = useRivasConnection(true);
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  const units = callQuantity * (call.contractSize ?? 0);
  const validQuantity = (value: number) => Number.isSafeInteger(value) && value > 0;
  const ready = active && validQuantity(callQuantity) && validQuantity(putQuantity) &&
    putQuantity >= callQuantity && validQuantity(units) && put.contractSize === call.contractSize &&
    callQuantity <= call.bidVolume && putQuantity <= put.askVolume && executableVolume > 0 &&
    Number.isSafeInteger(call.bid) && call.bid > 0 && Number.isSafeInteger(put.ask) && put.ask > 0 &&
    (ownsUnderlying || Number.isSafeInteger(underlyingAsk) && underlyingAsk > 0 && units <= underlyingAskVolume);
  const saleCollateral = conversionOrderCollateral(collateralFilter, collateralHolding, call, callQuantity);
  const collateralLabel = saleCollateral ? rivasCollateralLabel(saleCollateral) : 'تضمین انتخاب‌شده معتبر نیست';
  const legs = [
    { key: 'stock', label: 'خرید دارایی پایه', side: 'buy', ticker: call.underlying, price: underlyingAsk, quantity: units },
    { key: 'put', label: 'خرید پوت', side: 'buy', ticker: put.ticker, price: put.ask, quantity: putQuantity },
    { key: 'call', label: 'فروش کال', side: 'sell', ticker: call.ticker, price: call.bid, quantity: callQuantity },
  ] as const;

  async function prepareOrder(order: RivasOrder) {
    if (!ready || sending || order.side === 'sell' && !saleCollateral) return;
    setSending(true);
    setStatus('در حال بررسی دوبارهٔ قیمت و حجم سرخط…');
    try {
      if (normalizePersian(order.ticker) === normalizePersian(call.underlying)) await verifyUnderlyingOrder(order, call.underlyingInsCode);
      else await verifyOptionOrder(order, normalizePersian(order.ticker) === normalizePersian(call.ticker) ? call : put);
      if (connection !== 'connected') {
        setConnection('checking');
        const result = await checkExtension(true);
        setConnection(result);
        if (result !== 'connected') {
          await navigator.clipboard.writeText(`${order.side === 'buy' ? 'خرید' : 'فروش'} ${order.ticker}\nقیمت: ${order.price}\nتعداد: ${order.quantity}${order.side === 'sell' ? `\nتضمین: ${collateralLabel}` : ''}`);
          setStatus('مشخصات سفارش کپی شد. می‌توانی آن را در فرم ریواس وارد کنی.');
          return;
        }
      }
      const result = await requestExtension('rivas-prepare', order);
      if (result?.ok) {
        setStatus(result.pendingLoad
          ? 'تب جدید ریواس باز شد. پس از بارگذاری، افزونه فرم سفارش را آماده می‌کند.'
          : 'پیش‌نویس به تب ریواس رسید. افزونه تضمین انتخاب‌شده را نیز در فرم اعمال می‌کند؛ نتیجه را در ریواس بررسی کن.');
      } else if (result?.error === 'rivas-refresh-required') {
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

  return <DashboardInspectorItem kind="orders"><section className="mt-4 rounded-xl border border-border bg-card p-4 scroll-mt-24" aria-label="آماده‌سازی سفارش کانورژن">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">کانورژن انتخاب‌شده · {normalizePersian(call.ticker)} / {normalizePersian(put.ticker)}</h3>
      <Button variant="ghost" size="sm" onClick={onClose}>بستن</Button>
    </div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      {legs.map(({ key, label, side, ticker, price, quantity }) => {
        const owned = key === 'stock' && ownsUnderlying;
        const legReady = ready && (side !== 'sell' || Boolean(saleCollateral));
        return <button key={key} type="button" disabled={!legReady || sending || owned}
          onClick={() => void prepareOrder({ side, ticker: normalizePersian(ticker), price, quantity, ...(side === 'sell' && saleCollateral ? { collateral: saleCollateral } : {}) })}
          data-order-side={side} className={`trade-action-button block rounded-lg border p-4 text-start transition-colors ${legReady && !sending && !owned ? 'cursor-pointer hover:bg-muted focus-visible:outline-2' : 'cursor-not-allowed opacity-50'} ${side === 'buy' ? 'border-emerald-500/50' : 'border-rose-500/50'}`}>
          <div className="flex items-center justify-between gap-2"><strong>{label}</strong><ArrowUpRight className="size-4" /></div>
          <div className="mt-2 font-bold">{normalizePersian(ticker)}</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <div><span className="text-xs text-muted-foreground">قیمت (ریال)</span><strong className="block">{owned ? '—' : formatNumber(price)}</strong></div>
            <div><span className="text-xs text-muted-foreground">{key === 'stock' ? 'تعداد واحد' : 'تعداد قرارداد'}</span><strong className="block">{formatNumber(quantity)}</strong></div>
          </div>
          <small className="trade-action-connection mt-3 block text-muted-foreground">{owned ? 'از دارایی موجود استفاده می‌شود؛ خرید مجدد لازم نیست.' : connection === 'connected' ? 'آماده‌سازی سفارش در ریواس' : 'اتصال به افزونه ریواس'}</small>
          {side === 'sell' && <small className="mt-1 block text-muted-foreground">تضمین خودکار: {collateralLabel}</small>}
        <span className="trade-action-cta" aria-hidden="true">آماده‌سازی در ریواس ↗</span>
        </button>;
      })}
    </div>
    {!ready && <p className="mt-2 text-sm text-muted-foreground">قیمت معتبر و حجم کافی برای همه پایه‌ها لازم است. تعداد قراردادها یا مبلغ سرمایه‌گذاری را بررسی کن.</p>}
    <p className="mt-2 text-xs text-muted-foreground">{connectionLabels[connection]} ثبت نهایی هر سفارش در ریواس انجام می‌شود.</p>
    <output aria-live="polite" className="mt-1 block text-xs">{status}</output>
  </section></DashboardInspectorItem>;
}
