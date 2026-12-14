import { getMaturityKey, type OptionRow, type UnderlyingOrderBook } from '@/domain/market';
import type { AssetKind } from '@/lib/financial-api';
import fees from '@/backend/financial_service/fees.json';
import type { RivasOrder } from './rivas-extension';

export const PROTECTIVE_PUT_FEES = {
  optionBuyTse: fees.option_buy_tse,
  optionBuyIfb: fees.option_buy_ifb,
  exercise: fees.option_exercise,
  stockTransferTax: fees.stock_settlement_tax,
} as const;

// قراردادهای اختیار سهام در این استراتژی همیشه معادل ۱۰۰۰ سهم هستند.
// مقدار contractSize خوراک بازار در بعضی پاسخ‌ها صفر/خالی یا با واحد ناسازگار است.
export const PROTECTIVE_PUT_CONTRACT_SIZE = 1_000;

type ProtectivePutInput = {
  assetVolume: number;
  spot: number;
  assetKind: AssetKind;
  underlyingBook?: Pick<UnderlyingOrderBook, 'tradingActive' | 'buyQueue' | 'sellQueue'> | null;
};

export type ProtectivePutResult = {
  id: string;
  option: OptionRow;
  maturityKey: string;
  contractsRequired: number;
  insuredVolume: number;
  premiumPerShare: number;
  premiumToSpotPercent: number;
  totalPremium: number;
  netExerciseProceedsPerShare: number;
  breakEven: number;
  maxLoss: number;
  breakEvenDistancePercent: number;
  maxLossDistancePercent: number;
  activeTrading: boolean;
  inactiveReasons: string[];
};

export function protectivePutMaxLossDistance(strike: number, spot: number) {
  if (!Number.isFinite(spot) || spot < 0) return Number.NaN;
  return spot <= strike ? 0 : (strike - spot) / spot * 100;
}

export function protectivePutPayoffAt(config: {
  strike: number; breakEven: number; units: number; exerciseCostTotal: number;
}, price: number, afterStrike = false) {
  const exercised = price < config.strike || (afterStrike && price === config.strike);
  return (Math.max(price, config.strike) - config.breakEven) * config.units -
    (exercised ? config.exerciseCostTotal : 0);
}

export function nearestProtectivePuts(rows: OptionRow[], spot: number) {
  if (!(spot > 0)) return [];
  const byMaturity = new Map<string, OptionRow[]>();
  for (const row of rows) {
    if (row.type !== 'put') continue;
    const key = getMaturityKey(row);
    const group = byMaturity.get(key) ?? [];
    group.push(row);
    byMaturity.set(key, group);
  }
  return [...byMaturity.values()].flatMap((group) => {
    const below = group
      .filter((row) => row.strikePrice < spot)
      .sort((a, b) => b.strikePrice - a.strikePrice)
      .slice(0, 2);
    const above = group
      .filter((row) => row.strikePrice > spot)
      .sort((a, b) => a.strikePrice - b.strikePrice)
      .slice(0, 2);
    return [...below, ...above].sort((a, b) => a.strikePrice - b.strikePrice);
  });
}

