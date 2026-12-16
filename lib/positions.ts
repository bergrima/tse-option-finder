import type { OptionRow, UnderlyingOrderBook } from '../domain/market';
import fees from '../backend/financial_service/fees.json';
import { normalizePersian, normalizeSymbol } from './format';

export const POSITION_STRATEGIES = {
  'covered-call': 'Covered Call',
  conversion: 'Conversion',
  'bull-call-spread': 'Bull Call Spread',
  'protective-put': 'Protective Put',
  'hedged-bull-call-spread': 'Hedged Bull Call Spread',
  'long-call': 'Long Call',
  'long-put': 'Long Put',
  'short-call': 'Short Call',
  'short-put': 'Short Put',
  custom: 'Custom Strategy',
} as const;
export type NewPositionStrategy = keyof typeof POSITION_STRATEGIES;
export type PositionStrategy = NewPositionStrategy;
export const positionStrategyLabel = (strategy: PositionStrategy) => POSITION_STRATEGIES[strategy];
export const POSITION_ASSET_KINDS = {
  stock: 'سهام',
  'equity-etf': 'ETF سهامی / اهرمی / شاخصی / بخشی',
  'mixed-etf': 'ETF مختلط',
  'fixed-income-etf': 'ETF درآمد ثابت',
} as const;
export type PositionAssetKind = keyof typeof POSITION_ASSET_KINDS;
type EntryMode = 'auto' | 'inclusive';

// Shared with the Python financial service. Estimates exclude broker discounts and caps.
export const POSITION_FEES = {
  stock: { buy: fees.stock_buy, sell: fees.stock_sell }, // Sale tax is separate.
  'equity-etf': { buy: fees.equity_etf_buy, sell: fees.equity_etf_sell },
  'mixed-etf': { buy: fees.mixed_etf_buy, sell: fees.mixed_etf_sell },
  'fixed-income-etf': { buy: fees.fixed_income_etf_buy, sell: fees.fixed_income_etf_sell },
  option: { tseBuy: fees.option_buy_tse, tseSell: fees.option_sell_tse, ifbBuy: fees.option_buy_ifb, ifbSell: fees.option_sell_ifb },
  exercise: fees.option_exercise,
  transferTax: fees.stock_settlement_tax,
} as const;

// Labkhand official redemption NAV rose from 31,403 to 32,301 rials over
// 30 calendar days ending 1405/08/17. This is the simple daily average, in percent.
// https://labkhand.irfarabi.ir/Reports/FundNAVList
export const LABKHAND_DAILY_RATE_PERCENT = 0.09532;

export function fixedIncomeNetReturn(accrualDays: number, dailyRate = LABKHAND_DAILY_RATE_PERCENT / 100) {
  const { buy, sell } = POSITION_FEES['fixed-income-etf'];
  const dailyFactor = 1 + dailyRate * (7 / 5);
  return dailyFactor > 0
    ? dailyFactor ** accrualDays * (1 - sell) / (1 + buy) - 1
    : Number.NaN;
}

// Recover the original calendar-day base rate from saved annual inputs.
function legacyDailyRate(annualRate: number, days: number) {
  const horizon = Math.max(1, days);
  return Math.expm1(Math.log1p(annualRate) * horizon / 365) / horizon;
}

export function fixedIncomeOpportunityCost(benchmarkProfit: number, scenarioProfit: number) {
  return Math.max(0, benchmarkProfit - scenarioProfit);
}
export type PositionLeg = {
  id: string;
  kind: 'stock' | 'call' | 'put';
  side: 'buy' | 'sell';
  ticker: string;
  quantity: number; // Shares for stock, contracts for options.
  contractSize: number;
  strike: number;
  entryPrice: number; // Raw unit price, inclusive unit price, or inclusive total (entryBasis).
  entryMode?: EntryMode; // Missing only on records saved by the original manual-fee editor.
  entryBasis?: 'unit' | 'total';
  market?: 'بورس' | 'فرابورس';
  entryFee: number; // Legacy invoice amount; ignored in both new entry modes.
  exerciseFee: number; // Legacy field only. Never used for settlement calculations.
  manualMark: number | null;
  collateral?: PositionCollateral;
};
export type PositionCollateral =
  | { kind: 'cash'; amount: number; annualRatePercent: number }
  | { kind: 'option' | 'stock'; legId: string; positionId?: string };
type PutRollover = { date: string; oldPut: PositionLeg; newPut: PositionLeg; saleProceeds: number; realizedProfit: number };
export type OptionPosition = {
  id: string;
  name: string;
  portfolioName?: string;
  strategy: PositionStrategy;
  underlying: string;
  underlyingInsCode: string;
  assetKind?: PositionAssetKind; // Required for new entries; legacy records need classification.
  openedOn: string;
  expiry: string;
  legs: PositionLeg[];
  rollovers?: PutRollover[];
  extraEntryCosts: number;
  closeCosts: number;
  expiryCosts: number;
  capital: number | null; // Legacy input, ignored in favor of net entry cashflow.
  fixedIncome?: {
    capital: number; // Budget in rials, inclusive of entry fees.
    dailyRatePercent: number;
    holding?: { symbol: string; units: number };
  };
  notes: string;
};

export type PositionExit =
  | { method: 'offset'; date: string; netAmounts: number[] }
  | { method: 'offset'; date: string; costs: number; fundProceeds: number | null; prices: number[] }
  | { method: 'expiry' | 'exercise'; date: string; costs: number; fundProceeds: number | null; price: number;
      priceSource: 'market' | 'manual'; settlements: { physical: number; cash: number; cashflow: number }[] };

export type PositionExitResult = {
  entry: number;
  exitCashflow: number;
  shares: number;
  shareValue: number;
  profit: number;
  returnPercent: number | null;
  holdingDays: number;
  ytmPercent: number | null;
  estimatedFundProceeds: number | null;
  collateralInterest?: number;
};

export type ClosedPosition = { position: OptionPosition; exit: PositionExit; result: PositionExitResult;
  calculation?: { version: string; fees: typeof POSITION_FEES; entries?: { legId: string; netAmount: number }[] } };

