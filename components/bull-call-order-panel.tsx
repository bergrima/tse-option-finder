'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { OptionRow } from '@/domain/market';
import type { sizeBullCallByMaxLoss } from '@/lib/bull-call-risk-sizing';
import { formatNumber, normalizePersian } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type RivasOrder = { side: 'buy' | 'sell'; ticker: string; price: number; quantity: number; collateralTicker?: string };
type ExtensionReply = {
  ok: boolean;
  version?: string;
  collateralSelection?: boolean;
  tabReuse?: boolean;
  deliveryAck?: boolean;
  pendingLoad?: boolean;
  draftQueued?: boolean;
  error?: string;
};
type ExtensionConnection = 'checking' | 'connected' | 'outdated' | 'unavailable' | 'unsupported-origin';

function requestExtension(type: 'rivas-ping' | 'rivas-prepare', order?: RivasOrder): Promise<ExtensionReply | null> {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    let lastReply: ExtensionReply | null = null;
    const timeout = window.setTimeout(() => finish(lastReply), type === 'rivas-ping' ? 4000 : 5000);
    const retry = type === 'rivas-ping' ? window.setInterval(send, 900) : undefined;
    function finish(result: ExtensionReply | null) {
      window.clearTimeout(timeout);
      if (retry !== undefined) window.clearInterval(retry);
      window.removeEventListener('message', receive);
      resolve(result);
    }
    function receive(event: MessageEvent) {
      if (event.source === window && event.origin === window.location.origin &&
          event.data?.source === 'option-finder-rivas-extension' && event.data.requestId === requestId) {
        const reply: ExtensionReply = event.data;
        if (reply.ok || !lastReply?.ok) lastReply = reply;
        if (type === 'rivas-prepare' ||
          (reply.ok && reply.collateralSelection && reply.tabReuse && reply.deliveryAck)) finish(reply);
      }
    }
    function send() {
      window.postMessage({ source: 'option-finder', type, requestId, order }, window.location.origin);
    }
    window.addEventListener('message', receive);
    send();
  });
}

async function checkExtension(): Promise<ExtensionConnection> {
  if (!['http://localhost:3000', 'http://127.0.0.1:3000'].includes(window.location.origin)) return 'unsupported-origin';
  const reply = await requestExtension('rivas-ping');
  if (!reply?.ok) return 'unavailable';
  return reply.collateralSelection && reply.tabReuse && reply.deliveryAck ? 'connected' : 'outdated';
}

const connectionLabels: Record<ExtensionConnection, string> = {
  checking: 'در حال بررسی اتصال افزونه ریواس…',
  connected: 'افزونه ریواس متصل است و فرم خرید یا فروش را آماده می‌کند.',
  outdated: 'نسخه نصب‌شده افزونه قدیمی است. در chrome://extensions روی Reload افزونه بزن و سپس همین صفحه را تازه‌سازی کن.',
  unavailable: 'از افزونه پاسخی دریافت نشد. روشن بودن افزونه در chrome://extensions را بررسی و همین صفحه را تازه‌سازی کن.',
  'unsupported-origin': 'این نشانی با افزونه سازگار نیست. Option Finder را از http://localhost:3000 در Chrome باز کن.',
};

