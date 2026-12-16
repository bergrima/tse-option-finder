'use client';

import { useId, useState } from 'react';
import type { OptionRow } from '@/domain/market';
import type { CollateralHolding, StrategyCollateralFilter } from '@/lib/strategy-collateral';
import { checkExtension, connectionLabels, requestExtension, type RivasOrder } from '@/lib/rivas-extension';
import { conversionOrderCollateral, rivasCollateralLabel } from '@/lib/rivas-collateral';
import { verifyOptionOrder, verifyUnderlyingOrder } from '@/lib/verify-order-quote';
import { formatNumber, normalizePersian } from '@/lib/format';
import { useRivasConnection } from '@/hooks/use-rivas-connection';
import { DashboardInspectorItem } from '@/components/dashboard-inspector';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function EntryOrderPanel({ option, active, covered = false, underlyingAsk = 0, underlyingAskVolume = 0, ownsUnderlying = false, ownedUnits = 0, collateralFilter, collateralHolding, onClose }: {
  option: OptionRow; active: boolean; covered?: boolean; underlyingAsk?: number; underlyingAskVolume?: number;
  ownsUnderlying?: boolean; ownedUnits?: number; collateralFilter?: StrategyCollateralFilter; collateralHolding?: CollateralHolding;
  onClose: () => void;
}) {
  const [quantityInput, setQuantityInput] = useState('1');
  const quantityId = useId();
  const [connection, setConnection] = useRivasConnection(true);
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  const quantity = Number(quantityInput);
  const units = quantity * (option.contractSize ?? 0);
  const collateral = covered && collateralFilter ? conversionOrderCollateral(collateralFilter, collateralHolding, option, quantity) : null;
  const price = covered ? option.bid : option.ask;
  const ready = active && Number.isSafeInteger(quantity) && quantity > 0 && Number.isSafeInteger(price) && price > 0 &&
    quantity <= (covered ? option.bidVolume : option.askVolume) && (!covered || Boolean(collateral) && Number.isSafeInteger(units) && units > 0 &&
      (ownsUnderlying ? units <= ownedUnits : Number.isSafeInteger(underlyingAsk) && underlyingAsk > 0 && units <= underlyingAskVolume));
  const legs: { label: string; stock?: boolean; order: RivasOrder }[] = [
    ...(covered && !ownsUnderlying ? [{ label: 'خرید دارایی پایه', stock: true, order: { side: 'buy' as const, ticker: normalizePersian(option.underlying), price: underlyingAsk, quantity: units } }] : []),
    { label: covered ? 'فروش کال' : option.type === 'call' ? 'خرید کال' : 'خرید پوت', order: {
      side: covered ? 'sell' : 'buy', ticker: normalizePersian(option.ticker), price, quantity,
      ...(covered && collateral ? { collateral } : {}),
    } },
  ];
  async function prepare(order: RivasOrder, stock = false) {
    if (!ready || sending) return;
    setSending(true);
    try {
      if (stock) await verifyUnderlyingOrder(order, option.underlyingInsCode);
      else await verifyOptionOrder(order, option);
      let connected = connection;
      if (connected !== 'connected') { connected = await checkExtension(true); setConnection(connected); }
      if (connected !== 'connected') {
        await navigator.clipboard.writeText(`${order.side === 'buy' ? 'خرید' : 'فروش'} ${order.ticker}\nقیمت: ${order.price}\nتعداد: ${order.quantity}${order.collateral ? `\nتضمین: ${rivasCollateralLabel(order.collateral)}` : ''}`);
        setStatus('مشخصات سفارش کپی شد؛ می‌توانی آن را در فرم ریواس وارد کنی.');
      } else {
        const result = await requestExtension('rivas-prepare', order);
        setStatus(result?.ok ? 'پیش‌نویس به ریواس ارسال شد؛ مشخصات و ثبت نهایی را در کارگزاری بررسی کن.' : result?.error === 'rivas-refresh-required' ? 'تب ریواس را تازه‌سازی کن و دوباره روی کارت بزن.' : 'آماده‌سازی پیش‌نویس در ریواس انجام نشد.');
      }
    } catch (reason) { setStatus(reason instanceof Error ? reason.message : 'آماده‌سازی سفارش انجام نشد.'); }
    finally { setSending(false); }
  }
  return <DashboardInspectorItem kind="orders"><section className="entry-order-panel" aria-label="کارت‌های سفارش ردیف انتخاب‌شده">
    <div className="flex items-center justify-between gap-2"><h3 className="font-bold">{option.ticker}</h3><Button variant="ghost" size="sm" onClick={onClose}>بستن</Button></div>
    <label htmlFor={quantityId} className="my-3 grid gap-1 text-xs">تعداد قرارداد<Input id={quantityId} inputMode="numeric" dir="ltr" value={quantityInput} onChange={(event) => setQuantityInput(event.target.value)} /></label>
    {covered && ownsUnderlying && <p className="my-2 text-xs text-muted-foreground">پوشش از دارایی موجود · {formatNumber(ownedUnits)} سهم آزاد</p>}
    <div className="grid gap-2">{legs.map(({ label, stock, order }) => <button key={label} type="button" data-order-side={order.side} className={`trade-action-button entry-order-card ${order.side === 'sell' ? 'entry-order-sell' : ''}`} disabled={!ready || sending} onClick={() => void prepare(order, stock)}>
      <strong>{label} · {order.ticker}</strong><span>قیمت: <bdi>{formatNumber(order.price)}</bdi> ریال</span><span>تعداد: <bdi>{formatNumber(order.quantity)}</bdi> {stock ? 'سهم / واحد' : 'قرارداد'}</span><small className="trade-action-cta" aria-hidden="true">آماده‌سازی در ریواس ↗</small>
    </button>)}</div>
    {!ready && <p className="my-2 text-xs text-amber-500">قیمت، حجم سرخط، تعداد و پوشش لازم برای این سفارش باید معتبر باشند.</p>}
    <p className="mt-2 text-xs text-muted-foreground">{connectionLabels[connection]}</p><output className="mt-2 block text-xs" aria-live="polite">{status}</output>
  </section></DashboardInspectorItem>;
}