export function positionDate(value: string) {
  const date = value.replaceAll('/', '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : '';
}

export function tehranToday(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (key: string) => parts.find((part) => part.type === key)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function daysUntilExpiry(position: OptionPosition, now = Date.now()) {
  return calendarDays(tehranToday(now), position.expiry);
}

function calendarDays(start: string, end: string) {
  return (Date.parse(positionDate(end)) - Date.parse(positionDate(start))) / 86_400_000;
}

export function realizedYtmPercent(returnPercent: number | null, holdingDays: number) {
  if (returnPercent === null || !Number.isFinite(returnPercent) || !Number.isFinite(holdingDays) || holdingDays <= 0 || returnPercent <= -100) return null;
  const ytm = ((1 + returnPercent / 100) ** (365 / holdingDays) - 1) * 100;
  return Number.isFinite(ytm) ? ytm : null;
}

// Count accrual dates after entry through valuation. Thursday and Friday are
// already included in the rate spread over Saturday through Wednesday.
export function fixedIncomeAccrualDays(start: string, end: string, fallbackCalendarDays = Number.NaN) {
  // The options feed can supply a Jalali expiry in place of a Gregorian date.
  const dateSpan = Number(end.slice(0, 4)) >= 1900 ? calendarDays(start, end) : Number.NaN;
  const span = Number.isFinite(dateSpan) ? dateSpan : fallbackCalendarDays;
  const startWeekday = new Date(positionDate(start)).getUTCDay();
  if (!Number.isFinite(span) || !Number.isFinite(startWeekday)) return Number.NaN;
  const days = Math.max(0, Math.floor(span));
  let accrualDays = Math.floor(days / 7) * 5;
  for (let offset = 1; offset <= days % 7; offset++) {
    const weekday = (startWeekday + offset) % 7;
    if (weekday !== 4 && weekday !== 5) accrualDays++;
  }
  return accrualDays;
}

export function fixedIncomeValue(position: OptionPosition, date: string) {
  const investment = position.fixedIncome;
  if (!investment) return 0;
  const days = fixedIncomeAccrualDays(position.openedOn, date);
  return investment.capital * (1 + fixedIncomeNetReturn(days, investment.dailyRatePercent / 100));
}

export const units = (leg: PositionLeg) => leg.quantity * (leg.kind === 'stock' ? 1 : leg.contractSize);
const sign = (leg: PositionLeg) => leg.side === 'buy' ? 1 : -1;
const symbol = normalizeSymbol;
const finiteNonnegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const POSITION_COLLATERAL_LABELS = {
  option: 'موقعیت باز',
  cash: 'وجه نقد',
  stock: 'فریز دارایی پایه',
} as const;
export const POSITION_STORAGE_KEY = 'option-finder:positions:v1';

export function simpleCollateralInterest(amount: number, annualRatePercent: number, days: number) {
  return amount * (annualRatePercent / 100) * (days / 365);
}

export function cashCollateralAt(position: OptionPosition, date: string) {
  const end = positionDate(date);
  const expiry = positionDate(position.expiry);
  const days = end ? Math.max(0, calendarDays(position.openedOn, expiry && end > expiry ? expiry : end)) : 0;
  let principal = 0;
  let interest = 0;
  for (const leg of position.legs) {
    const collateral = leg.collateral;
    if (leg.side !== 'sell' || collateral?.kind !== 'cash') continue;
    principal += collateral.amount;
    interest += simpleCollateralInterest(collateral.amount, collateral.annualRatePercent, days);
  }
  return { principal, interest, value: principal + interest };
}

export function matchesCollateral(
  position: OptionPosition, sale: PositionLeg, source: OptionPosition, purchase: PositionLeg,
  kind: 'option' | 'stock',
) {
  if (sale.side !== 'sell' || purchase.side !== 'buy' || !position.underlying.trim() ||
    symbol(position.underlying) !== symbol(source.underlying) || source.openedOn > position.openedOn ||
    (position.underlyingInsCode && source.underlyingInsCode && position.underlyingInsCode !== source.underlyingInsCode) ||
    units(purchase) <= 0 || !purchase.ticker.trim()) return false;
  if (kind === 'stock') return purchase.kind === 'stock' && symbol(purchase.ticker) === symbol(position.underlying);
  if (position.expiry !== source.expiry || purchase.strike <= 0) return false;
  if (sale.kind === 'stock') return purchase.kind === 'call';
  return purchase.kind === sale.kind && symbol(sale.ticker) !== symbol(purchase.ticker) &&
    (sale.kind === 'call' ? purchase.strike < sale.strike : purchase.strike > sale.strike);
}

export function validateCollateralAssignments(positions: OptionPosition[]) {
  const byId = new Map(positions.map((position) => [position.id, position]));
  const reserved = new Map<PositionLeg, number>();
  const errors: string[] = [];
  for (const position of positions) {
    for (const sale of position.legs) {
      const collateral = sale.collateral;
      if (!collateral || collateral.kind === 'cash') continue;
      const source = collateral.positionId ? byId.get(collateral.positionId) : position;
      const purchase = source?.legs.find((leg) => leg.id === collateral.legId);
      if (!source || !purchase || !matchesCollateral(position, sale, source, purchase, collateral.kind)) {
        errors.push(`تضمین ${sale.ticker} در «${position.name}» باید به یک پایهٔ خرید واجد شرایط در موقعیت فعال متصل باشد.`);
        continue;
      }
      const total = (reserved.get(purchase) ?? 0) + units(sale);
      reserved.set(purchase, total);
      if (total > units(purchase)) errors.push(`مقدار آزاد ${purchase.ticker} برای تضمین ${sale.ticker} در «${position.name}» کافی نیست.`);
    }
  }
  return [...new Set(errors)];
}

export function roundPositionFee(value: number) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) <= Number.EPSILON * Math.max(1, Math.abs(value)) * 4 ? nearest : Math.ceil(value);
}

type FeeProfile = Pick<OptionPosition, 'assetKind'>;

export function hasPositionFeeProfile(position: FeeProfile) {
  return position.assetKind !== undefined && Object.hasOwn(POSITION_ASSET_KINDS, position.assetKind);
}

export function positionLegEntry(position: FeeProfile, leg: PositionLeg) {
  const amount = units(leg);
  const inclusive = leg.entryMode === 'inclusive';
  const gross = inclusive ? null : amount * leg.entryPrice;
  let commission: number | null = null;
  let tax: number | null = null;
  if (leg.entryMode === 'auto') {
    if (leg.kind === 'stock') {
      const rates = position.assetKind ? POSITION_FEES[position.assetKind] : undefined;
      commission = rates ? roundPositionFee(gross! * rates[leg.side]) : Number.NaN;
      tax = position.assetKind === 'stock' && leg.side === 'sell' ? roundPositionFee(gross! * POSITION_FEES.transferTax) : 0;
    } else {
      const rates = POSITION_FEES.option;
      const rate = leg.market === 'بورس' ? (leg.side === 'buy' ? rates.tseBuy : rates.tseSell) : leg.market === 'فرابورس' ? (leg.side === 'buy' ? rates.ifbBuy : rates.ifbSell) : Number.NaN;
      commission = roundPositionFee(gross! * rate);
      tax = 0;
    }
  }
  // Inclusive inputs are final cash amounts: do not infer or add another fee.
  const fee = inclusive ? 0 : leg.entryMode === 'auto' ? commission! + tax! : leg.entryFee;
  const netAmount = inclusive
    ? leg.entryPrice * (leg.entryBasis === 'total' ? 1 : amount)
    : gross! + sign(leg) * fee;
  return { gross, commission, tax, fee, netAmount, cashflow: -sign(leg) * netAmount, unitNetPrice: amount > 0 ? netAmount / amount : 0 };
}

