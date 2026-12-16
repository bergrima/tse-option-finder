'use client';

import { useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRivasConnection } from '@/hooks/use-rivas-connection';
import { formatNumber, normalizePersian } from '@/lib/format';
import { positionExitOrders, type PositionExitOrder } from '@/lib/position-exit-orders';
import type { currentPositionValue, OptionPosition } from '@/lib/positions';
import type { UnderlyingOrderBook } from '@/domain/market';
import { checkExtension, connectionLabels, requestExtension } from '@/lib/rivas-extension';
import { verifyOptionOrder, verifyUnderlyingOrder } from '@/lib/verify-order-quote';
import { isOptionTradingSession } from '@/lib/strike-reach';

async function verifyExitOrder(draft: PositionExitOrder) {
  if (!isOptionTradingSession(Date.now())) throw new Error('جلسهٔ پیوستهٔ معاملات آپشن بسته است.');
  if (draft.option) await verifyOptionOrder(draft.order, draft.option);
  else if (draft.insCode) await verifyUnderlyingOrder(draft.order, draft.insCode);
  else throw new Error('شناسهٔ معتبر نماد برای بررسی سفارش موجود نیست.');
}

export function PositionExitOrderPanel({ position, current, fundBook, onClose }: {
  position: OptionPosition;
  current: ReturnType<typeof currentPositionValue>;
  fundBook?: UnderlyingOrderBook;
  onClose: () => void;
}) {
  const [connection, setConnection] = useRivasConnection();
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const [status, setStatus] = useState('');
  const drafts = positionExitOrders(position, current, fundBook);
  const blocked = current.liveExitProfit === null || current.liveExitIssues.length > 0;

  const valid = (draft: PositionExitOrder) => !blocked &&
    Number.isSafeInteger(draft.order.price) && draft.order.price > 0 &&
    Number.isSafeInteger(draft.order.quantity) && draft.order.quantity > 0 &&
    Boolean(draft.option || draft.insCode);

  async function prepareOrder(draft: PositionExitOrder) {
    if (!valid(draft) || pending.current) return;
    pending.current = true;
    setSending(true);
    setStatus('در حال بررسی دوبارهٔ قیمت و حجم سرخط…');
    const order = { ...draft.order, ticker: normalizePersian(draft.order.ticker) };
    try {
      await verifyExitOrder(draft);
      if (connection !== 'connected') {
        setConnection('checking');
        const value = await checkExtension();
        setConnection(value);
        if (value !== 'connected') {
          await navigator.clipboard.writeText(`${order.side === 'buy' ? 'خرید' : 'فروش'} ${order.ticker}\nقیمت: ${order.price}\nتعداد: ${order.quantity}`);
          setStatus('مشخصات سفارش خروج کپی شد. می‌توانی آن را در فرم ریواس وارد کنی.');
          return;
        }
      }
      const reply = await requestExtension('rivas-prepare', order);
      if (reply?.ok) setStatus(reply.pendingLoad
        ? 'تب جدید ریواس باز شد. پس از بارگذاری، افزونه فرم سفارش را آماده می‌کند.'
        : 'پیش‌نویس خروج به تب ریواس رسید. نتیجه پرکردن فرم را در ریواس بررسی کن.');
      else if (reply?.error === 'rivas-refresh-required') setStatus('تب ریواس را با Ctrl+R تازه‌سازی کن؛ پیش‌نویس ذخیره شده و پس از بارگذاری اجرا می‌شود.');
      else {
        setConnection('unavailable');
        setStatus('افزونه پاسخ معتبر نداد. تب ریواس و اتصال افزونه را بررسی کن.');
      }
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'آماده‌سازی یا کپی سفارش خروج انجام نشد.');
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  return <section className="mt-4 rounded-xl border border-border bg-card p-4" aria-label="سفارش‌های خروج موقعیت">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">سفارش‌های خروج · {position.name}</h3>
      <Button variant="ghost" size="sm" onClick={onClose}>بستن</Button>
    </div>
    <p className="mt-2 text-xs text-muted-foreground">ابتدا پایه‌های فروش را با خرید ببند؛ پس از تأیید انجام معامله و آزادشدن تضمین در ریواس، پایه‌های خرید و دارایی پایه را بفروش. تعدادها بر اساس موقعیت ثبت‌شده هستند؛ اگر بخشی را بسته‌ای، قبل از سفارش بعدی موقعیت را ویرایش کن.</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {drafts.map((draft) => {
        const buy = draft.order.side === 'buy';
        const ready = valid(draft);
        return <button key={draft.key} type="button" disabled={!ready || sending}
          onClick={() => void prepareOrder(draft)}
          className={`block rounded-lg border p-4 text-start transition-colors ${buy ? 'border-emerald-500/50' : 'border-rose-500/50'} ${ready && !sending ? 'cursor-pointer hover:bg-muted focus-visible:outline-2' : 'cursor-not-allowed opacity-50'}`}>
          <div className="flex items-center justify-between gap-2"><strong className={buy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{buy ? 'خرید برای بستن پایهٔ فروش' : draft.kind === 'fund' ? 'فروش صندوق درآمد ثابت' : 'فروش برای بستن پایهٔ خرید'}</strong><ArrowUpRight className="size-4" /></div>
          <div className="mt-2 font-bold">{normalizePersian(draft.order.ticker)}</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <div><span className="text-xs text-muted-foreground">قیمت {buy ? 'Ask' : 'Bid'} (ریال)</span><strong className="block">{formatNumber(draft.order.price)}</strong></div>
            <div><span className="text-xs text-muted-foreground">{draft.kind === 'stock' || draft.kind === 'fund' ? 'تعداد سهم / واحد' : 'تعداد قرارداد'}</span><strong className="block">{formatNumber(draft.order.quantity)}</strong></div>
          </div>
          <small className="mt-3 block text-muted-foreground">{!ready ? 'آماده‌سازی سفارش به قیمت، حجم و دادهٔ معتبر نیاز دارد.' : connection === 'connected' ? 'آماده‌سازی سفارش در ریواس' : 'اتصال به افزونه ریواس'}</small>
        </button>;
      })}
    </div>
    {current.liveExitIssues.map((reason) => <p key={reason} className="mt-2 text-xs text-muted-foreground">{reason}</p>)}
    <p className="mt-3 text-xs text-muted-foreground">{connectionLabels[connection]} ثبت نهایی هر سفارش در ریواس انجام می‌شود. پس از انجام همهٔ معاملات، خروج واقعی را با دکمهٔ «خروج / سررسید» ثبت کن.</p>
    <output aria-live="polite" className="mt-1 block text-xs">{status}</output>
  </section>;
}