export function analyzeProtectivePut(option: OptionRow, input: ProtectivePutInput): ProtectivePutResult {
  const contractSize = PROTECTIVE_PUT_CONTRACT_SIZE;
  const contractsRequired = Math.ceil(input.assetVolume / contractSize);
  const insuredVolume = contractsRequired * contractSize;
  const optionFee = option.market === 'فرابورس'
    ? PROTECTIVE_PUT_FEES.optionBuyIfb
    : PROTECTIVE_PUT_FEES.optionBuyTse;
  const premiumPerShare = option.ask * (1 + optionFee);
  const totalPremium = premiumPerShare * insuredVolume;
  const transferTax = input.assetKind === 'stock' ? PROTECTIVE_PUT_FEES.stockTransferTax : 0;
  const netExerciseProceedsPerShare = option.strikePrice * (1 - PROTECTIVE_PUT_FEES.exercise - transferTax);
  // This screen measures insurance relative to the put strike. Historical
  // share purchase prices are deliberately not part of this reference model.
  const breakEven = option.strikePrice + premiumPerShare;
  const maxLoss = Math.max((breakEven - netExerciseProceedsPerShare) * input.assetVolume, 0);
  const inactiveReasons: string[] = [];
  if (!input.underlyingBook) inactiveReasons.push('وضعیت معاملات دارایی پایه در دسترس نیست');
  else if (input.underlyingBook.tradingActive !== true) inactiveReasons.push('معاملات دارایی پایه فعال نیست');
  if (!(option.ask > 0)) inactiveReasons.push('قیمت عرضه Put موجود نیست');
  if (!(option.askVolume > 0)) inactiveReasons.push('حجم عرضه Put صفر است');
  if (!(option.volume > 0)) inactiveReasons.push('حجم معاملات Put صفر است');
  if (input.assetVolume > 0 && input.assetVolume % contractSize !== 0) {
    inactiveReasons.push('حجم دارایی باید مضربی از اندازه قرارداد Put باشد');
  }
  if (contractsRequired > option.askVolume) inactiveReasons.push('حجم عرضه Put برای پوشش این تعداد سهم کافی نیست');
  if (!Number.isSafeInteger(input.assetVolume) || input.assetVolume <= 0) inactiveReasons.push('حجم دارایی معتبر نیست');
  if (!Number.isFinite(input.spot) || input.spot <= 0) inactiveReasons.push('قیمت دارایی پایه معتبر نیست');
  if (!Number.isFinite(option.strikePrice) || option.strikePrice <= 0) inactiveReasons.push('قیمت اعمال Put معتبر نیست');
  if (option.daysToMaturity < 0) inactiveReasons.push('سررسید Put گذشته است');
  return {
    id: option.id,
    option,
    maturityKey: getMaturityKey(option),
    contractsRequired,
    insuredVolume,
    premiumPerShare,
    premiumToSpotPercent: input.spot > 0 ? premiumPerShare / input.spot * 100 : Number.NaN,
    totalPremium,
    netExerciseProceedsPerShare,
    breakEven,
    maxLoss,
    breakEvenDistancePercent: input.spot > 0 ? (breakEven - input.spot) / input.spot * 100 : Number.NaN,
    maxLossDistancePercent: protectivePutMaxLossDistance(option.strikePrice, input.spot),
    activeTrading: inactiveReasons.length === 0,
    inactiveReasons,
  };
}

export function protectivePutOrderDrafts(result: ProtectivePutResult, assetVolume: number,
  book: UnderlyingOrderBook | null) {
  const { option, contractsRequired } = result;
  const reasons = [...result.inactiveReasons];
  if (!result.activeTrading && reasons.length === 0) reasons.push('ورود به این ترکیب فعال نیست');
  if (!Number.isSafeInteger(assetVolume) || assetVolume <= 0 || assetVolume % PROTECTIVE_PUT_CONTRACT_SIZE !== 0 ||
    !Number.isSafeInteger(contractsRequired) || contractsRequired <= 0 ||
    contractsRequired * PROTECTIVE_PUT_CONTRACT_SIZE !== assetVolume) reasons.push('حجم دارایی و تعداد قرارداد Put معتبر نیست');
  if (option.type !== 'put' || option.daysToMaturity < 0 || !Number.isSafeInteger(option.ask) || option.ask <= 0 ||
    !(option.askVolume >= contractsRequired)) reasons.push('قیمت، سررسید یا حجم عرضه Put برای سفارش معتبر نیست');
  if (!book || book.insCode !== option.underlyingInsCode || book.tradingActive !== true) reasons.push('وضعیت معاملات دارایی پایه تأیید نشده است');
  const stockReasons = [...reasons];
  if (book) {
    if (book.buyBlockedReason) stockReasons.push(book.buyBlockedReason);
    if (book.buyQueue || !Number.isSafeInteger(book.ask) || book.ask <= 0 || !(book.askVolume >= assetVolume)) {
      stockReasons.push('قیمت معتبر و حجم عرضه کافی برای خرید دارایی پایه لازم است');
    }
  }
  const ready = reasons.length === 0;
  return {
    ready, reasons: [...new Set(reasons)],
    legs: [
      { key: 'stock', label: 'خرید دارایی پایه (در صورت نیاز)', disabled: stockReasons.length > 0, reasons: [...new Set(stockReasons)],
        order: { side: 'buy', ticker: option.underlying, price: book?.ask ?? 0, quantity: assetVolume } satisfies RivasOrder },
      { key: 'put', label: 'خرید پوت', disabled: !ready, reasons: [...new Set(reasons)],
        order: { side: 'buy', ticker: option.ticker, price: option.ask, quantity: contractsRequired } satisfies RivasOrder },
    ],
  };
}