export function positionCloseFee(position: FeeProfile, leg: PositionLeg, price: number) {
  const gross = units(leg) * price;
  if (leg.kind === 'stock') {
    const rate = position.assetKind ? POSITION_FEES[position.assetKind][leg.side === 'buy' ? 'sell' : 'buy'] : Number.NaN;
    const commission = roundPositionFee(gross * rate);
    const tax = position.assetKind === 'stock' && leg.side === 'buy'
      ? roundPositionFee(gross * POSITION_FEES.transferTax) : 0;
    return commission + tax;
  }
  const rates = POSITION_FEES.option;
  const rate = leg.market === 'بورس'
    ? (leg.side === 'buy' ? rates.tseSell : rates.tseBuy)
    : leg.market === 'فرابورس'
      ? (leg.side === 'buy' ? rates.ifbSell : rates.ifbBuy)
      : Number.NaN;
  return roundPositionFee(gross * rate);
}

export function positionExerciseCosts(position: FeeProfile, leg: PositionLeg) {
  if (leg.kind === 'stock') return { notional: 0, commission: 0, tax: 0, total: 0 };
  const notional = units(leg) * leg.strike;
  if (!hasPositionFeeProfile(position)) return { notional, commission: Number.NaN, tax: Number.NaN, total: Number.NaN };
  const commission = roundPositionFee(notional * POSITION_FEES.exercise);
  const deliversShares = (leg.kind === 'call' && leg.side === 'sell') || (leg.kind === 'put' && leg.side === 'buy');
  const tax = position.assetKind === 'stock' && deliversShares ? roundPositionFee(notional * POSITION_FEES.transferTax) : 0;
  return { notional, commission, tax, total: commission + tax };
}

// Preserve exact historical cashflows while moving legacy legs into the two-mode editor.
export function positionLegForEditing(position: OptionPosition, leg: PositionLeg): PositionLeg {
  if (leg.entryMode) return { ...leg, entryFee: 0, exerciseFee: 0 };
  return { ...leg, entryMode: 'inclusive', entryBasis: 'total', entryPrice: positionLegEntry(position, leg).netAmount, entryFee: 0, exerciseFee: 0 };
}

