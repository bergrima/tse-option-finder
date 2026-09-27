'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Calculator,
  CalendarDays,
  CircleDollarSign,
  ClipboardList,
  Clock3,
  Download,
  Layers3,
  Puzzle,
  Printer,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  Star,
  TrendingDown,
  TrendingUp,
  Trash2,
} from 'lucide-react';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

type OptionRow = {
  id: string;
  ticker: string;
  type: 'call' | 'put';
  underlying: string;
  underlyingInsCode: string;
  market: 'بورس' | 'فرابورس';
  lastPrice: number;
  bid: number;
  bidVolume: number;
  ask: number;
  askVolume: number;
  strikePrice: number;
  daysToMaturity: number;
  maturity: string;
  maturityJalali: string;
  openInterest: number;
  volume: number;
  underlyingLast: number;
  underlyingYesterday: number;
};

type ApiResponse = {
  data: OptionRow[];
  meta: { fetchedAt: string; warnings?: string[] };
};

type OptionPair = {
  strikePrice: number;
  call?: OptionRow;
  put?: OptionRow;
};

type View = 'chain' | 'strategies' | 'covered-call' | 'bull-call-spread' | 'marked';
type Moneyness = 'ITM' | 'ATM' | 'OTM';

type MarkedOpportunity = {
  id: string;
  strategy: 'covered-call' | 'bull-call-spread';
  strategyLabel: string;
  underlying: string;
  maturity: string;
  maturityGregorian: string;
  daysToMaturity: number;
  primaryTicker: string;
  secondaryTicker?: string;
  primaryStrike: number;
  secondaryStrike?: number;
  activeTrading: boolean;
  breakEven: number;
  maxReturnPercent: number;
  ytmPercent: number;
  hedgePercent: number;
  maxLoss?: number;
  riskReward?: number;
  capturedAt: string;
};

type CoveredCallItem = {
  id: string;
  activeTrading: boolean;
  lastPrice: number;
  ticker: string;
  moneyness: Moneyness;
  strikePrice: number;
  openInterest: number;
  bid: number;
  bidVolume: number;
  breakEven: number;
  maxReturnPercent: number;
  ytmPercent: number;
  hedgePercent: number;
  distanceToMaxProfitPercent: number;
  blackScholesPrice: number;
  marked: boolean;
  toggleMarked: () => void;
};

type BullCallSpreadItem = {
  id: string;
  activeTrading: boolean;
  longTicker: string;
  longMoneyness: Moneyness;
  shortTicker: string;
  shortMoneyness: Moneyness;
  longLast: number;
  shortLast: number;
  longStrike: number;
  shortStrike: number;
  longOpenInterest: number;
  shortOpenInterest: number;
  longAsk: number;
  longAskVolume: number;
  shortBid: number;
  shortBidVolume: number;
  breakEven: number;
  maxReturnPercent: number;
  maxLoss: number;
  ytmPercent: number;
  hedgePercent: number;
  distanceToMaxProfitPercent: number;
  riskReward: number;
  blackScholesPrice: number;
  marked: boolean;
  toggleMarked: () => void;
};

type UnderlyingOrderBook = {
  insCode: string;
  ask: number;
  askVolume: number;
  last: number;
  yesterday: number;
  marketTime: number;
  fetchedAt: string;
  isEtf: boolean;
  assetType: string;
};