export function BullCallOrderPanel({ long, short, active, sizing, budgetActive, onClose }: {
  long: OptionRow;
  short: OptionRow;
  active: boolean;
  sizing: ReturnType<typeof sizeBullCallByMaxLoss>;
  budgetActive: boolean;
  onClose: () => void;
}) {
  const [manualQuantity, setManualQuantity] = useState('1');
  const [status, setStatus] = useState('');
  const [connection, setConnection] = useState<ExtensionConnection>('checking');
  const extensionConnected = connection === 'connected';
  const [sending, setSending] = useState(false);
  useEffect(() => {
    let mounted = true;
    void checkExtension().then((result) => {
      if (mounted) setConnection(result);
    });
    return () => { mounted = false; };
  }, []);
  const depth = Math.floor(Math.min(long.askVolume, short.bidVolume));
  const quantity = budgetActive ? sizing?.quantity ?? 0 : Number(manualQuantity);
  const ready = active && Number.isSafeInteger(quantity) && quantity > 0 &&
    quantity <= depth && Number.isSafeInteger(long.ask) && long.ask > 0 && Number.isSafeInteger(short.bid) && short.bid > 0;

  async function copyOrder(side: 'buy' | 'sell', option: OptionRow, price: number) {
    const direction = side === 'buy' ? 'خرید' : 'فروش';
    try {
      const collateral = side === 'sell' ? `\nتضمین: موقعیت خرید ${normalizePersian(long.ticker)}` : '';
      await navigator.clipboard.writeText(`${direction} ${normalizePersian(option.ticker)}\nقیمت: ${price}\nتعداد قرارداد: ${quantity}${collateral}`);
      setStatus(`مشخصات سفارش ${direction} کپی شد. می‌توانی از تب باز ریواس استفاده کنی.`);
    } catch {
      setStatus('کپی خودکار انجام نشد. قیمت، نماد و تعداد را از همین کارت بردار.');
    }
  }

  async function prepareOrder(side: 'buy' | 'sell', option: OptionRow, price: number) {
    setSending(true);
    setStatus('در حال انتقال مشخصات سفارش به افزونه ریواس…');
    try {
      if (!extensionConnected) {
        setConnection('checking');
        const result = await checkExtension();
        setConnection(result);
        if (result !== 'connected') {
          await copyOrder(side, option, price);
          return;
        }
      }
      const result = await requestExtension('rivas-prepare', {
        side, ticker: normalizePersian(option.ticker), price, quantity,
        ...(side === 'sell' ? { collateralTicker: normalizePersian(long.ticker) } : {}),
      });
      if (result?.ok) {
        setStatus(result.pendingLoad
          ? 'تب جدید ریواس باز شد. پس از بارگذاری، افزونه فرم سفارش را آماده می‌کند.'
          : 'پیش‌نویس به افزونه داخل تب ریواس رسید. نتیجه پرکردن فرم را در ریواس بررسی کن.');
      } else if (result?.error === 'rivas-refresh-required') {
        setStatus('تب ریواس اسکریپت فعال افزونه را ندارد. همان تب ریواس را با Ctrl+R تازه‌سازی کن؛ پیش‌نویس ذخیره شده و پس از بارگذاری اجرا می‌شود.');
      } else {
        setConnection('unavailable');
        setStatus('افزونه پاسخ معتبر نداد. تب ریواس و اتصال افزونه را بررسی کن.');
      }
    } finally {
      setSending(false);
    }
  }

  return <section className="mt-4 rounded-xl border border-border bg-card p-4 scroll-mt-24" aria-label="آماده‌سازی سفارش بول کال اسپرد">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">ترکیب انتخاب‌شده · {normalizePersian(long.ticker)} / {normalizePersian(short.ticker)}</h3>
      <Button variant="ghost" size="sm" onClick={onClose}>بستن</Button>
    </div>
    {!budgetActive && <label htmlFor="bull-call-contract-quantity" className="mt-3 grid max-w-44 gap-1 text-xs font-bold">
      تعداد جفت قرارداد
      <Input id="bull-call-contract-quantity" dir="ltr" type="number" min={1} step={1} max={Math.max(1, depth)} value={manualQuantity} onChange={(event) => setManualQuantity(event.target.value)} />
    </label>}
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {([
        { side: 'buy', option: long, price: long.ask, label: 'خرید کال اول' },
        { side: 'sell', option: short, price: short.bid, label: 'فروش کال دوم' },
      ] as const).map(({ side, option, price, label }) => <button key={side}
        type="button"
        disabled={!ready || sending}
        onClick={() => void prepareOrder(side, option, price)}
        className={`block rounded-lg border p-4 text-start transition-colors ${ready && !sending ? 'cursor-pointer hover:bg-muted focus-visible:outline-2' : 'cursor-not-allowed opacity-50'} ${side === 'buy' ? 'border-emerald-500/50' : 'border-rose-500/50'}`}>
        <div className="flex items-center justify-between gap-2">
          <strong className={side === 'buy' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{label}</strong>
          <ArrowUpRight className="size-4" />
        </div>
        <div className="mt-2 font-bold">{normalizePersian(option.ticker)}</div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <div><span className="text-muted-foreground text-xs">قیمت (ریال)</span><strong className="block">{formatNumber(price)}</strong></div>
          <div><span className="text-muted-foreground text-xs">تعداد قرارداد</span><strong className="block">{formatNumber(quantity)}</strong></div>
        </div>
        <small className="mt-3 block text-muted-foreground">{extensionConnected ? 'آماده‌سازی سفارش در ریواس' : 'اتصال به افزونه ریواس'}</small>
        {side === 'sell' && <small className="mt-1 block text-muted-foreground">تضمین: موقعیت خرید {normalizePersian(long.ticker)}</small>}
        {sizing && <small className="mt-1 block text-muted-foreground">{side === 'buy' ? 'پرداخت با کارمزد' : 'دریافت پس از کارمزد'}: {formatNumber(side === 'buy' ? sizing.buyPayment : sizing.sellProceeds)} ریال</small>}
      </button>)}
    </div>
    {sizing && <div className="mt-3 flex flex-wrap gap-4 text-sm">
      <span>حداکثر زیان: <strong className="text-rose-600">{formatNumber(sizing.maxLoss)} ریال</strong></span>
      <span>حداکثر سود: <strong>{formatNumber(sizing.maxProfit)} ریال</strong></span>
      <span>زیان هر جفت: <strong>{formatNumber(sizing.oneSpreadLoss)} ریال</strong></span>
      <span>ظرفیت سرخط: <strong>{formatNumber(sizing.depth)} قرارداد</strong></span>
    </div>}
    {!ready && <p className="mt-2 text-sm text-muted-foreground">قیمت معتبر و حجم کافی برای هر دو پایه لازم است. سقف زیان یا تعداد قرارداد را بررسی کن.</p>}
    <p className="mt-2 text-xs text-muted-foreground">{connectionLabels[connection]} قیمت و حجم با بازار تغییر می‌کند. پیش از ثبت نهایی، مشخصات هر پایه را بررسی کن.</p>
    <output aria-live="polite" className="mt-1 block text-xs">{status}</output>
  </section>;
}