export function validatePosition(position: OptionPosition, requireCollateral = false): string[] {
  const errors: string[] = [];
  if (position.portfolioName !== undefined && (typeof position.portfolioName !== 'string' || position.portfolioName.trim().length > 100)) errors.push('نام سبد باید متن و حداکثر ۱۰۰ نویسه باشد.');
  if (!position.name.trim() || !position.underlying.trim()) errors.push('عنوان موقعیت و دارایی پایه الزامی‌اند.');
  if (!Object.hasOwn(POSITION_STRATEGIES, position.strategy)) errors.push('استراتژی معتبر نیست.');
  if (position.strategy === 'hedged-bull-call-spread') {
    const income = position.fixedIncome;
    if (!income || !Number.isSafeInteger(income.capital) || income.capital <= 0 ||
      !finiteNonnegative(income.dailyRatePercent) || !Number.isFinite(fixedIncomeValue(position, position.expiry))) {
      errors.push('مبلغ سرمایه‌گذاری درآمد ثابت باید به ریال و مثبت باشد و نرخ روزشمار معتبر باشد.');
    }
    if (income?.holding !== undefined &&
      (!income.holding || typeof income.holding.symbol !== 'string' ||
        !/^[\p{L}\p{N}\s\u200c]{1,40}$/u.test(income.holding.symbol.trim()) ||
        !Number.isSafeInteger(income.holding.units) || income.holding.units <= 0)) {
      errors.push('نماد صندوق و تعداد صحیح و مثبت واحدها را وارد کن.');
    }
  } else if (position.fixedIncome !== undefined) {
    errors.push('سرمایه‌گذاری درآمد ثابت برای اسپرد پوشش‌داده‌شده ثبت می‌شود.');
  }
  if ((position.assetKind !== undefined && !hasPositionFeeProfile(position)) || (position.legs.some((leg) => leg.entryMode !== undefined) && !hasPositionFeeProfile(position))) errors.push('نوع دارایی پایه را برای محاسبه خودکار هزینه‌های اعمال مشخص کنید.');
  if (!positionDate(position.openedOn) || !positionDate(position.expiry) || position.openedOn > position.expiry) errors.push('تاریخ ورود و سررسید معتبر با ترتیب درست لازم است.');
  if (!position.legs.length) errors.push('حداقل یک پایه معامله لازم است.');
  if (new Set(position.legs.map(({ id }) => id)).size !== position.legs.length) errors.push('شناسهٔ پایه‌های معامله باید یکتا باشد.');
  if (position.rollovers !== undefined && (position.strategy !== 'protective-put' || !Array.isArray(position.rollovers) || position.rollovers.some((roll) =>
    !roll || !positionDate(roll.date) || roll.date < position.openedOn || roll.date > position.expiry ||
    !roll.oldPut || !roll.newPut || roll.oldPut.kind !== 'put' || roll.newPut.kind !== 'put' ||
    roll.oldPut.side !== 'buy' || roll.newPut.side !== 'buy' ||
    !finiteNonnegative(roll.saleProceeds) || !Number.isFinite(roll.realizedProfit) ||
    Math.abs(roll.realizedProfit - (roll.saleProceeds - positionLegEntry(position, roll.oldPut).netAmount)) > 0.01))) {
    errors.push('سوابق رول‌اور پوت معتبر نیست.');
  }
  if (![position.extraEntryCosts, position.closeCosts, position.expiryCosts].every(finiteNonnegative) || (position.capital !== null && (!finiteNonnegative(position.capital) || position.capital === 0))) errors.push('هزینه‌ها باید نامنفی و سرمایه مبنا باید مثبت باشد.');
  for (const leg of position.legs) {
    const collateral = leg.collateral;
    if (collateral === undefined) {
      if (requireCollateral && leg.side === 'sell') errors.push(`محل تضمین ${leg.ticker || 'پایهٔ فروش'} را مشخص کن.`);
    } else if (leg.side !== 'sell' || !collateral || typeof collateral !== 'object' ||
      (collateral.kind === 'cash'
        ? !Number.isSafeInteger(collateral.amount) || collateral.amount <= 0 || !finiteNonnegative(collateral.annualRatePercent)
        : !['option', 'stock'].includes(collateral.kind) || typeof collateral.legId !== 'string' || !collateral.legId ||
          (collateral.positionId !== undefined && (typeof collateral.positionId !== 'string' || !collateral.positionId)))) {
      errors.push(`اطلاعات محل تضمین ${leg.ticker || 'پایهٔ فروش'} معتبر نیست.`);
    }
    if ((leg.entryMode !== undefined && !['auto', 'inclusive'].includes(leg.entryMode)) || (leg.entryBasis !== undefined && !['unit', 'total'].includes(leg.entryBasis)) || (leg.market !== undefined && !['بورس', 'فرابورس'].includes(leg.market)) || (leg.entryMode === 'auto' && leg.entryBasis === 'total') || (leg.kind !== 'stock' && leg.entryMode === 'auto' && leg.market === undefined)) errors.push('روش ورود مبلغ، واحد مبلغ یا بازار قرارداد معتبر نیست.');
    if (!['stock', 'call', 'put'].includes(leg.kind) || !['buy', 'sell'].includes(leg.side) || !leg.ticker.trim() || !Number.isSafeInteger(leg.quantity) || leg.quantity <= 0 || !Number.isSafeInteger(leg.contractSize) || leg.contractSize <= 0 || ![leg.entryPrice, leg.entryFee, leg.exerciseFee, leg.strike].every(finiteNonnegative) || (leg.kind !== 'stock' && leg.strike === 0) || (leg.manualMark !== null && !finiteNonnegative(leg.manualMark))) {
      errors.push('نماد، تعداد، اندازه قرارداد، قیمت یا هزینهٔ یک پایه نامعتبر است.');
      break;
    }
    if (leg.kind === 'stock' && symbol(leg.ticker) !== symbol(position.underlying)) errors.push('نماد سهم باید همان دارایی پایه موقعیت باشد.');
    if (!Number.isFinite(positionLegEntry(position, leg).cashflow) || !Number.isSafeInteger(units(leg))) errors.push('مقدار معامله یا تعداد سهم معادل معتبر نیست.');
  }
  const cash = cashCollateralAt(position, position.expiry);
  if (!Number.isSafeInteger(cash.principal) || !Number.isFinite(cash.value)) errors.push('مبلغ یا سود وجه تضمین نقدی معتبر نیست.');
  const legs = position.legs;
  const is = (index: number, kind: PositionLeg['kind'], side: PositionLeg['side']) => legs[index]?.kind === kind && legs[index]?.side === side;
  const sameUnits = () => legs.every((leg) => units(leg) === units(legs[0]));
  let validStrategy = true;
  switch (position.strategy) {
    case 'covered-call': validStrategy = legs.length === 2 && is(0, 'stock', 'buy') && is(1, 'call', 'sell') && sameUnits(); break;
    case 'conversion': validStrategy = legs.length === 3 && is(0, 'stock', 'buy') && is(1, 'call', 'sell') && is(2, 'put', 'buy') && sameUnits() && legs[1].strike === legs[2].strike; break;
    case 'protective-put': validStrategy = legs.length === 2 && is(0, 'stock', 'buy') && is(1, 'put', 'buy') && sameUnits(); break;
    case 'bull-call-spread':
    case 'hedged-bull-call-spread': validStrategy = legs.length === 2 && is(0, 'call', 'buy') && is(1, 'call', 'sell') && sameUnits() && legs[0].strike < legs[1].strike; break;
    case 'long-call': validStrategy = legs.length === 1 && is(0, 'call', 'buy'); break;
    case 'long-put': validStrategy = legs.length === 1 && is(0, 'put', 'buy'); break;
    case 'short-call': validStrategy = legs.length === 1 && is(0, 'call', 'sell'); break;
    case 'short-put': validStrategy = legs.length === 1 && is(0, 'put', 'sell'); break;
  }
  if (!validStrategy) errors.push('ترکیب پایه‌ها، تعداد سهم معادل یا قیمت‌های اعمال با استراتژی انتخابی سازگار نیست.');
  return [...new Set(errors)];
}

// Reject malformed persisted/imported objects before doing arithmetic or rendering them.
export function isOptionPosition(value: unknown): value is OptionPosition {
  if (!value || typeof value !== 'object') return false;
  const p = value as OptionPosition;
  if (![p.id, p.name, p.strategy, p.underlying, p.underlyingInsCode, p.openedOn, p.expiry, p.notes].every((v) => typeof v === 'string') || !Array.isArray(p.legs) || p.legs.some((leg) => !leg || typeof leg !== 'object' || typeof leg.id !== 'string' || typeof leg.ticker !== 'string')) return false;
  return validatePosition(p).length === 0;
}

export function restoreOptionPosition(value: unknown): OptionPosition | null {
  if (value && typeof value === 'object' && 'strategy' in value && value.strategy === 'synthetic-long-put') {
    const legacy = value as Record<string, unknown>;
    const legs = Array.isArray(legacy.legs) ? [...legacy.legs] : [];
    const margin = legacy.shortSaleMargin;
    if (Number.isSafeInteger(margin) && (margin as number) > 0 && legs[0] && typeof legs[0] === 'object' && !('collateral' in legs[0])) {
      legs[0] = { ...legs[0], collateral: { kind: 'cash', amount: margin, annualRatePercent: 0 } };
    }
    const { shortSaleMargin: _removed, ...rest } = legacy;
    value = { ...rest, strategy: 'custom', legs };
  }
  if (value && typeof value === 'object' && 'strategy' in value
    && (value.strategy === 'bear-call-spread' || value.strategy === 'long-straddle')) {
    value = { ...value, strategy: 'custom' };
  }
  if (value && typeof value === 'object' && 'fixedIncome' in value &&
    'openedOn' in value && typeof value.openedOn === 'string' &&
    'expiry' in value && typeof value.expiry === 'string') {
    const income = value.fixedIncome;
    if (income && typeof income === 'object' && 'capital' in income &&
      !('dailyRatePercent' in income) && 'annualRatePercent' in income &&
      typeof income.annualRatePercent === 'number' && finiteNonnegative(income.annualRatePercent)) {
      const days = calendarDays(value.openedOn, value.expiry);
      value = {
        ...value,
        fixedIncome: {
          capital: income.capital,
          dailyRatePercent: legacyDailyRate(income.annualRatePercent / 100, days) * 100,
        },
      };
    }
  }
  return isOptionPosition(value) ? value : null;
}