const number = new Intl.NumberFormat('fa-IR');
const decimal = new Intl.NumberFormat('fa-IR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const STOCK_BUY_FEE = 0.003712;
const ETF_BUY_FEE = 0.00232;
const OPTION_BUY_FEE = 0.00103;
const OPTION_SELL_FEE = 0.00103;
const OPTION_EXERCISE_FEE = 0.0005;
const STOCK_SETTLEMENT_TAX = 0.005;
const MARKED_OPPORTUNITIES_KEY = 'option-finder:marked-opportunities';
const COVERED_CALL_MARKS_KEY = 'option-finder:covered-call-marks';
const BULL_CALL_MARKS_KEY = 'option-finder:bull-call-spread-marks';
const MARKS_CHANGED_EVENT = 'option-finder:marks-changed';

function formatNumber(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? number.format(value) : '—';
}

function normalizePersian(value: string) {
  return value.replaceAll('ي', 'ی').replaceAll('ك', 'ک');
}

function getMaturityKey(row: OptionRow) {
  return `${row.maturity}|${row.maturityJalali}|${row.daysToMaturity}`;
}

function getCallMoneyness(spot: number, strike: number): Moneyness {
  if (spot === strike) return 'ATM';
  return spot > strike ? 'ITM' : 'OTM';
}

function findDefaultUnderlying(rows: OptionRow[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(row.underlying, (totals.get(row.underlying) ?? 0) + row.openInterest);
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

function rowsForUnderlying(rows: OptionRow[], underlying: string) {
  return rows.filter((row) => row.underlying === underlying);
}

function firstMaturity(rows: OptionRow[], underlying: string) {
  return rowsForUnderlying(rows, underlying)
    .sort((a, b) => a.daysToMaturity - b.daysToMaturity)
    .map(getMaturityKey)[0] ?? '';
}

function csvCell(value: string | number | undefined) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function formatPercent(value: number) {
  return Number.isFinite(value) ? `${decimal.format(value)}٪` : '—';
}

function formatSignedPercent(value: number) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${decimal.format(value)}٪`;
}

function normalCdf(value: number) {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

function blackScholesCall(
  spot: number,
  strike: number,
  years: number,
  riskFreeRate: number,
  volatility: number,
  dividendYield: number,
) {
  if (spot <= 0 || strike <= 0 || years <= 0 || volatility <= 0) return Number.NaN;
  const standardDeviation = volatility * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) +
    (riskFreeRate - dividendYield + (volatility * volatility) / 2) * years) / standardDeviation;
  const d2 = d1 - standardDeviation;
  return spot * Math.exp(-dividendYield * years) * normalCdf(d1) -
    strike * Math.exp(-riskFreeRate * years) * normalCdf(d2);
}

function formatMarketTime(value: number | undefined) {
  if (!value) return '—';
  return String(value).padStart(6, '0').replace(/^(\d{2})(\d{2})(\d{2})$/, '$1:$2:$3');
}

function readMarkedOpportunities() {
  try {
    const saved = window.localStorage.getItem(MARKED_OPPORTUNITIES_KEY);
    const values = saved ? JSON.parse(saved) as unknown : [];
    return Array.isArray(values) ? values as MarkedOpportunity[] : [];
  } catch {
    return [];
  }
}

function writeMarkedOpportunities(values: MarkedOpportunity[]) {
  window.localStorage.setItem(MARKED_OPPORTUNITIES_KEY, JSON.stringify(values));
  window.dispatchEvent(new Event(MARKS_CHANGED_EVENT));
}

function removePersistedMark(opportunity: MarkedOpportunity) {
  const storageKey = opportunity.strategy === 'covered-call'
    ? COVERED_CALL_MARKS_KEY
    : BULL_CALL_MARKS_KEY;
  try {
    const saved = window.localStorage.getItem(storageKey);
    const values = saved ? JSON.parse(saved) as unknown : [];
    const nextIds = Array.isArray(values)
      ? values.filter((value) => value !== opportunity.id)
      : [];
    window.localStorage.setItem(storageKey, JSON.stringify(nextIds));
    writeMarkedOpportunities(
      readMarkedOpportunities().filter(
        (item) => !(item.id === opportunity.id && item.strategy === opportunity.strategy),
      ),
    );
  } catch {
    // Ignore unavailable browser storage.
  }
}

function usePersistedMarks(storageKey: string) {
  const [markedIds, setMarkedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      const values = saved ? JSON.parse(saved) as unknown : [];
      if (Array.isArray(values) && values.every((value) => typeof value === 'string')) {
        // oxlint-disable-next-line react/react-compiler
        setMarkedIds(new Set(values));
      }
    } catch {
      // Ignore malformed or unavailable browser storage and keep an empty selection.
    }
  }, [storageKey]);

  const toggleMarked = useCallback((id: string, opportunity: MarkedOpportunity) => {
    setMarkedIds((current) => {
      const next = new Set(current);
      const wasMarked = next.has(id);
      if (wasMarked) next.delete(id);
      else next.add(id);
      window.localStorage.setItem(storageKey, JSON.stringify([...next]));
      const savedOpportunities = readMarkedOpportunities();
      const withoutCurrent = savedOpportunities.filter(
        (item) => !(item.id === id && item.strategy === opportunity.strategy),
      );
      writeMarkedOpportunities(wasMarked ? withoutCurrent : [...withoutCurrent, opportunity]);
      return next;
    });
  }, [storageKey]);

  return { markedIds, toggleMarked };
}

const coveredCallFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});
const coveredCallColumn = createColumnHelper<typeof coveredCallFeatures, CoveredCallItem>();
const coveredCallColumns = coveredCallColumn.columns([
  coveredCallColumn.accessor('marked', {
    header: 'نشان',
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-label={context.getValue() ? 'حذف از فرصت‌های منتخب' : 'افزودن به فرصت‌های منتخب'}
        title={context.getValue() ? 'حذف نشان' : 'نشان‌کردن فرصت'}
      >
        <Star className="size-4" fill={context.getValue() ? 'currentColor' : 'none'} />
      </button>
    ),
  }),
  coveredCallColumn.accessor('ticker', {
    header: 'نام کال',
    cell: (context) => <strong>{normalizePersian(context.getValue())}</strong>,
  }),
  coveredCallColumn.accessor('moneyness', {
    header: 'ITM / OTM',
    cell: (context) => <MoneynessBadge value={context.getValue()} />,
  }),
  coveredCallColumn.accessor('ytmPercent', {
    header: 'YTM',
    cell: (context) => <strong className="text-emerald-700">{formatPercent(context.getValue())}</strong>,
  }),
  coveredCallColumn.accessor('hedgePercent', {
    header: 'فاصله تا سر به سر',
    cell: (context) => <span className="risk-chip">{formatSignedPercent(context.getValue())}</span>,
  }),
  coveredCallColumn.accessor('distanceToMaxProfitPercent', {
    header: 'فاصله تا سود حداکثر',
    cell: (context) => <span className="target-chip">{formatSignedPercent(context.getValue())}</span>,
  }),
  coveredCallColumn.accessor('maxReturnPercent', {
    header: 'حداکثر بازده',
    cell: (context) => <strong className={context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{formatPercent(context.getValue())}</strong>,
  }),
  coveredCallColumn.accessor('blackScholesPrice', {
    header: 'ارزش بلک–شولز',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  coveredCallColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => context.getValue()
      ? <Badge className="market-active"><ShieldCheck /> بازار فعال</Badge>
      : <Badge className="market-inactive"><ShieldX /> خرید و فروش غیرفعال</Badge>,
  }),
  coveredCallColumn.accessor('lastPrice', {
    header: 'آخرین قیمت آپشن',
    cell: (context) => formatNumber(context.getValue()),
  }),
  coveredCallColumn.accessor('strikePrice', {
    header: 'قیمت اعمال',
    cell: (context) => formatNumber(context.getValue()),
  }),
  coveredCallColumn.accessor('openInterest', {
    header: 'موقعیت باز',
    cell: (context) => formatNumber(context.getValue()),
  }),
  coveredCallColumn.accessor('bid', {
    header: 'قیمت سرخط خرید',
    cell: (context) => <span className="quote-bid">{formatNumber(context.getValue())}</span>,
  }),
  coveredCallColumn.accessor('bidVolume', {
    header: 'حجم سرخط خرید',
    cell: (context) => formatNumber(context.getValue()),
  }),
  coveredCallColumn.accessor('breakEven', {
    header: 'قیمت سر به سر',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
]);

const bullCallColumn = createColumnHelper<typeof coveredCallFeatures, BullCallSpreadItem>();
const bullCallColumns = bullCallColumn.columns([
  bullCallColumn.accessor('marked', {
    header: 'نشان',
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-label={context.getValue() ? 'حذف از فرصت‌های منتخب' : 'افزودن به فرصت‌های منتخب'}
        title={context.getValue() ? 'حذف نشان' : 'نشان‌کردن فرصت'}
      >
        <Star className="size-4" fill={context.getValue() ? 'currentColor' : 'none'} />
      </button>
    ),
  }),
  bullCallColumn.accessor('longTicker', {
    header: 'کال خریداری‌شده',
    cell: (context) => <strong className="text-blue-800">{normalizePersian(context.getValue())}</strong>,
  }),
  bullCallColumn.accessor('longMoneyness', {
    header: 'وضعیت کال خرید',
    cell: (context) => <MoneynessBadge value={context.getValue()} />,
  }),
  bullCallColumn.accessor('longStrike', {
    header: 'استرایک کال خرید',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('shortTicker', {
    header: 'کال فروخته‌شده',
    cell: (context) => <strong className="text-amber-800">{normalizePersian(context.getValue())}</strong>,
  }),
  bullCallColumn.accessor('shortMoneyness', {
    header: 'وضعیت کال فروش',
    cell: (context) => <MoneynessBadge value={context.getValue()} />,
  }),
  bullCallColumn.accessor('shortStrike', {
    header: 'استرایک کال فروش',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('ytmPercent', {
    header: 'YTM مؤثر سالانه',
    cell: (context) => <strong className="text-emerald-700">{formatPercent(context.getValue())}</strong>,
  }),
  bullCallColumn.accessor('riskReward', {
    header: 'R/R',
    cell: (context) => <strong>{Number.isFinite(context.getValue()) ? decimal.format(context.getValue()) : '—'}</strong>,
  }),
  bullCallColumn.accessor('hedgePercent', {
    header: 'فاصله تا سر به سر',
    cell: (context) => <span className="risk-chip">{formatSignedPercent(context.getValue())}</span>,
  }),
  bullCallColumn.accessor('distanceToMaxProfitPercent', {
    header: 'فاصله تا حداکثر بازده',
    cell: (context) => <span className="target-chip">{formatSignedPercent(context.getValue())}</span>,
  }),
  bullCallColumn.accessor('maxLoss', {
    header: 'حداکثر ضرر',
    cell: (context) => <strong className="text-rose-700">{formatNumber(Math.round(context.getValue()))}</strong>,
  }),
  bullCallColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => context.getValue()
      ? <Badge className="market-active"><ShieldCheck /> هر دو پایه فعال</Badge>
      : <Badge className="market-inactive"><ShieldX /> خرید و فروش غیرفعال</Badge>,
  }),
  bullCallColumn.accessor('blackScholesPrice', {
    header: 'ارزش بلک–شولز اسپرد',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  bullCallColumn.accessor('longAsk', {
    header: 'Ask کال خرید',
    cell: (context) => <span className="quote-ask">{formatNumber(context.getValue())}</span>,
  }),
  bullCallColumn.accessor('shortBid', {
    header: 'Bid کال فروش',
    cell: (context) => <span className="quote-bid">{formatNumber(context.getValue())}</span>,
  }),
  bullCallColumn.accessor('breakEven', {
    header: 'قیمت سر به سر',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  bullCallColumn.accessor('maxReturnPercent', {
    header: 'حداکثر بازده',
    cell: (context) => <strong className={context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{formatPercent(context.getValue())}</strong>,
  }),
  bullCallColumn.accessor('longLast', {
    header: 'آخرین کال خرید',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('shortLast', {
    header: 'آخرین کال فروش',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('longOpenInterest', {
    header: 'موقعیت باز خرید',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('shortOpenInterest', {
    header: 'موقعیت باز فروش',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('longAskVolume', {
    header: 'حجم Ask خرید',
    cell: (context) => formatNumber(context.getValue()),
  }),
  bullCallColumn.accessor('shortBidVolume', {
    header: 'حجم Bid فروش',
    cell: (context) => formatNumber(context.getValue()),
  }),
]);

export default function Home() {
  const [view, setView] = useState<View>('chain');
  const [markedCount, setMarkedCount] = useState(0);
  const [rows, setRows] = useState<OptionRow[]>([]);
  const [selectedUnderlying, setSelectedUnderlying] = useState('');
  const [selectedMaturity, setSelectedMaturity] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [underlyingBook, setUnderlyingBook] = useState<UnderlyingOrderBook | null>(null);
  const [bookError, setBookError] = useState('');

  useEffect(() => {
    const refreshMarkedCount = () => {
      const keys = new Set(readMarkedOpportunities().map((item) => `${item.strategy}:${item.id}`));
      for (const id of readStringArray(COVERED_CALL_MARKS_KEY)) keys.add(`covered-call:${id}`);
      for (const id of readStringArray(BULL_CALL_MARKS_KEY)) keys.add(`bull-call-spread:${id}`);
      setMarkedCount(keys.size);
    };
    refreshMarkedCount();
    window.addEventListener(MARKS_CHANGED_EVENT, refreshMarkedCount);
    return () => window.removeEventListener(MARKS_CHANGED_EVENT, refreshMarkedCount);
  }, []);

  const loadData = useCallback(async (manual = false, background = false) => {
    if (manual) setRefreshing(true);
    else if (!background) setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/options', { cache: 'no-store' });
      const payload = (await response.json()) as ApiResponse & { error?: string };
      if (!response.ok) throw new Error(payload.error || 'دریافت داده ناموفق بود');

      setRows(payload.data);
      setUpdatedAt(payload.meta.fetchedAt);
      setWarnings(payload.meta.warnings ?? []);
      setSelectedUnderlying((currentUnderlying) => {
        const nextUnderlying = payload.data.some((row) => row.underlying === currentUnderlying)
          ? currentUnderlying
          : findDefaultUnderlying(payload.data);
        setSelectedMaturity((currentMaturity) => {
          const valid = payload.data.some(
            (row) => row.underlying === nextUnderlying && getMaturityKey(row) === currentMaturity,
          );
          return valid ? currentMaturity : firstMaturity(payload.data, nextUnderlying);
        });
        return nextUnderlying;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'ارتباط با منبع داده برقرار نشد');
    } finally {
      if (!background) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Synchronize on open and keep option quotes fresh without replacing the table with a loader.
  // oxlint-disable-next-line react/react-compiler
  useEffect(() => {
    // oxlint-disable-next-line react/react-compiler
    void loadData();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadData(false, true);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [loadData]);

  const underlyings = useMemo(() => {
    const aggregate = new Map<string, { market: string; openInterest: number }>();
    for (const row of rows) {
      const current = aggregate.get(row.underlying);
      aggregate.set(row.underlying, {
        market: row.market,
        openInterest: (current?.openInterest ?? 0) + row.openInterest,
      });
    }
    return [...aggregate.entries()]
      .filter(([symbol]) => symbol)
      .sort((a, b) => b[1].openInterest - a[1].openInterest);
  }, [rows]);

  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const underlyingInsCode = selectedRows[0]?.underlyingInsCode ?? '';

  const loadUnderlyingQuote = useCallback(async () => {
    if (!underlyingInsCode) return;
    try {
      const response = await fetch(`/api/underlying-quote?insCode=${underlyingInsCode}`, {
        cache: 'no-store',
      });
      const payload = (await response.json()) as UnderlyingOrderBook & { error?: string };
      if (!response.ok) throw new Error(payload.error || 'قیمت دارایی پایه در دسترس نیست.');
      setBookError('');
      setUnderlyingBook({ ...payload, insCode: underlyingInsCode });
    } catch (reason) {
      setBookError(reason instanceof Error ? reason.message : 'قیمت دارایی پایه در دسترس نیست.');
    }
  }, [underlyingInsCode]);

  // Keep the underlying's trade price and order book fresh independently from the option list.
  // oxlint-disable-next-line react/react-compiler
  useEffect(() => {
    if (!underlyingInsCode || view === 'strategies' || view === 'marked') return;
    // oxlint-disable-next-line react/react-compiler
    void loadUnderlyingQuote();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadUnderlyingQuote();
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [loadUnderlyingQuote, underlyingInsCode, view]);

  const maturities = useMemo(() => {
    const unique = new Map<string, { key: string; gregorian: string; jalali: string; days: number }>();
    for (const row of selectedRows) {
      const key = getMaturityKey(row);
      unique.set(key, {
        key,
        gregorian: row.maturity,
        jalali: row.maturityJalali,
        days: row.daysToMaturity,
      });
    }
    return [...unique.values()].sort((a, b) => a.days - b.days);
  }, [selectedRows]);

  const activeRows = useMemo(
    () => selectedRows.filter((row) => getMaturityKey(row) === selectedMaturity),
    [selectedMaturity, selectedRows],
  );

  const pairs = useMemo(() => {
    const grouped = new Map<number, OptionPair>();
    for (const row of activeRows) {
      const pair = grouped.get(row.strikePrice) ?? { strikePrice: row.strikePrice };
      pair[row.type] = row;
      grouped.set(row.strikePrice, pair);
    }
    return [...grouped.values()].sort((a, b) => a.strikePrice - b.strikePrice);
  }, [activeRows]);

  const optionUnderlyingQuote = selectedRows[0];
  const activeBook = underlyingBook?.insCode === underlyingInsCode ? underlyingBook : null;
  const latestFetchedAt = activeBook?.fetchedAt ?? updatedAt;
  const liveUnderlyingPrice = activeBook?.last ?? optionUnderlyingQuote?.underlyingLast ?? 0;
  const underlyingYesterday = activeBook?.yesterday ?? optionUnderlyingQuote?.underlyingYesterday ?? 0;
  const underlyingChange = underlyingYesterday > 0
    ? ((liveUnderlyingPrice - underlyingYesterday) / underlyingYesterday) * 100
    : null;
  const closestStrike = pairs.reduce<number | null>((closest, pair) => {
    if (!liveUnderlyingPrice) return null;
    if (closest === null) return pair.strikePrice;
    return Math.abs(pair.strikePrice - liveUnderlyingPrice) <
      Math.abs(closest - liveUnderlyingPrice)
      ? pair.strikePrice
      : closest;
  }, null);
  const activeMaturity = maturities.find((item) => item.key === selectedMaturity);

  function chooseUnderlying(symbol: string) {
    setSelectedUnderlying(symbol);
    setSelectedMaturity(firstMaturity(rows, symbol));
  }

  function exportChain() {
    const headers = [
      'نماد خرید', 'آخرین خرید', 'تقاضای خرید', 'عرضه خرید', 'حجم خرید', 'موقعیت باز خرید',
      'قیمت اعمال',
      'موقعیت باز فروش', 'حجم فروش', 'تقاضای فروش', 'عرضه فروش', 'آخرین فروش', 'نماد فروش',
    ];
    const body = pairs.map((pair) => [
      pair.call?.ticker, pair.call?.lastPrice, pair.call?.bid, pair.call?.ask,
      pair.call?.volume, pair.call?.openInterest, pair.strikePrice,
      pair.put?.openInterest, pair.put?.volume, pair.put?.bid, pair.put?.ask,
      pair.put?.lastPrice, pair.put?.ticker,
    ].map(csvCell).join(','));
    const blob = new Blob([`\uFEFF${headers.join(',')}\n${body.join('\n')}`], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${selectedUnderlying}-${activeMaturity?.jalali || activeMaturity?.gregorian}-option-chain.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="min-h-screen bg-background text-foreground" dir="rtl">
      <header className="app-header">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="brand-mark" aria-hidden="true"><TrendingUp className="size-5" /></div>
            <div>
              <h1 className="text-base font-black tracking-tight sm:text-lg">آپشن‌فایندر</h1>
              <p className="text-[11px] text-muted-foreground">دیده‌بان اختیار معامله ایران</p>
            </div>
          </div>

          <nav className="order-3 flex w-full items-center rounded-xl bg-slate-100 p-1 sm:order-none sm:w-auto" aria-label="بخش‌های برنامه">
            <button
              type="button"
              className={`nav-item ${view === 'chain' ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('chain')}
            >
              <Layers3 className="size-4" /> زنجیره آپشن
            </button>
            <button
              type="button"
              className={`nav-item ${['strategies', 'covered-call', 'bull-call-spread'].includes(view) ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('strategies')}
            >
              <Puzzle className="size-4" /> استراتژی
            </button>
            <button
              type="button"
              className={`nav-item ${view === 'marked' ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('marked')}
            >
              <Star className="size-4" fill={view === 'marked' ? 'currentColor' : 'none'} /> نشان‌شده‌ها
              {markedCount > 0 && <span className="nav-count">{number.format(markedCount)}</span>}
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 text-xs text-muted-foreground lg:flex">
              <span className="live-dot" />
              {latestFetchedAt
                ? `به‌روزرسانی ${new Date(latestFetchedAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}`
                : 'در حال اتصال'}
            </div>
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                void loadData(true);
                if (view !== 'strategies' && view !== 'marked') void loadUnderlyingQuote();
              }}
              disabled={refreshing}
            >
              <RefreshCw className={refreshing ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">به‌روزرسانی</span>
            </Button>
          </div>
        </div>
      </header>

      {view === 'chain' ? (
      <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
        <div className="chain-toolbar">
          <div className="min-w-[220px]">
            <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">دارایی پایه</p>
            <NativeSelect
              value={selectedUnderlying}
              onChange={(event) => chooseUnderlying(event.target.value)}
              className="w-full"
              aria-label="انتخاب دارایی پایه"
            >
              {underlyings.map(([symbol, info]) => (
                <NativeSelectOption key={symbol} value={symbol}>
                  {normalizePersian(symbol)} — {info.market}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>

          <div className="quote-card">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-black">{normalizePersian(selectedUnderlying) || '—'}</h2>
                {optionUnderlyingQuote && <Badge variant="outline">{optionUnderlyingQuote.market}</Badge>}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">آخرین معامله دارایی پایه</p>
            </div>
            <div className="text-left tabular-nums" dir="ltr">
              <p className="text-2xl font-black tracking-tight">{formatNumber(liveUnderlyingPrice)}</p>
              {underlyingChange !== null && (
                <p className={`mt-0.5 flex items-center justify-end gap-1 text-xs font-bold ${underlyingChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {underlyingChange >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                  {decimal.format(underlyingChange)}%
                </p>
              )}
              {activeBook && <p className="mt-0.5 text-[9px] text-muted-foreground">زمان بازار {formatMarketTime(activeBook.marketTime)}</p>}
            </div>
          </div>

          <div className="hidden min-w-56 grid-cols-2 gap-5 border-r border-slate-200 pr-5 xl:grid">
            <MiniStat label="قراردادهای این نماد" value={formatNumber(selectedRows.length)} />
            <MiniStat label="تعداد سررسید" value={formatNumber(maturities.length)} />
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
            بخشی از منابع پاسخ‌گو نبود؛ اطلاعات موجود از بازار فعال نمایش داده می‌شود.
          </div>
        )}
        {bookError && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {bookError}؛ قیمت موقت نمایش‌داده‌شده از فهرست آپشن‌هاست.
          </div>
        )}

        <div className="mt-5 flex items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-700">
              <Activity className="size-4" /> زنجیره قراردادها
            </div>
            <p className="mt-1 text-xs text-muted-foreground">یک سررسید را برای مقایسه‌ی اختیار خرید و فروش انتخاب کنید.</p>
          </div>
          <Button variant="outline" size="sm" onClick={exportChain} disabled={!pairs.length}>
            <Download /> خروجی زنجیره
          </Button>
        </div>

        <div className="maturity-tabs" role="tablist" aria-label="سررسیدهای قرارداد">
          {maturities.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={selectedMaturity === item.key}
              className={`maturity-tab ${selectedMaturity === item.key ? 'maturity-tab-active' : ''}`}
              onClick={() => setSelectedMaturity(item.key)}
            >
              <CalendarDays className="size-4" />
              <span className="font-bold">{item.jalali || item.gregorian}</span>
              <span className="tab-days">{number.format(item.days)} روز</span>
            </button>
          ))}
        </div>

        <div className="chain-panel">
          <TableHorizontalControls targetId="chain-table-scroll" />
          {error ? (
            <ErrorState message={error} onRetry={() => void loadData(true)} />
          ) : loading ? (
            <LoadingChain />
          ) : pairs.length === 0 ? (
            <div className="empty-state">
              <CalendarDays className="mb-3 size-7 text-muted-foreground" />
              <h3 className="font-bold">قراردادی برای این سررسید وجود ندارد</h3>
            </div>
          ) : (
            <div id="chain-table-scroll" className="table-scroll max-h-[67vh]">
              <Table className="min-w-[1180px] text-xs" dir="ltr">
                <TableHeader className="chain-table-head">
                  <TableRow className="chain-group-head hover:bg-transparent">
                    <TableHead colSpan={6} className="h-11 border-b border-amber-200 bg-amber-50/95 text-center text-amber-800">
                      اختیار فروش <span className="font-normal opacity-60">PUT</span>
                    </TableHead>
                    <TableHead rowSpan={2} className="strike-head w-28 min-w-28 text-center">قیمت اعمال</TableHead>
                    <TableHead colSpan={6} className="h-11 border-b border-blue-200 bg-blue-50/95 text-center text-blue-800">
                      اختیار خرید <span className="font-normal opacity-60">CALL</span>
                    </TableHead>
                  </TableRow>
                  <TableRow className="chain-columns hover:bg-transparent">
                    <ChainHead>نماد</ChainHead><ChainHead>آخرین</ChainHead><ChainHead>قیمت تقاضا</ChainHead>
                    <ChainHead>قیمت عرضه</ChainHead><ChainHead>حجم معاملات</ChainHead><ChainHead>موقعیت باز</ChainHead>
                    <ChainHead>موقعیت باز</ChainHead><ChainHead>حجم معاملات</ChainHead><ChainHead>قیمت تقاضا</ChainHead>
                    <ChainHead>قیمت عرضه</ChainHead><ChainHead>آخرین</ChainHead><ChainHead>نماد</ChainHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pairs.map((pair) => {
                    const isAtm = pair.strikePrice === closestStrike;
                    const callItm = liveUnderlyingPrice > pair.strikePrice;
                    const putItm = liveUnderlyingPrice < pair.strikePrice;
                    return (
                      <TableRow key={pair.strikePrice} className={`chain-row ${isAtm ? 'atm-row' : ''}`}>
                        <OptionCell option={pair.put} field="ticker" className={`symbol-cell ${putItm ? 'put-itm' : ''}`} />
                        <OptionCell option={pair.put} field="lastPrice" className={putItm ? 'put-itm' : ''} />
                        <QuoteCell value={pair.put?.bid} volume={pair.put?.bidVolume} tone="bid" className={putItm ? 'put-itm' : ''} />
                        <QuoteCell value={pair.put?.ask} volume={pair.put?.askVolume} tone="ask" className={putItm ? 'put-itm' : ''} />
                        <OptionCell option={pair.put} field="volume" className={putItm ? 'put-itm' : ''} />
                        <OptionCell option={pair.put} field="openInterest" className={putItm ? 'put-itm' : ''} />

                        <TableCell className="strike-cell">
                          {isAtm && <span className="atm-badge">ATM</span>}
                          <span>{formatNumber(pair.strikePrice)}</span>
                        </TableCell>

                        <OptionCell option={pair.call} field="openInterest" className={callItm ? 'call-itm' : ''} />
                        <OptionCell option={pair.call} field="volume" className={callItm ? 'call-itm' : ''} />
                        <QuoteCell value={pair.call?.bid} volume={pair.call?.bidVolume} tone="bid" className={callItm ? 'call-itm' : ''} />
                        <QuoteCell value={pair.call?.ask} volume={pair.call?.askVolume} tone="ask" className={callItm ? 'call-itm' : ''} />
                        <OptionCell option={pair.call} field="lastPrice" className={callItm ? 'call-itm' : ''} />
                        <OptionCell option={pair.call} field="ticker" className={`symbol-cell ${callItm ? 'call-itm' : ''}`} />
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {!loading && !error && pairs.length > 0 && (
            <div className="chain-footer">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <span><strong>{number.format(pairs.length)}</strong> قیمت اعمال</span>
                <span><strong>{number.format(activeRows.length)}</strong> قرارداد</span>
                <span className="flex items-center gap-1"><Clock3 className="size-3.5" /> {number.format(activeMaturity?.days ?? 0)} روز تا سررسید</span>
              </div>
              <div className="flex items-center gap-4">
                <span className="font-bold text-slate-600">عدد زیر قیمت عرضه/تقاضا = حجم سفارش در سرخط</span>
                <span className="legend-item"><i className="bg-blue-50" /> خرید ITM</span>
                <span className="legend-item"><i className="bg-amber-50" /> فروش ITM</span>
              </div>
            </div>
          )}
        </div>

        <p className="mt-4 text-center text-[11px] text-muted-foreground">
          منبع: TSETMC · قیمت‌ها به ریال · اطلاعات صرفاً برای تحلیل بازار است.
        </p>
      </section>
      ) : view === 'strategies' ? (
        <StrategiesView
          onOpenCoveredCall={() => setView('covered-call')}
          onOpenBullCallSpread={() => setView('bull-call-spread')}
        />
      ) : view === 'covered-call' ? (
        <CoveredCallView
          rows={rows}
          selectedUnderlying={selectedUnderlying}
          selectedMaturity={selectedMaturity}
          underlyings={underlyings}
          onUnderlyingChange={chooseUnderlying}
          onMaturityChange={setSelectedMaturity}
          onBack={() => setView('strategies')}
          loading={loading}
          error={error}
          onRetry={() => void loadData(true)}
          activeBook={activeBook}
          bookError={bookError}
        />
      ) : view === 'bull-call-spread' ? (
        <BullCallSpreadView
          rows={rows}
          selectedUnderlying={selectedUnderlying}
          selectedMaturity={selectedMaturity}
          underlyings={underlyings}
          onUnderlyingChange={chooseUnderlying}
          onMaturityChange={setSelectedMaturity}
          onBack={() => setView('strategies')}
          loading={loading}
          error={error}
          onRetry={() => void loadData(true)}
          activeBook={activeBook}
          bookError={bookError}
        />
      ) : (
        <AllMarkedOpportunitiesView rows={rows} loading={loading} />
      )}
    </main>
  );
}

function readStringArray(storageKey: string): string[] {
  try {
    const saved = window.localStorage.getItem(storageKey);
    const values = saved ? JSON.parse(saved) as unknown : [];
    return Array.isArray(values) && values.every((value) => typeof value === 'string')
      ? values as string[]
      : [];
  } catch {
    return [];
  }
}

function recoverLegacyMarkedOpportunities(
  rows: OptionRow[],
  persisted: MarkedOpportunity[],
) {
  const recovered: MarkedOpportunity[] = [];
  const known = new Set(persisted.map((item) => `${item.strategy}:${item.id}`));
  const rowsById = new Map(rows.map((row) => [row.id, row]));

  for (const id of readStringArray(COVERED_CALL_MARKS_KEY)) {
    if (known.has(`covered-call:${id}`)) continue;
    const option = rowsById.get(id);
    if (!option) continue;
    recovered.push({
      id,
      strategy: 'covered-call',
      strategyLabel: 'Covered Call',
      underlying: option.underlying,
      maturity: option.maturityJalali || option.maturity,
      maturityGregorian: option.maturity,
      daysToMaturity: option.daysToMaturity,
      primaryTicker: option.ticker,
      primaryStrike: option.strikePrice,
      activeTrading: option.bid > 0 && option.bidVolume > 0 && option.ask > 0 && option.askVolume > 0,
      breakEven: Number.NaN,
      maxReturnPercent: Number.NaN,
      ytmPercent: Number.NaN,
      hedgePercent: Number.NaN,
      capturedAt: '',
    });
  }

  const calls = rows.filter((row) => row.type === 'call');
  for (const id of readStringArray(BULL_CALL_MARKS_KEY)) {
    if (known.has(`bull-call-spread:${id}`)) continue;
    let longCall: OptionRow | undefined;
    let shortCall: OptionRow | undefined;
    for (const candidate of calls) {
      if (!id.startsWith(`${candidate.id}-`)) continue;
      const possibleShort = rowsById.get(id.slice(candidate.id.length + 1));
      if (possibleShort?.type === 'call' &&
        possibleShort.underlying === candidate.underlying &&
        getMaturityKey(possibleShort) === getMaturityKey(candidate)) {
        longCall = candidate;
        shortCall = possibleShort;
        break;
      }
    }
    if (!longCall || !shortCall) continue;
    recovered.push({
      id,
      strategy: 'bull-call-spread',
      strategyLabel: 'Bull Call Spread',
      underlying: longCall.underlying,
      maturity: longCall.maturityJalali || longCall.maturity,
      maturityGregorian: longCall.maturity,
      daysToMaturity: longCall.daysToMaturity,
      primaryTicker: longCall.ticker,
      secondaryTicker: shortCall.ticker,
      primaryStrike: longCall.strikePrice,
      secondaryStrike: shortCall.strikePrice,
      activeTrading: longCall.ask > 0 && longCall.askVolume > 0 &&
        shortCall.bid > 0 && shortCall.bidVolume > 0,
      breakEven: Number.NaN,
      maxReturnPercent: Number.NaN,
      ytmPercent: Number.NaN,
      hedgePercent: Number.NaN,
      maxLoss: Number.NaN,
      riskReward: Number.NaN,
      capturedAt: '',
    });
  }

  return recovered;
}

function AllMarkedOpportunitiesView({ rows, loading }: { rows: OptionRow[]; loading: boolean }) {
  const [opportunities, setOpportunities] = useState<MarkedOpportunity[]>([]);

  useEffect(() => {
    const refresh = () => {
      const persisted = readMarkedOpportunities();
      const legacy = recoverLegacyMarkedOpportunities(rows, persisted);
      setOpportunities([...persisted, ...legacy].sort((a, b) =>
        a.daysToMaturity - b.daysToMaturity || a.strategyLabel.localeCompare(b.strategyLabel),
      ));
    };
    refresh();
    window.addEventListener(MARKS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(MARKS_CHANGED_EVENT, refresh);
  }, [rows]);

  const coveredCount = opportunities.filter((item) => item.strategy === 'covered-call').length;
  const spreadCount = opportunities.filter((item) => item.strategy === 'bull-call-spread').length;

  return (
    <section className="marked-page mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      <div className="marked-page-hero">
        <div className="strategy-icon marked-page-icon"><ClipboardList className="size-6" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">فرصت‌های نشان‌شده</h2>
            <Badge className="bg-amber-100 text-amber-900">{number.format(opportunities.length)} مورد</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            همه انتخاب‌ها از تمام استراتژی‌ها، مرتب‌شده بر اساس نزدیک‌ترین سررسید
          </p>
        </div>
        <div className="marked-summary">
          <span><strong>{number.format(coveredCount)}</strong> Covered Call</span>
          <span><strong>{number.format(spreadCount)}</strong> Bull Call Spread</span>
        </div>
        <Button className="print-button" variant="outline" onClick={() => window.print()} disabled={!opportunities.length}>
          <Printer /> چاپ / ذخیره PDF
        </Button>
      </div>

      <div className="marked-report-meta">
        <span>گزارش نشان‌شده‌های آپشن‌فایندر</span>
        <span>{new Date().toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' })}</span>
      </div>

      {loading && opportunities.length === 0 ? (
        <LoadingChain />
      ) : opportunities.length === 0 ? (
        <div className="marked-empty">
          <Star className="size-9 text-amber-500" />
          <h3 className="mt-3 text-lg font-black">هنوز فرصتی نشان نشده است</h3>
          <p className="mt-1 text-sm text-muted-foreground">در جدول هر استراتژی، دکمه ستاره را بزنید تا آن فرصت اینجا اضافه شود.</p>
        </div>
      ) : (
        <div className="marked-report-table-wrap">
          <Table className="marked-report-table text-xs">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>ردیف</TableHead>
                <TableHead>استراتژی</TableHead>
                <TableHead>دارایی پایه</TableHead>
                <TableHead>قراردادها</TableHead>
                <TableHead>تاریخ سررسید</TableHead>
                <TableHead>روز مانده</TableHead>
                <TableHead>قیمت اعمال</TableHead>
                <TableHead>YTM</TableHead>
                <TableHead>حداکثر بازده</TableHead>
                <TableHead>سر‌به‌سر</TableHead>
                <TableHead>ریسک / پوشش</TableHead>
                <TableHead>وضعیت</TableHead>
                <TableHead className="report-actions">حذف</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {opportunities.map((item, index) => (
                <TableRow key={`${item.strategy}-${item.id}`} className={item.activeTrading ? '' : 'inactive-strategy-row'}>
                  <TableCell className="font-bold text-slate-400">{number.format(index + 1)}</TableCell>
                  <TableCell>
                    <Badge className={item.strategy === 'covered-call' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}>
                      {item.strategyLabel}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-black">{normalizePersian(item.underlying)}</TableCell>
                  <TableCell>
                    <div className="report-contracts">
                      <strong>{normalizePersian(item.primaryTicker)}</strong>
                      {item.secondaryTicker && <><span>←</span><strong>{normalizePersian(item.secondaryTicker)}</strong></>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <strong>{item.maturity}</strong>
                    {item.maturityGregorian && item.maturityGregorian !== item.maturity &&
                      <span className="report-secondary-date">{item.maturityGregorian}</span>}
                  </TableCell>
                  <TableCell>{number.format(item.daysToMaturity)}</TableCell>
                  <TableCell>
                    {formatNumber(item.primaryStrike)}
                    {item.secondaryStrike !== undefined && ` ← ${formatNumber(item.secondaryStrike)}`}
                  </TableCell>
                  <TableCell className="font-black text-emerald-700">{formatPercent(item.ytmPercent)}</TableCell>
                  <TableCell className="font-black">{formatPercent(item.maxReturnPercent)}</TableCell>
                  <TableCell>{formatNumber(Number.isFinite(item.breakEven) ? Math.round(item.breakEven) : undefined)}</TableCell>
                  <TableCell>
                    {item.strategy === 'bull-call-spread'
                      ? <>R/R: <strong>{typeof item.riskReward === 'number' && Number.isFinite(item.riskReward) ? decimal.format(item.riskReward) : '—'}</strong></>
                      : <>پوشش: <strong>{formatPercent(item.hedgePercent)}</strong></>}
                  </TableCell>
                  <TableCell>
                    <Badge className={item.activeTrading ? 'market-active' : 'market-inactive'}>
                      {item.activeTrading ? 'فعال' : 'غیرفعال'}
                    </Badge>
                  </TableCell>
                  <TableCell className="report-actions">
                    <button
                      type="button"
                      className="remove-mark-button"
                      onClick={() => removePersistedMark(item)}
                      aria-label={`حذف ${item.primaryTicker} از نشان‌شده‌ها`}
                      title="حذف نشان"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {opportunities.some((item) => !item.capturedAt) && (
        <p className="legacy-marks-note">بعضی انتخاب‌ها مربوط به نسخه قبلی‌اند؛ اطلاعات پایه نمایش داده شده و مقادیر محاسباتی پس از نشان‌گذاری دوباره تکمیل می‌شوند.</p>
      )}
    </section>
  );
}

function StrategiesView({
  onOpenCoveredCall,
  onOpenBullCallSpread,
}: {
  onOpenCoveredCall: () => void;
  onOpenBullCallSpread: () => void;
}) {
  return (
    <section className="mx-auto max-w-[1680px] px-4 py-7 sm:px-6 sm:py-10">
      <div className="mb-7">
        <div className="flex items-center gap-2 text-xs font-bold text-emerald-700">
          <Puzzle className="size-4" /> آزمایشگاه استراتژی
        </div>
        <h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">استراتژی‌های اختیار معامله</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          نماد و سررسید را انتخاب کنید تا فرصت‌های هر استراتژی با داده زنده بازار محاسبه و مقایسه شوند.
        </p>
      </div>

      <div className="strategy-grid">
        <button type="button" className="strategy-card" onClick={onOpenCoveredCall}>
          <div className="strategy-icon"><ShieldCheck className="size-6" /></div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Covered Call</h3>
              <Badge className="bg-emerald-100 text-emerald-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              خرید دارایی پایه و فروش اختیار خرید برای کسب بازده و ایجاد حاشیه پوشش ریسک.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">بازده تا سررسید</span>
              <span className="strategy-tag">YTM</span>
              <span className="strategy-tag">نقطه سر‌به‌سر</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-emerald-700" />
        </button>

        <button type="button" className="strategy-card" onClick={onOpenBullCallSpread}>
          <div className="strategy-icon strategy-icon-blue"><TrendingUp className="size-6" /></div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Bull Call Spread</h3>
              <Badge className="bg-blue-100 text-blue-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              خرید کال با اعمال پایین‌تر و فروش کال با اعمال بالاتر؛ وجه فروش، هزینه ورود به اسپرد را کاهش می‌دهد.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">R/R</span>
              <span className="strategy-tag">YTM مؤثر</span>
              <span className="strategy-tag">حداکثر سود و زیان</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-blue-700" />
        </button>
      </div>
    </section>
  );
}

function CoveredCallView({
  rows,
  selectedUnderlying,
  selectedMaturity,
  underlyings,
  onUnderlyingChange,
  onMaturityChange,
  onBack,
  loading,
  error,
  onRetry,
  activeBook,
  bookError,
}: {
  rows: OptionRow[];
  selectedUnderlying: string;
  selectedMaturity: string;
  underlyings: [string, { market: string; openInterest: number }][];
  onUnderlyingChange: (symbol: string) => void;
  onMaturityChange: (maturity: string) => void;
  onBack: () => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  activeBook: UnderlyingOrderBook | null;
  bookError: string;
}) {
  const [minimumYtm, setMinimumYtm] = useState('40');
  const [showBlackScholes, setShowBlackScholes] = useState(false);
  const [volatility, setVolatility] = useState('');
  const [riskFreeRate, setRiskFreeRate] = useState('');
  const [dividendYield, setDividendYield] = useState('0');
  const { markedIds, toggleMarked } = usePersistedMarks(COVERED_CALL_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(() => {
    const unique = new Map<string, { key: string; gregorian: string; jalali: string; days: number }>();
    for (const row of selectedRows) {
      const key = getMaturityKey(row);
      unique.set(key, {
        key,
        gregorian: row.maturity,
        jalali: row.maturityJalali,
        days: row.daysToMaturity,
      });
    }
    return [...unique.values()].sort((a, b) => a.days - b.days);
  }, [selectedRows]);
  const activeMaturity = maturities.find((item) => item.key === selectedMaturity);
  const purchaseAsk = activeBook?.ask ?? 0;
  const volatilityValue = Number.parseFloat(volatility);
  const riskFreeRateValue = Number.parseFloat(riskFreeRate);
  const dividendYieldValue = Number.parseFloat(dividendYield);
  const hasBlackScholesInputs = volatility.trim() !== '' && riskFreeRate.trim() !== '' &&
    Number.isFinite(volatilityValue) && volatilityValue > 0 &&
    Number.isFinite(riskFreeRateValue) && Number.isFinite(dividendYieldValue);
  const strategyData = useMemo<CoveredCallItem[]>(() => {
    const underlyingBuyFee = activeBook?.isEtf ? ETF_BUY_FEE : STOCK_BUY_FEE;
    const settlementTax = activeBook?.isEtf ? 0 : STOCK_SETTLEMENT_TAX;
    const stockAcquisitionCost = purchaseAsk > 0
      ? purchaseAsk * (1 + underlyingBuyFee)
      : Number.NaN;
    return selectedRows
      .filter((row) => row.type === 'call' && getMaturityKey(row) === selectedMaturity)
      .map((option) => {
        const netOptionPremium = option.bid * (1 - OPTION_SELL_FEE);
        const breakEven = stockAcquisitionCost - netOptionPremium;
        const settlementProceeds = option.strikePrice *
          (1 - OPTION_EXERCISE_FEE - settlementTax);
        const maxProfit = settlementProceeds - breakEven;
        const maxReturnPercent = breakEven > 0 ? (maxProfit / breakEven) * 100 : Number.NaN;
        const maturityFactor = breakEven > 0 ? settlementProceeds / breakEven : 0;
        const ytmPercent = option.daysToMaturity > 0 && maturityFactor > 0
          ? (Math.pow(maturityFactor, 365 / option.daysToMaturity) - 1) * 100
          : Number.NaN;
        const hedgePercent = purchaseAsk > 0
          ? ((breakEven - purchaseAsk) / purchaseAsk) * 100
          : Number.NaN;
        const distanceToMaxProfitPercent = purchaseAsk > 0
          ? ((option.strikePrice - purchaseAsk) / purchaseAsk) * 100
          : Number.NaN;
        const blackScholesPrice = hasBlackScholesInputs
          ? blackScholesCall(
            activeBook?.last ?? purchaseAsk,
            option.strikePrice,
            option.daysToMaturity / 365,
            riskFreeRateValue / 100,
            volatilityValue / 100,
            dividendYieldValue / 100,
          )
          : Number.NaN;
        const activeTrading = option.bid > 0 && option.bidVolume > 0 &&
          option.ask > 0 && option.askVolume > 0 && purchaseAsk > 0 &&
          (activeBook?.askVolume ?? 0) > 0;
        return {
          id: option.id,
          activeTrading,
          lastPrice: option.lastPrice,
          ticker: option.ticker,
          moneyness: getCallMoneyness(activeBook?.last || option.underlyingLast, option.strikePrice),
          strikePrice: option.strikePrice,
          openInterest: option.openInterest,
          bid: option.bid,
          bidVolume: option.bidVolume,
          breakEven,
          maxReturnPercent,
          ytmPercent,
          hedgePercent,
          distanceToMaxProfitPercent,
          blackScholesPrice,
          marked: markedIds.has(option.id),
          toggleMarked: () => toggleMarked(option.id, {
            id: option.id,
            strategy: 'covered-call',
            strategyLabel: 'Covered Call',
            underlying: selectedUnderlying,
            maturity: option.maturityJalali || option.maturity,
            maturityGregorian: option.maturity,
            daysToMaturity: option.daysToMaturity,
            primaryTicker: option.ticker,
            primaryStrike: option.strikePrice,
            activeTrading,
            breakEven,
            maxReturnPercent,
            ytmPercent,
            hedgePercent,
            capturedAt: new Date().toISOString(),
          }),
        };
      })
      .sort((a, b) => Number(b.activeTrading) - Number(a.activeTrading) || b.maxReturnPercent - a.maxReturnPercent);
  }, [
    activeBook,
    dividendYieldValue,
    hasBlackScholesInputs,
    markedIds,
    purchaseAsk,
    riskFreeRateValue,
    selectedMaturity,
    selectedRows,
    selectedUnderlying,
    toggleMarked,
    volatilityValue,
  ]);

  const minimumYtmValue = Number.parseFloat(minimumYtm);
  const markedStrategyData = useMemo(
    () => strategyData.filter((item) => item.marked),
    [strategyData],
  );
  const filteredStrategyData = useMemo(
    () => strategyData.filter((item) => !item.marked &&
      (!Number.isFinite(minimumYtmValue) || item.ytmPercent >= minimumYtmValue)),
    [minimumYtmValue, strategyData],
  );

  const table = useTable({
    features: coveredCallFeatures,
    columns: coveredCallColumns,
    data: filteredStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    columns: coveredCallColumns,
    data: markedStrategyData,
  });
  const activeCount = strategyData.filter((item) => item.activeTrading).length;

  return (
    <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      <button type="button" className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-emerald-700" onClick={onBack}>
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>

      <div className="strategy-hero">
        <div className="strategy-icon"><ShieldCheck className="size-6" /></div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">Covered Call</h2>
            <Badge className="bg-emerald-100 text-emerald-800">فروش کال پوشش‌داده‌شده</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">مقایسه فرصت‌های فروش اختیار خرید در برابر نگهداری دارایی پایه</p>
        </div>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">آخرین معامله {normalizePersian(selectedUnderlying)}</p>
          <p className="mt-1 text-2xl font-black">{formatNumber(activeBook?.last)}</p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">
            Ask محاسبات: {formatNumber(purchaseAsk)} · زمان بازار {formatMarketTime(activeBook?.marketTime)}
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[240px_1fr_170px_auto] lg:items-end">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted-foreground">۱. انتخاب نماد</p>
            <button
              type="button"
              className={`black-scholes-trigger ${showBlackScholes ? 'black-scholes-trigger-active' : ''}`}
              onClick={() => setShowBlackScholes((current) => !current)}
              aria-expanded={showBlackScholes}
            >
              <Calculator className="size-3.5" /> بلک–شولز
            </button>
          </div>
          <NativeSelect value={selectedUnderlying} onChange={(event) => onUnderlyingChange(event.target.value)} className="w-full">
            {underlyings.map(([symbol, info]) => (
              <NativeSelectOption key={symbol} value={symbol}>{normalizePersian(symbol)} — {info.market}</NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">۲. انتخاب سررسید</p>
          <div className="maturity-tabs compact-maturity-tabs !p-0" role="tablist" aria-label="سررسید Covered Call">
            {maturities.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selectedMaturity === item.key}
                className={`maturity-tab ${selectedMaturity === item.key ? 'maturity-tab-active' : ''}`}
                onClick={() => onMaturityChange(item.key)}
              >
                <CalendarDays className="size-4" />
                <span className="font-bold">{item.jalali || item.gregorian}</span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">حداقل YTM</p>
          <div className="relative">
            <Input
              type="number"
              inputMode="decimal"
              value={minimumYtm}
              onChange={(event) => setMinimumYtm(event.target.value)}
              className="h-10 bg-white pl-8 text-left tabular-nums"
              dir="ltr"
              aria-label="حداقل YTM"
            />
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">٪</span>
          </div>
        </div>
        <div className="flex gap-2">
          <MiniStatCard label="کال‌های فعال" value={activeCount} tone="green" />
          <MiniStatCard label="منتخب" value={markedStrategyData.length} tone="slate" />
          <MiniStatCard label="نتیجه فیلتر" value={filteredStrategyData.length} tone="slate" />
        </div>
      </div>

      {showBlackScholes && (
        <div className="black-scholes-panel mt-3">
          <div className="flex min-w-52 items-center gap-2">
            <div className="strategy-icon !h-9 !w-9 !rounded-lg"><Calculator className="size-4" /></div>
            <div>
              <p className="text-xs font-black">ورودی‌های بلک–شولز</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">قیمت لحظه‌ای و زمان سررسید خودکار خوانده می‌شوند.</p>
            </div>
          </div>
          <BlackScholesInput label="نوسان سالانه" value={volatility} onChange={setVolatility} placeholder="مثلاً ۴۵" />
          <HistoricalVolatilityButton
            insCode={selectedRows[0]?.underlyingInsCode ?? ''}
            onCalculated={setVolatility}
          />
          <BlackScholesInput label="نرخ بدون ریسک" value={riskFreeRate} onChange={setRiskFreeRate} placeholder="مثلاً ۳۰" />
          <BlackScholesInput label="بازده نقدی" value={dividendYield} onChange={setDividendYield} placeholder="۰" />
          <div className={`bs-status ${hasBlackScholesInputs ? 'bs-status-ready' : ''}`}>
            {hasBlackScholesInputs ? 'ستون ارزش نظری محاسبه شد' : 'نوسان و نرخ بدون ریسک را وارد کنید'}
          </div>
        </div>
      )}

      {bookError && <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">{bookError} محاسبات بازده تا دریافت Ask معتبر انجام نمی‌شود.</div>}

      {markedStrategyData.length > 0 && (
        <section className="marked-opportunities mt-4" aria-label="فرصت‌های منتخب Covered Call">
          <div className="marked-opportunities-head">
            <div>
              <div className="flex items-center gap-2 text-xs font-black text-amber-800"><Star className="size-4" fill="currentColor" /> فرصت‌های منتخب</div>
              <p className="mt-1 text-[10px] text-muted-foreground">این موارد از جدول اصلی جدا شده‌اند و قیمت و محاسباتشان خودکار به‌روزرسانی می‌شود.</p>
            </div>
            <Badge className="bg-amber-100 text-amber-900">{number.format(markedStrategyData.length)} مورد</Badge>
          </div>
          <TableHorizontalControls targetId="covered-call-marked-table-scroll" />
          <div id="covered-call-marked-table-scroll" className="table-scroll max-h-[42vh]">
            <Table className="min-w-[1750px] text-xs">
              <TableHeader className="strategy-table-head marked-table-head">
                {markedTable.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-transparent">
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead key={header.id} className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}>
                          {header.isPlaceholder ? null : (
                            <button type="button" className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-amber-700" onClick={header.column.getToggleSortingHandler()}>
                              <markedTable.FlexRender header={header} />
                              <ArrowUpDown className={`size-3.5 ${sorted ? 'text-amber-700' : 'opacity-25'}`} />
                              {sorted && <span className="text-[9px] text-amber-700">{sorted === 'asc' ? '↑' : '↓'}</span>}
                            </button>
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {markedTable.getRowModel().rows.map((row) => (
                  <TableRow key={row.id} className={row.original.activeTrading ? 'marked-table-row' : 'inactive-strategy-row'}>
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id} className={`h-12 border-x border-amber-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}>
                        <markedTable.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <div className="strategy-table-panel mt-4">
        <TableHorizontalControls targetId="covered-call-table-scroll" />
        {error ? <ErrorState message={error} onRetry={onRetry} /> : loading ? <LoadingChain /> : (
          <div id="covered-call-table-scroll" className="table-scroll max-h-[66vh]">
            <Table className="min-w-[1750px] text-xs">
              <TableHeader className="strategy-table-head">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-transparent">
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead key={header.id} className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}>
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-emerald-700"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <table.FlexRender header={header} />
                              <ArrowUpDown className={`size-3.5 ${sorted ? 'text-emerald-700' : 'opacity-25'}`} />
                              {sorted && <span className="text-[9px] text-emerald-700">{sorted === 'asc' ? '↑' : '↓'}</span>}
                            </button>
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id} className={row.original.activeTrading ? '' : 'inactive-strategy-row'}>
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id} className={`h-12 border-x border-slate-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}>
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {!loading && !error && (
          <div className="strategy-formula-note">
            <CircleDollarSign className="size-4 shrink-0" />
            خرید دارایی پایه با Ask و فروش کال با Bid محاسبه می‌شود. کارمزد خرید دارایی، فروش آپشن، اعمال و مالیات تسویه سهام در بازده خالص لحاظ شده‌اند؛ ETF از مالیات تسویه معاف است. YTM بازده مرکب سالانه است و ردیف خاکستری سفارش معتبر دوطرفه ندارد.
            علامت هر دو ستون فاصله یکسان است: مثبت یعنی دارایی پایه باید به همان درصد رشد کند تا به نقطه برسد؛ منفی یعنی آن نقطه به همان درصد پایین‌تر از قیمت فعلی است؛ صفر یعنی قیمت فعلی تقریباً روی نقطه قرار دارد. فاصله تا سود حداکثر بر مبنای قیمت اعمال است. ارزش بلک–شولز با آخرین معامله دارایی پایه محاسبه می‌شود.
            {activeBook && <span className="whitespace-nowrap">نوع دارایی: <strong>{activeBook.assetType}</strong></span>}
            {activeMaturity && <strong className="mr-auto whitespace-nowrap">سررسید: {activeMaturity.jalali || activeMaturity.gregorian}</strong>}
          </div>
        )}
      </div>
    </section>
  );
}

function BullCallSpreadView({
  rows,
  selectedUnderlying,
  selectedMaturity,
  underlyings,
  onUnderlyingChange,
  onMaturityChange,
  onBack,
  loading,
  error,
  onRetry,
  activeBook,
  bookError,
}: {
  rows: OptionRow[];
  selectedUnderlying: string;
  selectedMaturity: string;
  underlyings: [string, { market: string; openInterest: number }][];
  onUnderlyingChange: (symbol: string) => void;
  onMaturityChange: (maturity: string) => void;
  onBack: () => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  activeBook: UnderlyingOrderBook | null;
  bookError: string;
}) {
  const [minimumYtm, setMinimumYtm] = useState('');
  const [minimumRiskReward, setMinimumRiskReward] = useState('');
  const [showBlackScholes, setShowBlackScholes] = useState(false);
  const [volatility, setVolatility] = useState('');
  const [riskFreeRate, setRiskFreeRate] = useState('');
  const [dividendYield, setDividendYield] = useState('0');
  const { markedIds, toggleMarked } = usePersistedMarks(BULL_CALL_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(() => {
    const unique = new Map<string, { key: string; gregorian: string; jalali: string; days: number }>();
    for (const row of selectedRows) {
      const key = getMaturityKey(row);
      unique.set(key, {
        key,
        gregorian: row.maturity,
        jalali: row.maturityJalali,
        days: row.daysToMaturity,
      });
    }
    return [...unique.values()].sort((a, b) => a.days - b.days);
  }, [selectedRows]);
  const activeMaturity = maturities.find((item) => item.key === selectedMaturity);
  const volatilityValue = Number.parseFloat(volatility);
  const riskFreeRateValue = Number.parseFloat(riskFreeRate);
  const dividendYieldValue = Number.parseFloat(dividendYield);
  const hasBlackScholesInputs = volatility.trim() !== '' && riskFreeRate.trim() !== '' &&
    Number.isFinite(volatilityValue) && volatilityValue > 0 &&
    Number.isFinite(riskFreeRateValue) && Number.isFinite(dividendYieldValue);

  const strategyData = useMemo<BullCallSpreadItem[]>(() => {
    const calls = selectedRows
      .filter((row) => row.type === 'call' && getMaturityKey(row) === selectedMaturity)
      .sort((a, b) => a.strikePrice - b.strikePrice);
    const combinations: BullCallSpreadItem[] = [];
    const settlementTax = activeBook?.isEtf ? 0 : STOCK_SETTLEMENT_TAX;
    const spot = activeBook?.last || selectedRows[0]?.underlyingLast || 0;

    for (let longIndex = 0; longIndex < calls.length; longIndex += 1) {
      const longCall = calls[longIndex];
      for (let shortIndex = longIndex + 1; shortIndex < calls.length; shortIndex += 1) {
        const shortCall = calls[shortIndex];
        if (shortCall.strikePrice <= longCall.strikePrice) continue;

        const longCost = longCall.ask * (1 + OPTION_BUY_FEE);
        const shortCredit = shortCall.bid * (1 - OPTION_SELL_FEE);
        const netDebit = longCost - shortCredit;
        const exerciseCosts = longCall.strikePrice * OPTION_EXERCISE_FEE +
          shortCall.strikePrice * (OPTION_EXERCISE_FEE + settlementTax);
        const strikeWidth = shortCall.strikePrice - longCall.strikePrice;
        const maxProfit = strikeWidth - netDebit - exerciseCosts;
        const maxLoss = Math.max(netDebit, 0);
        const breakEven = longCall.strikePrice + netDebit +
          longCall.strikePrice * OPTION_EXERCISE_FEE;
        const maxReturnPercent = maxLoss > 0 ? (maxProfit / maxLoss) * 100 : Number.NaN;
        const returnFactor = maxLoss > 0 ? 1 + maxProfit / maxLoss : 0;
        const ytmPercent = longCall.daysToMaturity > 0 && returnFactor > 0
          ? (Math.pow(returnFactor, 365 / longCall.daysToMaturity) - 1) * 100
          : Number.NaN;
        const riskReward = maxLoss > 0 ? maxProfit / maxLoss : Number.NaN;
        const hedgePercent = spot > 0 ? ((breakEven - spot) / spot) * 100 : Number.NaN;
        const distanceToMaxProfitPercent = spot > 0
          ? ((shortCall.strikePrice - spot) / spot) * 100
          : Number.NaN;
        const blackScholesPrice = hasBlackScholesInputs
          ? blackScholesCall(
            spot,
            longCall.strikePrice,
            longCall.daysToMaturity / 365,
            riskFreeRateValue / 100,
            volatilityValue / 100,
            dividendYieldValue / 100,
          ) - blackScholesCall(
            spot,
            shortCall.strikePrice,
            shortCall.daysToMaturity / 365,
            riskFreeRateValue / 100,
            volatilityValue / 100,
            dividendYieldValue / 100,
          )
          : Number.NaN;
        const activeTrading = longCall.ask > 0 && longCall.askVolume > 0 &&
          longCall.bid > 0 && longCall.bidVolume > 0 &&
          shortCall.bid > 0 && shortCall.bidVolume > 0 &&
          shortCall.ask > 0 && shortCall.askVolume > 0;
        const combinationId = `${longCall.id}-${shortCall.id}`;

        combinations.push({
          id: combinationId,
          activeTrading,
          longTicker: longCall.ticker,
          longMoneyness: getCallMoneyness(spot, longCall.strikePrice),
          shortTicker: shortCall.ticker,
          shortMoneyness: getCallMoneyness(spot, shortCall.strikePrice),
          longLast: longCall.lastPrice,
          shortLast: shortCall.lastPrice,
          longStrike: longCall.strikePrice,
          shortStrike: shortCall.strikePrice,
          longOpenInterest: longCall.openInterest,
          shortOpenInterest: shortCall.openInterest,
          longAsk: longCall.ask,
          longAskVolume: longCall.askVolume,
          shortBid: shortCall.bid,
          shortBidVolume: shortCall.bidVolume,
          breakEven,
          maxReturnPercent,
          maxLoss,
          ytmPercent,
          hedgePercent,
          distanceToMaxProfitPercent,
          riskReward,
          blackScholesPrice,
          marked: markedIds.has(combinationId),
          toggleMarked: () => toggleMarked(combinationId, {
            id: combinationId,
            strategy: 'bull-call-spread',
            strategyLabel: 'Bull Call Spread',
            underlying: selectedUnderlying,
            maturity: longCall.maturityJalali || longCall.maturity,
            maturityGregorian: longCall.maturity,
            daysToMaturity: longCall.daysToMaturity,
            primaryTicker: longCall.ticker,
            secondaryTicker: shortCall.ticker,
            primaryStrike: longCall.strikePrice,
            secondaryStrike: shortCall.strikePrice,
            activeTrading,
            breakEven,
            maxReturnPercent,
            ytmPercent,
            hedgePercent,
            maxLoss,
            riskReward,
            capturedAt: new Date().toISOString(),
          }),
        });
      }
    }
    return combinations.sort((a, b) =>
      Number(b.activeTrading) - Number(a.activeTrading) || b.riskReward - a.riskReward,
    );
  }, [
    activeBook,
    dividendYieldValue,
    hasBlackScholesInputs,
    markedIds,
    riskFreeRateValue,
    selectedMaturity,
    selectedRows,
    selectedUnderlying,
    toggleMarked,
    volatilityValue,
  ]);

  const minimumYtmValue = Number.parseFloat(minimumYtm);
  const minimumRiskRewardValue = Number.parseFloat(minimumRiskReward);
  const markedStrategyData = useMemo(
    () => strategyData.filter((item) => item.marked),
    [strategyData],
  );
  const filteredStrategyData = useMemo(() => strategyData.filter((item) =>
    !item.marked &&
    (!Number.isFinite(minimumYtmValue) || item.ytmPercent >= minimumYtmValue) &&
    (!Number.isFinite(minimumRiskRewardValue) || item.riskReward >= minimumRiskRewardValue),
  ), [minimumRiskRewardValue, minimumYtmValue, strategyData]);
  const table = useTable({
    features: coveredCallFeatures,
    columns: bullCallColumns,
    data: filteredStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    columns: bullCallColumns,
    data: markedStrategyData,
  });
  const activeCount = strategyData.filter((item) => item.activeTrading).length;

  return (
    <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      <button type="button" className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-blue-700" onClick={onBack}>
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>

      <div className="strategy-hero bull-call-hero">
        <div className="strategy-icon strategy-icon-blue"><TrendingUp className="size-6" /></div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">Bull Call Spread</h2>
            <Badge className="bg-blue-100 text-blue-800">اسپرد صعودی کال</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">خرید کال نزدیک‌تر و فروش کال دورتر در تمام ترکیب‌های همان سررسید</p>
        </div>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">آخرین معامله {normalizePersian(selectedUnderlying)}</p>
          <p className="mt-1 text-2xl font-black">{formatNumber(activeBook?.last)}</p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">زمان بازار {formatMarketTime(activeBook?.marketTime)}</p>
        </div>
      </div>

      <div className="mt-4 grid gap-3 xl:grid-cols-[220px_1fr_140px_140px_auto] xl:items-end">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted-foreground">۱. انتخاب نماد</p>
            <button
              type="button"
              className={`black-scholes-trigger ${showBlackScholes ? 'black-scholes-trigger-active' : ''}`}
              onClick={() => setShowBlackScholes((current) => !current)}
              aria-expanded={showBlackScholes}
            >
              <Calculator className="size-3.5" /> بلک–شولز
            </button>
          </div>
          <NativeSelect value={selectedUnderlying} onChange={(event) => onUnderlyingChange(event.target.value)} className="w-full">
            {underlyings.map(([symbol, info]) => (
              <NativeSelectOption key={symbol} value={symbol}>{normalizePersian(symbol)} — {info.market}</NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">۲. انتخاب سررسید</p>
          <div className="maturity-tabs compact-maturity-tabs !p-0" role="tablist" aria-label="سررسید Bull Call Spread">
            {maturities.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selectedMaturity === item.key}
                className={`maturity-tab ${selectedMaturity === item.key ? 'maturity-tab-active' : ''}`}
                onClick={() => onMaturityChange(item.key)}
              >
                <CalendarDays className="size-4" />
                <span className="font-bold">{item.jalali || item.gregorian}</span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <StrategyFilterInput label="حداقل YTM مؤثر" value={minimumYtm} onChange={setMinimumYtm} suffix="٪" />
        <StrategyFilterInput label="حداقل R/R" value={minimumRiskReward} onChange={setMinimumRiskReward} suffix="×" />
        <div className="flex gap-2">
          <MiniStatCard label="اسپرد فعال" value={activeCount} tone="green" />
          <MiniStatCard label="منتخب" value={markedStrategyData.length} tone="slate" />
          <MiniStatCard label="نتیجه فیلتر" value={filteredStrategyData.length} tone="slate" />
        </div>
      </div>

      {showBlackScholes && (
        <div className="black-scholes-panel mt-3">
          <div className="flex min-w-52 items-center gap-2">
            <div className="strategy-icon !h-9 !w-9 !rounded-lg"><Calculator className="size-4" /></div>
            <div>
              <p className="text-xs font-black">ورودی‌های بلک–شولز اسپرد</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">ارزش کال خرید منهای ارزش کال فروش محاسبه می‌شود.</p>
            </div>
          </div>
          <BlackScholesInput label="نوسان سالانه" value={volatility} onChange={setVolatility} placeholder="مثلاً ۴۵" />
          <HistoricalVolatilityButton
            insCode={selectedRows[0]?.underlyingInsCode ?? ''}
            onCalculated={setVolatility}
          />
          <BlackScholesInput label="نرخ بدون ریسک" value={riskFreeRate} onChange={setRiskFreeRate} placeholder="مثلاً ۳۰" />
          <BlackScholesInput label="بازده نقدی" value={dividendYield} onChange={setDividendYield} placeholder="۰" />
          <div className={`bs-status ${hasBlackScholesInputs ? 'bs-status-ready' : ''}`}>
            {hasBlackScholesInputs ? 'ارزش نظری اسپرد محاسبه شد' : 'نوسان و نرخ بدون ریسک را وارد کنید'}
          </div>
        </div>
      )}

      {bookError && <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">{bookError} محاسبات فاصله قیمتی تا دریافت قیمت معتبر انجام نمی‌شود.</div>}

      {markedStrategyData.length > 0 && (
        <section className="marked-opportunities mt-4" aria-label="فرصت‌های منتخب Bull Call Spread">
          <div className="marked-opportunities-head">
            <div>
              <div className="flex items-center gap-2 text-xs font-black text-amber-800"><Star className="size-4" fill="currentColor" /> فرصت‌های منتخب</div>
              <p className="mt-1 text-[10px] text-muted-foreground">اسپردهای نشان‌شده جدا می‌مانند و با هر دریافت داده بازار دوباره محاسبه می‌شوند.</p>
            </div>
            <Badge className="bg-amber-100 text-amber-900">{number.format(markedStrategyData.length)} مورد</Badge>
          </div>
          <TableHorizontalControls targetId="bull-call-marked-table-scroll" />
          <div id="bull-call-marked-table-scroll" className="table-scroll max-h-[42vh]">
            <Table className="min-w-[2600px] text-xs">
              <TableHeader className="strategy-table-head marked-table-head">
                {markedTable.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-transparent">
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead key={header.id} className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}>
                          {header.isPlaceholder ? null : (
                            <button type="button" className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-amber-700" onClick={header.column.getToggleSortingHandler()}>
                              <markedTable.FlexRender header={header} />
                              <ArrowUpDown className={`size-3.5 ${sorted ? 'text-amber-700' : 'opacity-25'}`} />
                              {sorted && <span className="text-[9px] text-amber-700">{sorted === 'asc' ? '↑' : '↓'}</span>}
                            </button>
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {markedTable.getRowModel().rows.map((row) => (
                  <TableRow key={row.id} className={row.original.activeTrading ? 'marked-table-row' : 'inactive-strategy-row'}>
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id} className={`h-12 border-x border-amber-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}>
                        <markedTable.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <div className="strategy-table-panel mt-4">
        <TableHorizontalControls targetId="bull-call-table-scroll" />
        {error ? <ErrorState message={error} onRetry={onRetry} /> : loading ? <LoadingChain /> : (
          <div id="bull-call-table-scroll" className="table-scroll max-h-[66vh]">
            <Table className="min-w-[2600px] text-xs">
              <TableHeader className="strategy-table-head">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-transparent">
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead key={header.id} className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}>
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-blue-700"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <table.FlexRender header={header} />
                              <ArrowUpDown className={`size-3.5 ${sorted ? 'text-blue-700' : 'opacity-25'}`} />
                              {sorted && <span className="text-[9px] text-blue-700">{sorted === 'asc' ? '↑' : '↓'}</span>}
                            </button>
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id} className={row.original.activeTrading ? '' : 'inactive-strategy-row'}>
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id} className={`h-12 border-x border-slate-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}>
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {!loading && !error && (
          <div className="strategy-formula-note">
            <CircleDollarSign className="size-4 shrink-0" />
            کال پایین‌تر با Ask خرید و کال بالاتر با Bid فروخته می‌شود؛ اعتبار خالص فروش کال مستقیماً از هزینه خرید کم شده است. حداکثر ضرر برابر بدهی خالص ورود و R/R برابر حداکثر سود تقسیم بر حداکثر ضرر است. کارمزد خرید و فروش آپشن، اعمال و مالیات تسویه سهام در محاسبات لحاظ شده‌اند.
            علامت فاصله‌ها یکسان است: مثبت یعنی قیمت دارایی پایه باید رشد کند تا به نقطه برسد؛ منفی یعنی نقطه هدف پایین‌تر از قیمت فعلی است؛ صفر یعنی قیمت فعلی تقریباً روی آن نقطه قرار دارد.
            ردیف خاکستری یعنی حداقل یکی از دو کال دفتر سفارش دوطرفه فعال ندارد.
            {activeMaturity && <strong className="mr-auto whitespace-nowrap">سررسید: {activeMaturity.jalali || activeMaturity.gregorian}</strong>}
          </div>
        )}
      </div>
    </section>
  );
}

function StrategyFilterInput({
  label,
  value,
  onChange,
  suffix,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  suffix: string;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">{label}</p>
      <div className="relative">
        <Input
          type="number"
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 bg-white pl-8 text-left tabular-nums"
          dir="ltr"
          aria-label={label}
        />
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>
      </div>
    </div>
  );
}

function HistoricalVolatilityButton({
  insCode,
  onCalculated,
}: {
  insCode: string;
  onCalculated: (value: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  async function calculate() {
    if (!insCode || loading) return;
    setLoading(true);
    setMessage('');
    setFailed(false);
    try {
      const response = await fetch(`/api/historical-volatility?insCode=${insCode}`, {
        cache: 'no-store',
      });
      const payload = (await response.json()) as {
        volatilityPercent?: number;
        observations?: number;
        error?: string;
      };
      if (!response.ok || !Number.isFinite(payload.volatilityPercent)) {
        throw new Error(payload.error || 'محاسبه نوسان تاریخی ناموفق بود.');
      }
      onCalculated((payload.volatilityPercent as number).toFixed(2));
      setMessage(`${number.format(payload.observations ?? 0)} روز معاملاتی`);
    } catch (reason) {
      setFailed(true);
      setMessage(reason instanceof Error ? reason.message : 'محاسبه ناموفق بود');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="historical-volatility-action">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void calculate()}
        disabled={!insCode || loading}
      >
        <Activity className={loading ? 'animate-pulse' : ''} />
        {loading ? 'در حال محاسبه…' : 'محاسبه نوسان تاریخی'}
      </Button>
      <span className={failed ? 'text-rose-600' : 'text-emerald-700'}>
        {message || 'بر مبنای ۶۰ روز معاملاتی'}
      </span>
    </div>
  );
}

function BlackScholesInput({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="bs-input-wrap">
      <span>{label}</span>
      <div className="relative">
        <Input
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className="h-9 bg-white pl-7 text-left text-xs tabular-nums"
          dir="ltr"
        />
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">٪</span>
      </div>
    </label>
  );
}

function TableHorizontalControls({ targetId }: { targetId: string }) {
  function move(direction: 'left' | 'right') {
    const target = document.getElementById(targetId);
    if (!target) return;
    const amount = Math.max(360, target.clientWidth * 0.72);
    target.scrollBy({ left: direction === 'left' ? -amount : amount, behavior: 'smooth' });
  }

  return (
    <div className="table-pan-controls" aria-label="حرکت افقی جدول">
      <span>حرکت جدول</span>
      <button type="button" onClick={() => move('right')} aria-label="حرکت جدول به راست" title="حرکت به راست">
        <ArrowRight className="size-4" />
      </button>
      <button type="button" onClick={() => move('left')} aria-label="حرکت جدول به چپ" title="حرکت به چپ">
        <ArrowLeft className="size-4" />
      </button>
    </div>
  );
}

function MiniStatCard({ label, value, tone }: { label: string; value: number; tone: 'green' | 'slate' }) {
  return (
    <div className={`mini-stat-card ${tone === 'green' ? 'mini-stat-green' : ''}`}>
      <span>{label}</span><strong>{number.format(value)}</strong>
    </div>
  );
}

function MoneynessBadge({ value }: { value: Moneyness }) {
  return <span className={`moneyness-badge moneyness-${value.toLowerCase()}`}>{value}</span>;
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return <div><p className="text-[10px] text-muted-foreground">{label}</p><p className="mt-1 text-lg font-black">{value}</p></div>;
}

function ChainHead({ children }: { children: React.ReactNode }) {
  return <TableHead className="h-9 bg-slate-50/95 px-2 text-center text-[10px] font-bold text-slate-500">{children}</TableHead>;
}

function OptionCell({
  option,
  field,
  className = '',
}: {
  option?: OptionRow;
  field: 'ticker' | 'lastPrice' | 'volume' | 'openInterest';
  className?: string;
}) {
  const value = option?.[field];
  return (
    <TableCell className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}>
      {typeof value === 'number' ? formatNumber(value) : normalizePersian(value ?? '—')}
    </TableCell>
  );
}

function QuoteCell({
  value,
  volume,
  tone,
  className = '',
}: {
  value?: number;
  volume?: number;
  tone: 'bid' | 'ask';
  className?: string;
}) {
  return (
    <TableCell className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}>
      <span className={tone === 'bid' ? 'quote-bid' : 'quote-ask'}>{formatNumber(value)}</span>
      {volume !== undefined && (
        <span className="quote-depth-volume">حجم سرخط: {formatNumber(volume)}</span>
      )}
    </TableCell>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="empty-state">
      <div className="mb-3 rounded-full bg-rose-50 p-3 text-rose-600"><RefreshCw className="size-5" /></div>
      <h3 className="font-bold">دریافت اطلاعات ممکن نشد</h3>
      <p className="mt-1 max-w-md text-center text-sm text-muted-foreground">{message}</p>
      <Button className="mt-4" onClick={onRetry}>تلاش دوباره</Button>
    </div>
  );
}

function LoadingChain() {
  return (
    <div className="space-y-2 p-4" aria-label="در حال بارگذاری" aria-busy="true">
      {Array.from({ length: 10 }).map((_, index) => (
        <div key={index} className="h-11 animate-pulse rounded-lg bg-slate-100" style={{ opacity: 1 - index * 0.055 }} />
      ))}
    </div>
  );
}
