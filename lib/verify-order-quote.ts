import type { OptionRow, OptionsApiResponse, UnderlyingOrderBook } from '../domain/market';
import { fetchDeduped } from './api-client';
import { dataFreshness } from './data-freshness';

type Draft = { side: 'buy' | 'sell'; price: number; quantity: number };

export function assertCurrentOrderQuote(draft: Draft, quote: {
  price: number; volume: number; fetchedAt: string; blocked?: boolean;
}, now = Date.now()) {
  if (!Number.isSafeInteger(draft.quantity) || draft.quantity <= 0 || !Number.isSafeInteger(draft.price) || draft.price <= 0) {
    throw new Error('قیمت یا تعداد سفارش معتبر نیست.');
  }
  if (dataFreshness(quote.fetchedAt, now).status !== 'fresh' || quote.blocked) {
    throw new Error('دادهٔ تازه و قابل معامله دریافت نشد؛ سفارش آماده نشد. دوباره به‌روزرسانی کن.');
  }
  if (quote.price !== draft.price || !Number.isFinite(quote.volume) || quote.volume < draft.quantity) {
    throw new Error('قیمت یا حجم سرخط تغییر کرده است؛ جدول را به‌روزرسانی کن و سفارش را دوباره بررسی کن.');
  }
}

export async function verifyOptionOrder(draft: Draft, option: OptionRow) {
  const response = await fetchDeduped('/api/options', { ttlMs: 0 });
  if (!response.ok) throw new Error('بررسی دوبارهٔ قیمت آپشن ممکن نشد؛ سفارش آماده نشد.');
  const payload = await response.json() as OptionsApiResponse;
  if (payload.meta.warnings?.length) throw new Error('منبع آپشن‌ها پاسخ کامل و مطمئن نداد؛ سفارش آماده نشد.');
  const current = payload.data.find(row => row.id === option.id);
  if (!current) throw new Error('قرارداد در دادهٔ جدید پیدا نشد؛ سفارش آماده نشد.');
  if (current.ticker !== option.ticker || current.underlyingInsCode !== option.underlyingInsCode ||
    current.maturity !== option.maturity || current.market !== option.market ||
    current.type !== option.type || current.strikePrice !== option.strikePrice ||
    current.contractSize !== option.contractSize || current.daysToMaturity < 0) {
    throw new Error('مشخصات قرارداد تغییر کرده است؛ جدول را به‌روزرسانی کن.');
  }
  assertCurrentOrderQuote(draft, {
    price: draft.side === 'buy' ? current.ask : current.bid,
    volume: draft.side === 'buy' ? current.askVolume : current.bidVolume,
    fetchedAt: current.quoteFetchedAt ?? '',
  });
}

export async function verifyUnderlyingOrder(draft: Draft, insCode: string) {
  const response = await fetchDeduped(`/api/underlying-quote?insCode=${encodeURIComponent(insCode)}`, { ttlMs: 0 });
  if (!response.ok) throw new Error('بررسی دوبارهٔ قیمت دارایی پایه ممکن نشد؛ سفارش آماده نشد.');
  const book = await response.json() as UnderlyingOrderBook;
  if (book.insCode !== insCode) throw new Error('شناسهٔ دارایی پایه با سفارش همخوانی ندارد.');
  assertCurrentOrderQuote(draft, {
    price: draft.side === 'buy' ? book.ask : book.bid ?? 0,
    volume: draft.side === 'buy' ? book.askVolume : book.bidVolume ?? 0,
    fetchedAt: book.fetchedAt,
    blocked: draft.side === 'buy' ? !!book.buyBlockedReason : !!book.sellBlockedReason,
  });
}