export function entryCashflow(position: OptionPosition) {
  return -position.extraEntryCosts - (position.fixedIncome?.capital ?? 0) - cashCollateralAt(position, position.openedOn).principal
    + position.legs.reduce((sum, leg) => sum + positionLegEntry(position, leg).cashflow, 0)
    + (position.rollovers ?? []).reduce((sum, roll) => sum + roll.realizedProfit, 0);
}

export function rollProtectivePut(position: OptionPosition, date: string, saleProceeds: number, newPut: PositionLeg, newExpiry: string, today = tehranToday()): OptionPosition {
  const oldPut = position.legs[1];
  if (position.strategy !== 'protective-put' || !oldPut || oldPut.kind !== 'put' ||
    !positionDate(date) || date < position.openedOn || date > today || date > position.expiry ||
    !positionDate(newExpiry) || newExpiry < date || !finiteNonnegative(saleProceeds) ||
    newPut.kind !== 'put' || newPut.side !== 'buy' || newPut.quantity !== oldPut.quantity ||
    newPut.contractSize !== oldPut.contractSize) throw new Error('اطلاعات رول‌اور پوت معتبر نیست.');
  const realizedProfit = saleProceeds - positionLegEntry(position, oldPut).netAmount;
  const next = { ...position, expiry: newExpiry, legs: [position.legs[0], newPut],
    rollovers: [...(position.rollovers ?? []), { date, oldPut, newPut, saleProceeds, realizedProfit }] };
  const errors = validatePosition(next);
  if (errors.length) throw new Error(errors[0]);
  return next;
}

export function removeManualPositionExtras(position: OptionPosition): OptionPosition {
  return { ...position, extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: null, notes: '',
    legs: position.legs.map((leg) => ({ ...leg, manualMark: null })) };
}

export function positionCapitalBasis(position: OptionPosition, entry?: number) {
  const entryDebit = -(entry ?? entryCashflow(position));
  const collateral = cashCollateralAt(position, position.openedOn).principal;
  if (collateral > 0) return collateral + Math.max(0, entryDebit - collateral);
  return Number.isFinite(entryDebit) && entryDebit > 0 ? entryDebit : null;
}

export type PositionHistoryRow = ClosedPosition & { exitDate: string; initialAmount: number | null };

export function positionPortfolioName(position: Pick<OptionPosition, 'portfolioName'>) {
  return normalizePersian(position.portfolioName ?? '').trim().replace(/\s+/g, ' ');
}

export function summarizePositionHistory(
  history: ClosedPosition[],
  from: string,
  to: string,
  matches: (row: PositionHistoryRow) => boolean = () => true,
) {
  const rows = history
    .map((row) => ({ ...row, exitDate: positionDate(row.exit.date) }))
    .filter(({ exitDate }) => (!from || exitDate >= from) && (!to || exitDate <= to))
    .map((row) => ({ ...row, initialAmount: positionCapitalBasis(row.position, row.result.entry) }))
    .filter(matches)
    .reverse()
    .sort((a, b) => a.exitDate.localeCompare(b.exitDate));
  const profit = rows.reduce((sum, { result }) => sum + result.profit, 0);
  const initialAmount = rows.reduce((sum, row) => sum + (row.initialAmount ?? 0), 0);

  return { rows, profit, initialAmount, returnPercent: initialAmount > 0 ? profit / initialAmount * 100 : null };
}

function physicalExercise(position: OptionPosition, leg: PositionLeg, quantity: number) {
  if (!quantity) return { costs: { commission: 0, tax: 0, total: 0 }, shares: 0, cashflow: 0 };
  const costs = positionExerciseCosts(position, { ...leg, quantity });
  const shares = sign(leg) * (leg.kind === 'call' ? 1 : -1) * units({ ...leg, quantity });
  return { costs, shares, cashflow: -shares * leg.strike - costs.total };
}

export function calculatePositionExit(position: OptionPosition, exit: PositionExit, today = tehranToday()): PositionExitResult {
  const date = positionDate(exit.date);
  if (!date || date < positionDate(position.openedOn) || date > today) {
    throw new Error('تاریخ خروج باید بین تاریخ ورود و امروز باشد.');
  }
  if (exit.method === 'offset' && date > positionDate(position.expiry)) {
    throw new Error('تاریخ آفست باید در دورهٔ اعتبار قرارداد باشد.');
  }
  const netOffset = exit.method === 'offset' && 'netAmounts' in exit;
  if (!netOffset) {
    if (!finiteNonnegative(exit.costs)) throw new Error('هزینهٔ خروج را وارد کن.');
    if (position.fixedIncome && !finiteNonnegative(exit.fundProceeds)) {
      throw new Error('دریافتی خالص واقعی از فروش صندوق را وارد کن.');
    }
    if (!position.fixedIncome && exit.fundProceeds !== null) {
      throw new Error('این موقعیت بخش درآمد ثابت ندارد.');
    }
  }
  const estimatedFundProceeds = netOffset && position.fixedIncome ? fixedIncomeValue(position, date) : null;
  const collateral = cashCollateralAt(position, date);
  let exitCashflow = collateral.value + (netOffset ? estimatedFundProceeds ?? 0 : (position.fixedIncome ? exit.fundProceeds! : 0) - exit.costs);
  let shares = 0;
  let shareValue = 0;
  if (exit.method === 'offset') {
    if ('netAmounts' in exit) {
      if (exit.netAmounts.length !== position.legs.length || !exit.netAmounts.every(finiteNonnegative)) {
        throw new Error('مبلغ خالص معامله را برای همهٔ پایه‌ها وارد کن.');
      }
      position.legs.forEach((leg, index) => {
        exitCashflow += sign(leg) * exit.netAmounts[index];
      });
    } else {
      if (exit.prices.length !== position.legs.length ||
        !exit.prices.every((price) => finiteNonnegative(price) && price > 0)) {
        throw new Error('قیمت واقعی معامله را برای همهٔ پایه‌ها وارد کن.');
      }
      position.legs.forEach((leg, index) => {
        exitCashflow += sign(leg) * units(leg) * exit.prices[index];
      });
    }
  } else if (exit.method === 'expiry' || exit.method === 'exercise') {
    const options = position.legs.filter((leg) => leg.kind !== 'stock');
    if (exit.method === 'expiry' && date !== positionDate(position.expiry)) {
      throw new Error('تاریخ ثبت نتیجهٔ سررسید باید تاریخ سررسید موقعیت باشد.');
    }
    if (!finiteNonnegative(exit.price) ||
      !['market', 'manual'].includes(exit.priceSource)) throw new Error('قیمت مبنای دارایی پایه را وارد کن.');
    if (exit.settlements.length !== options.length) throw new Error('وضعیت تسویهٔ همهٔ قراردادها را مشخص کن.');
    for (const leg of position.legs) {
      if (leg.kind === 'stock') shares += sign(leg) * units(leg);
    }
    options.forEach((leg, index) => {
      const { physical, cash, cashflow } = exit.settlements[index];
      if (!Number.isSafeInteger(physical) || !Number.isSafeInteger(cash) ||
        physical < 0 || cash < 0 || physical + cash > leg.quantity) {
        throw new Error(`تعداد تسویه‌شدهٔ ${leg.ticker} باید بین صفر و تعداد قراردادهای ثبت‌شده باشد.`);
      }
      if (cash && !Number.isFinite(cashflow)) throw new Error(`جریان نقدی واقعی تسویهٔ ${leg.ticker} را وارد کن.`);
      const settlement = physicalExercise(position, leg, physical);
      exitCashflow += settlement.cashflow + (cash ? cashflow : 0);
      shares += settlement.shares;
    });
    if (shares !== 0 && exit.price === 0) {
      throw new Error('برای ارزش‌گذاری دارایی پایهٔ باقی‌مانده، قیمت مبنا را وارد کن.');
    }
    shareValue = shares * exit.price;
  } else {
    throw new Error('روش خروج نامعتبر است.');
  }
  const entry = entryCashflow(position);
  const profit = entry + exitCashflow + shareValue;
  const capital = positionCapitalBasis(position, entry);
  const returnPercent = capital ? 100 * profit / capital : null;
  const holdingDays = calendarDays(position.openedOn, date);
  const ytmPercent = realizedYtmPercent(returnPercent, holdingDays);
  if (![entry, exitCashflow, shareValue, profit, returnPercent ?? 0].every(Number.isFinite)) {
    throw new Error('اطلاعات ورود، خروج یا کارمزد برای محاسبه معتبر نیست.');
  }
  return { entry, exitCashflow, shares, shareValue, profit, returnPercent, holdingDays, ytmPercent, estimatedFundProceeds,
    ...(collateral.principal > 0 ? { collateralInterest: collateral.interest } : {}) };
}

export function expiryOutcome(position: OptionPosition, price: number, exerciseCallsAtStrike = false) {
  if (!finiteNonnegative(price)) throw new Error('قیمت سررسید باید نامنفی باشد.');
  const fixedIncomeRedemption = fixedIncomeValue(position, position.expiry);
  const collateral = cashCollateralAt(position, position.expiry);
  let cashflow = fixedIncomeRedemption + collateral.value - position.expiryCosts;
  let shares = 0;
  let grossCashRequired = 0;
  let grossSharesRequired = 0;
  const legs = position.legs.map((leg) => {
    const amount = units(leg);
    if (leg.kind === 'stock') {
      shares += sign(leg) * amount;
      return { leg, exercised: false, cashflow: 0, exerciseCommission: 0, exerciseTax: 0, exerciseCost: 0, shares: sign(leg) * amount, value: sign(leg) * amount * price, action: `${leg.side === 'buy' ? 'نگهداری' : 'تعهد بازگرداندن'} ${amount.toLocaleString('fa-IR')} سهم` };
    }
    const intrinsic = Math.max(leg.kind === 'call' ? price - leg.strike : leg.strike - price, 0);
    const exercised = intrinsic > 0 || (exerciseCallsAtStrike && leg.kind === 'call' && price === leg.strike);
    const { costs, shares: shareChange, cashflow: cash } = physicalExercise(position, leg, exercised ? leg.quantity : 0);
    shares += shareChange;
    cashflow += cash;
    grossCashRequired += Math.max(0, -cash);
    grossSharesRequired += Math.max(0, -shareChange);
    const action = !exercised
      ? price === leg.strike ? 'روی قیمت اعمال؛ فرض عدم اعمال (نتیجه قطعی نیست)' : 'خارج از پول؛ فرض انقضای بدون اعمال'
      : `${shareChange > 0 ? 'دریافت' : 'تحویل'} ${amount.toLocaleString('fa-IR')} سهم؛ ${cash >= 0 ? 'دریافت وجه' : 'پرداخت وجه'}`;
    return { leg, exercised, cashflow: cash, exerciseCommission: costs.commission, exerciseTax: costs.tax, exerciseCost: costs.total, shares: shareChange, value: sign(leg) * amount * intrinsic - costs.total, action };
  });
  const remainingStockValue = shares * price;
  const entry = entryCashflow(position);
  const capitalBasis = positionCapitalBasis(position, entry);
  const profit = entry + cashflow + remainingStockValue;
  const ownedShares = position.legs.filter((leg) => leg.kind === 'stock').reduce((total, leg) => total + sign(leg) * units(leg), 0);
  return {
    price, legs, entryCashflow: entry, cashflow, shares, remainingStockValue, profit, fixedIncomeRedemption, collateralInterest: collateral.interest,
    returnPercent: capitalBasis ? profit / capitalBasis * 100 : null,
    // Gross settlement obligations: do not assume cross-leg netting or recycled proceeds.
    grossCashRequired: grossCashRequired + position.expiryCosts,
    grossSharesRequired,
    sharesToSource: Math.max(0, grossSharesRequired - Math.max(0, ownedShares)),
  };
}

export function hedgedOpportunityAtExpiry(position: OptionPosition) {
  if (position.strategy !== 'hedged-bull-call-spread' || !position.fixedIncome ||
    !hasPositionFeeProfile(position)) return null;
  const capital = positionCapitalBasis(position);
  if (capital === null) return null;

  const days = fixedIncomeAccrualDays(position.openedOn, position.expiry);
  const benchmarkProfit = capital * fixedIncomeNetReturn(days, position.fixedIncome.dailyRatePercent / 100);
  if (!Number.isFinite(benchmarkProfit)) return null;

  if (expiryOutcome(position, 0).profit >= benchmarkProfit) {
    return { benchmarkProfit, zeroCostPrice: 0 };
  }

  const [longCall, shortCall] = position.legs;
  // The rise between the strikes ends at the short strike itself. The sale
  // exercise costs enter just above it and can lower the payoff.
  const profitAtShortStrike = expiryOutcome(position, shortCall.strike).profit;
  const zeroCostPrice = profitAtShortStrike < benchmarkProfit
    ? null
    : shortCall.strike - (profitAtShortStrike - benchmarkProfit) / units(longCall);
  return { benchmarkProfit, zeroCostPrice };
}

type PositionMarket = {
  rows: OptionRow[];
  book?: UnderlyingOrderBook;
  fundBook?: UnderlyingOrderBook;
  fundBookError?: string;
  fetchedAt: string;
  healthy: boolean;
  optionSessionOpen: boolean;
  now?: number;
};

export function currentPositionValue(position: OptionPosition, market: PositionMarket) {
  const now = market.now ?? Date.now();
  const isFresh = (timestamp: string) => {
    const age = now - Date.parse(timestamp);
    return Number.isFinite(age) && age >= -5000 && age <= 30_000;
  };
  const today = tehranToday(now);
  const expired = calendarDays(today, position.expiry) < 0;
  const book = market.book?.insCode === position.underlyingInsCode ? market.book : undefined;
  const underlyingName = symbol(position.underlying);
  const underlyingRow = position.legs.some((leg) => leg.kind === 'stock') ? market.rows.find((row) =>
    symbol(row.underlying) === underlyingName && (!position.underlyingInsCode || row.underlyingInsCode === position.underlyingInsCode) && row.underlyingLast > 0,
  ) : undefined;
  const positiveQuote = (value: unknown): value is number => finiteNonnegative(value) && value > 0;
  const legs = position.legs.map((leg) => {
    const manual = leg.manualMark !== null;
    const row = market.rows.find((candidate) => symbol(candidate.ticker) === symbol(leg.ticker) && candidate.type === leg.kind && symbol(candidate.underlying) === underlyingName && positionDate(candidate.maturity) === position.expiry && candidate.strikePrice === leg.strike && candidate.contractSize === leg.contractSize);
    const quote = leg.kind === 'stock' ? book : row;
    const marketPrice = leg.side === 'buy' ? quote?.bid : quote?.ask;
    const price = manual ? leg.manualMark! : marketPrice;
    const volume = leg.kind === 'stock' ? (leg.side === 'buy' ? book?.bidVolume : book?.askVolume) : (leg.side === 'buy' ? row?.bidVolume : row?.askVolume);
    const timestamp = leg.kind === 'stock' ? book?.fetchedAt ?? '' : row?.quoteFetchedAt ?? market.fetchedAt;
    const bid = quote?.bid;
    const ask = quote?.ask;
    const midpoint = positiveQuote(bid) && positiveQuote(ask) && bid <= ask ? (bid + ask) / 2 : null;
    const lastPrice = leg.kind === 'stock' ? book?.last : row?.lastPrice;
    const fallbackPrice = [lastPrice, bid, ask, leg.kind === 'stock' ? underlyingRow?.underlyingLast : undefined].find(positiveQuote);
    const mark = leg.manualMark ?? midpoint ?? fallbackPrice;
    const marketValue = expired || mark === undefined ? null : sign(leg) * units(leg) * mark;
    const approximateMark = manual || midpoint === null || !market.healthy || !isFresh(timestamp);
    const blockedReason = leg.kind === 'stock'
      ? leg.side === 'buy' ? book?.sellBlockedReason : book?.buyBlockedReason
      : undefined;
    let quoteIssue = '';
    if (expired) quoteIssue = 'سررسید گذشته';
    else if (!market.healthy || !isFresh(timestamp)) quoteIssue = 'داده ناموجود، قدیمی یا اتصال نامعتبر است.';
    else if (!positiveQuote(marketPrice)) quoteIssue = 'قیمت قابل معامله در سمت بستن موجود نیست.';
    else if (volume === undefined || !Number.isFinite(volume) || volume < leg.quantity) quoteIssue = 'حجم سمت بستن برای کل موقعیت کافی نیست.';
    else if (blockedReason) quoteIssue = 'معامله دارایی پایه محدود است.';
    const issue = manual && !expired ? 'قیمت دستی؛ نقدشوندگی و زمان قیمت تأیید نشده است.' : quoteIssue;
    const staleBook = leg.kind === 'stock' && book?.marketDate &&
      book.marketDate.replace(/[-/]/g, '') !== today.replaceAll('-', '');
    const liveIssue = !quote ? 'سفارش‌های بازار در دسترس نیست.'
      : staleBook ? 'سفارش‌های دارایی پایه مربوط به امروز نیست.'
      : blockedReason || quoteIssue ||
        (positiveQuote(bid) && positiveQuote(ask) && bid > ask ? 'قیمت‌های خرید و فروش تابلو ناسازگارند.' : '');
    const usable = !expired && price !== undefined && finiteNonnegative(price) && (manual || (!issue && price > 0));
    const entry = positionLegEntry(position, leg);
    const closeFee = usable ? positionCloseFee(position, leg, price) : null;
    const closeCashflow = usable ? sign(leg) * units(leg) * price - closeFee! : null;
    return { leg, entry, price: usable ? price : null, volume, manual, issue, timestamp, closeFee, closeCashflow, marketValue, approximateMark, profit: closeCashflow === null ? null : closeCashflow + entry.cashflow, quote, marketPrice, liveIssue };
  });
  const liveExitIssues: string[] = [];
  let fundSaleProceeds = 0;
  if (expired) liveExitIssues.push('سررسید موقعیت گذشته است.');
  else if (!market.optionSessionOpen) liveExitIssues.push('جلسهٔ پیوستهٔ معاملات آپشن بسته است.');
  else {
    const requiredDepth = new Map<OptionRow | UnderlyingOrderBook, { buy: number; sell: number }>();
    for (const { leg, quote } of legs) {
      if (!quote) continue;
      const required = requiredDepth.get(quote) ?? { buy: 0, sell: 0 };
      required[leg.side] += leg.quantity;
      requiredDepth.set(quote, required);
    }
    for (const { leg, liveIssue, quote, volume } of legs) {
      const required = quote ? requiredDepth.get(quote)?.[leg.side] : undefined;
      if (liveIssue) liveExitIssues.push(`${leg.ticker} — ${liveIssue}`);
      else if (required !== undefined && volume !== undefined && volume < required) {
        liveExitIssues.push(`${leg.ticker} — حجم سرخط برای مجموع پایه‌های هم‌جهت کافی نیست.`);
      }
    }
    if (position.fixedIncome) {
      const holding = position.fixedIncome.holding;
      const fund = market.fundBook;
      if (!holding) liveExitIssues.push('نماد و تعداد واحدهای صندوق درآمد ثابت را در ویرایش موقعیت وارد کن.');
      else {
        let issue = '';
        if (market.fundBookError) issue = market.fundBookError;
        else if (!fund || fund.assetKind !== 'fixed-income-etf' ||
          !fund.fundSymbol || symbol(fund.fundSymbol) !== symbol(holding.symbol)) {
          issue = 'سفارش‌های معتبر این صندوق در دسترس نیست.';
        } else if (!isFresh(fund.fetchedAt) || fund.marketDate?.replace(/[-/]/g, '') !== today.replaceAll('-', '')) {
          issue = 'دادهٔ صندوق تازه نیست یا مربوط به امروز نیست.';
        } else if (fund.sellBlockedReason) issue = fund.sellBlockedReason;
        else if (!positiveQuote(fund.bid) || (positiveQuote(fund.ask) && fund.bid > fund.ask)) {
          issue = 'سفارش خرید معتبر برای فروش صندوق وجود ندارد.';
        }
        else if (fund.bidVolume === undefined || !Number.isFinite(fund.bidVolume) || fund.bidVolume < holding.units) {
          issue = 'حجم سرخط خرید برای فروش همهٔ واحدهای صندوق کافی نیست.';
        } else {
          const gross = fund.bid * holding.units;
          fundSaleProceeds = gross - roundPositionFee(gross * POSITION_FEES['fixed-income-etf'].sell);
        }
        if (issue) liveExitIssues.push(`${holding.symbol} — ${issue}`);
      }
    }
  }
  const complete = legs.every((leg) => leg.closeCashflow !== null);
  const incomeValue = expired ? null : fixedIncomeValue(position, today);
  const collateral = cashCollateralAt(position, today);
  const closeCashflow = complete ? legs.reduce((sum, leg) => sum + leg.closeCashflow!, 0) + (incomeValue ?? 0) + collateral.value - position.closeCosts : null;
  const entry = entryCashflow(position);
  const liveExitProfit = liveExitIssues.length > 0 ? null
    : entry - position.closeCosts + fundSaleProceeds + collateral.value + legs.reduce(
      (sum, { leg, marketPrice }) => sum + sign(leg) * units(leg) * marketPrice! - positionCloseFee(position, leg, marketPrice!), 0,
    );
  const profit = closeCashflow === null ? null : entry + closeCashflow;
  const liveSpreadProfit = liveExitIssues.length === 0
    ? legs.reduce((sum, { leg, entry: legEntry, marketPrice }) =>
      sum + legEntry.cashflow + sign(leg) * units(leg) * marketPrice! - positionCloseFee(position, leg, marketPrice!), 0)
      - position.extraEntryCosts - position.closeCosts
    : null;
  const legsMarketValue = legs.every((leg) => leg.marketValue !== null)
    ? legs.reduce((sum, leg) => sum + (leg.marketValue ?? 0), 0)
    : null;
  const approximateLegsMarketValue = legs.some((leg) => leg.approximateMark);
  const portfolioValue = legsMarketValue === null ? null : legsMarketValue + (incomeValue ?? 0) + collateral.value;
  const capitalBasis = positionCapitalBasis(position, entry);
  return {
    legs, closeCashflow, portfolioValue, legsMarketValue, approximateLegsMarketValue,
    approximatePortfolioValue: Boolean(position.fixedIncome) || approximateLegsMarketValue,
    profit, incomeValue, collateral, liveSpreadProfit, executable: !position.fixedIncome && complete && legs.every((leg) => !leg.issue),
    liveExitProfit, liveExitIssues: [...new Set(liveExitIssues)],
    returnPercent: profit !== null && capitalBasis ? profit / capitalBasis * 100 : null,
  };
}

// Payoff is linear between strikes. Exercise invoice costs can create jumps at a strike.
// Only actual zeroes count as breakevens; never interpolate across those jumps.
export function expiryRisk(position: OptionPosition) {
  type PriceRange = { low: number; high: number };
  if (!hasPositionFeeProfile(position)) return { breakEvens: [], flatZero: false, maxProfit: Number.NaN, maxLoss: Number.NaN, maxProfitRanges: [] as PriceRange[] };
  const strikes = [...new Set(position.legs.filter((leg) => leg.kind !== 'stock').map((leg) => leg.strike))].sort((a, b) => a - b);
  const boundaries = [0, ...strikes];
  const roots: number[] = [];
  const samples = boundaries.map((price) => ({
    low: price,
    high: price,
    profit: expiryOutcome(position, price).profit,
  }));
  let flatZero = false;
  for (let i = 0; i < boundaries.length; i++) {
    const left = boundaries[i];
    const right = boundaries[i + 1] ?? Math.max(left + 1, left * 2);
    const x1 = left + (right - left) / 3;
    const x2 = left + (right - left) * 2 / 3;
    const y1 = expiryOutcome(position, x1).profit;
    const y2 = expiryOutcome(position, x2).profit;
    const slope = (y2 - y1) / (x2 - x1);
    // Include one-sided limits because exercise costs can jump at a strike.
    samples.push({ low: left, high: left, profit: y1 - slope * (x1 - left) });
    if (i < boundaries.length - 1) {
      samples.push({ low: right, high: right, profit: y1 + slope * (right - x1) });
    }
    if (Math.abs(slope) < 1e-8) {
      samples.push({ low: left, high: boundaries[i + 1] ?? Infinity, profit: y1 });
      if (Math.abs(y1) < 1e-5) flatZero = true;
    } else {
      const root = x1 - y1 / slope;
      if (root > left && (i === boundaries.length - 1 || root < right)) roots.push(root);
    }
  }
  boundaries.forEach((price) => { if (Math.abs(expiryOutcome(position, price).profit) < 1e-5) roots.push(price); });
  const highSlope = position.legs.reduce((sum, leg) => sum + (leg.kind === 'put' ? 0 : sign(leg) * units(leg)), 0);
  const maxProfit = highSlope > 0 ? Infinity : Math.max(...samples.map(({ profit }) => profit));
  return {
    breakEvens: [...new Set(roots.map((value) => Math.round(value * 1e6) / 1e6))].sort((a, b) => a - b),
    flatZero,
    maxProfit,
    maxLoss: highSlope < 0 ? Infinity : Math.max(0, -Math.min(...samples.map(({ profit }) => profit))),
    maxProfitRanges: samples
      .filter(({ profit }) => Math.abs(profit - maxProfit) < 1e-5)
      .map(({ low, high }) => ({ low, high })),
  };
}
