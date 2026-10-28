'use client';

import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AllStrategyOpportunities } from '@/components/all-strategy-opportunities';
import type { FinancialStrategy } from '@/lib/financial-api';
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
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  findDefaultUnderlying,
  firstMaturity,
  getCallMoneyness,
  getMaturityKey,
  listMaturities,
  pairOptionsByStrike,
  rowsForUnderlying,
  type Moneyness,
  type OptionRow,
  type OptionsApiResponse as ApiResponse,
  type UnderlyingOrderBook,
} from '@/domain/market';
import {
  financialNumber,
  requestFinancialAnalysis,
  type PricingAssumptions,
  type UnderlyingExecution,
} from '@/lib/financial-api';
import { useFinancialAnalysis } from '@/hooks/use-financial-analysis';
import {
  StrategyPayoffChart,
  type StrategyChartConfig,
} from '@/components/strategy-payoff-chart';

type View =
  | 'chain'
  | 'strategies'
  | 'covered-call'
  | 'bull-call-spread'
  | 'bear-call-spread'
  | 'conversion'
  | 'long-straddle'
  | 'marked';

const OnlyActiveContext = createContext(false);

function isStrategyView(view: View): view is FinancialStrategy {
  return ['covered-call', 'bull-call-spread', 'bear-call-spread', 'conversion', 'long-straddle'].includes(view);
}

const LIVE_REFRESH_INTERVAL_MS = 1_000;

type MarkedOpportunity = {
  id: string;
  strategy:
    | 'covered-call'
    | 'bull-call-spread'
    | 'bear-call-spread'
    | 'conversion'
    | 'long-straddle';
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
  executableVolume: number;
  breakEven: number;
  maxReturnPercent: number;
  ytmPercent: number;
  hedgePercent: number;
  distanceToMaxProfitPercent: number;
  maxLoss?: number;
  riskReward?: number;
  lowerBreakEven?: number;
  upperBreakEven?: number;
  totalPremium?: number;
  hasExistingUnderlying?: boolean;
  capturedAt: string;
};

type CoveredCallItem = {
  id: string;
  activeTrading: boolean;
  inactiveReasons: string[];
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
  showChart: () => void;
};

type BullCallSpreadItem = {
  id: string;
  activeTrading: boolean;
  inactiveReasons: string[];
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
  chartConfig: StrategyChartConfig;
  marked: boolean;
  toggleMarked: () => void;
  showChart: () => void;
};

type ConversionItem = {
  id: string;
  activeTrading: boolean;
  inactiveReasons: string[];
  callTicker: string;
  putTicker: string;
  strikePrice: number;
  underlyingAsk: number;
  callBid: number;
  callBidVolume: number;
  putAsk: number;
  putAskVolume: number;
  netInvestment: number;
  maturityProceeds: number;
  profit: number;
  returnPercent: number;
  ytmPercent: number;
  executableVolume: number;
  marked: boolean;
  toggleMarked: () => void;
  showChart: () => void;
};

type LongStraddleItem = {
  id: string;
  activeTrading: boolean;
  inactiveReasons: string[];
  callTicker: string;
  putTicker: string;
  strikePrice: number;
  callAsk: number;
  callAskVolume: number;
  putAsk: number;
  putAskVolume: number;
  totalPremium: number;
  lowerBreakEven: number;
  upperBreakEven: number;
  maxLoss: number;
  downsideMaxProfit: number;
  executableVolume: number;
  marked: boolean;
  toggleMarked: () => void;
  showChart: () => void;
};

const number = new Intl.NumberFormat('fa-IR');
const decimal = new Intl.NumberFormat('fa-IR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const MARKED_OPPORTUNITIES_KEY = 'option-finder:marked-opportunities';
const COVERED_CALL_MARKS_KEY = 'option-finder:covered-call-marks';
const BULL_CALL_MARKS_KEY = 'option-finder:bull-call-spread-marks';
const BEAR_CALL_MARKS_KEY = 'option-finder:bear-call-spread-marks';
const CONVERSION_MARKS_KEY = 'option-finder:conversion-marks';
const LONG_STRADDLE_MARKS_KEY = 'option-finder:long-straddle-marks';
const MARKS_CHANGED_EVENT = 'option-finder:marks-changed';

function formatNumber(value: number | undefined) {
  return value !== undefined && Number.isFinite(value)
    ? number.format(value)
    : '—';
}

function normalizePersian(value: string) {
  return value.replaceAll('ي', 'ی').replaceAll('ك', 'ک');
}

function csvCell(value: string | number | undefined) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function formatPercent(value: number) {
  return Number.isFinite(value) ? `${decimal.format(value)}٪` : '—';
}

function formatYtm(value: number) {
  if (!Number.isFinite(value)) return '—';
  return value > 1000 ? '+۱۰۰۰٪' : formatPercent(value);
}

function formatSignedPercent(value: number) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${decimal.format(value)}٪`;
}

function formatMarketTime(value: number | undefined) {
  if (!value) return '—';
  return String(value)
    .padStart(6, '0')
    .replace(/^(\d{2})(\d{2})(\d{2})$/, '$1:$2:$3');
}

function readMarkedOpportunities() {
  try {
    const saved = window.localStorage.getItem(MARKED_OPPORTUNITIES_KEY);
    const values = saved ? (JSON.parse(saved) as unknown) : [];
    return Array.isArray(values) ? (values as MarkedOpportunity[]) : [];
  } catch {
    return [];
  }
}

function writeMarkedOpportunities(values: MarkedOpportunity[]) {
  window.localStorage.setItem(MARKED_OPPORTUNITIES_KEY, JSON.stringify(values));
  window.dispatchEvent(new Event(MARKS_CHANGED_EVENT));
}

function removePersistedMark(opportunity: MarkedOpportunity) {
  const storageKey =
    opportunity.strategy === 'covered-call'
      ? COVERED_CALL_MARKS_KEY
      : opportunity.strategy === 'bull-call-spread'
        ? BULL_CALL_MARKS_KEY
        : opportunity.strategy === 'bear-call-spread'
          ? BEAR_CALL_MARKS_KEY
          : opportunity.strategy === 'conversion'
            ? CONVERSION_MARKS_KEY
            : LONG_STRADDLE_MARKS_KEY;
  try {
    const saved = window.localStorage.getItem(storageKey);
    const values = saved ? (JSON.parse(saved) as unknown) : [];
    const nextIds = Array.isArray(values)
      ? values.filter((value) => value !== opportunity.id)
      : [];
    window.localStorage.setItem(storageKey, JSON.stringify(nextIds));
    writeMarkedOpportunities(
      readMarkedOpportunities().filter(
        (item) =>
          !(
            item.id === opportunity.id && item.strategy === opportunity.strategy
          ),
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
      const values = saved ? (JSON.parse(saved) as unknown) : [];
      if (
        Array.isArray(values) &&
        values.every((value) => typeof value === 'string')
      ) {
        // oxlint-disable-next-line react/react-compiler
        setMarkedIds(new Set(values));
      }
    } catch {
      // Ignore malformed or unavailable browser storage and keep an empty selection.
    }
  }, [storageKey]);

  const toggleMarked = useCallback(
    (id: string, opportunity: MarkedOpportunity) => {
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
        writeMarkedOpportunities(
          wasMarked ? withoutCurrent : [...withoutCurrent, opportunity],
        );
        return next;
      });
    },
    [storageKey],
  );

  return { markedIds, toggleMarked };
}

const coveredCallFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

function TradingStatusBadge({
  active,
  inactiveReasons,
  activeLabel,
  inactiveLabel,
}: {
  active: boolean;
  inactiveReasons: string[];
  activeLabel: string;
  inactiveLabel: string;
}) {
  const explanation = active
    ? activeLabel
    : `علت غیرفعال بودن:\n${inactiveReasons.map((reason) => `• ${reason}`).join('\n')}`;
  return (
    <Badge
      className={
        active ? 'market-active' : 'market-inactive inactive-reason-badge'
      }
      title={explanation}
      aria-label={explanation}
    >
      {active ? <ShieldCheck /> : <ShieldX />}
      {active ? activeLabel : inactiveLabel}
    </Badge>
  );
}

const coveredCallColumn = createColumnHelper<
  typeof coveredCallFeatures,
  CoveredCallItem
>();
const coveredCallColumns = coveredCallColumn.columns([
  coveredCallColumn.accessor('marked', {
    header: 'نشان',
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-label={
          context.getValue()
            ? 'حذف از فرصت‌های منتخب'
            : 'افزودن به فرصت‌های منتخب'
        }
        title={context.getValue() ? 'حذف نشان' : 'نشان‌کردن فرصت'}
      >
        <Star
          className="size-4"
          fill={context.getValue() ? 'currentColor' : 'none'}
        />
      </button>
    ),
  }),
  coveredCallColumn.accessor('showChart', {
    header: 'چارت',
    cell: (context) => (
      <button
        type="button"
        className="chart-button"
        onClick={context.getValue()}
        aria-label={`نمایش نمودار سود و زیان ${normalizePersian(context.row.original.ticker)}`}
        title="نمودار سود و زیان"
      >
        <Activity className="size-4" />
        چارت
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
    cell: (context) => (
      <strong className="text-emerald-700">
        {formatYtm(context.getValue())}
      </strong>
    ),
  }),
  coveredCallColumn.accessor('hedgePercent', {
    header: 'فاصله تا سر به سر',
    cell: (context) => (
      <span className="risk-chip">
        {formatSignedPercent(context.getValue())}
      </span>
    ),
  }),
  coveredCallColumn.accessor('distanceToMaxProfitPercent', {
    header: 'فاصله تا سود حداکثر',
    cell: (context) => (
      <span className="target-chip">
        {formatSignedPercent(context.getValue())}
      </span>
    ),
  }),
  coveredCallColumn.accessor('maxReturnPercent', {
    header: 'حداکثر بازده',
    cell: (context) => (
      <strong
        className={
          context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'
        }
      >
        {formatPercent(context.getValue())}
      </strong>
    ),
  }),
  coveredCallColumn.accessor('blackScholesPrice', {
    header: 'ارزش بلک–شولز',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  coveredCallColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => (
      <TradingStatusBadge
        active={context.getValue()}
        inactiveReasons={context.row.original.inactiveReasons}
        activeLabel="بازار فعال"
        inactiveLabel="خرید و فروش غیرفعال"
      />
    ),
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
    cell: (context) => (
      <span className="quote-bid">{formatNumber(context.getValue())}</span>
    ),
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

const bullCallColumn = createColumnHelper<
  typeof coveredCallFeatures,
  BullCallSpreadItem
>();
const bullCallColumns = bullCallColumn.columns([
  bullCallColumn.accessor('marked', {
    header: 'نشان',
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-label={
          context.getValue()
            ? 'حذف از فرصت‌های منتخب'
            : 'افزودن به فرصت‌های منتخب'
        }
        title={context.getValue() ? 'حذف نشان' : 'نشان‌کردن فرصت'}
      >
        <Star
          className="size-4"
          fill={context.getValue() ? 'currentColor' : 'none'}
        />
      </button>
    ),
  }),
  bullCallColumn.accessor('showChart', {
    header: 'چارت',
    cell: (context) => (
      <button
        type="button"
        className="chart-button chart-button-blue"
        onClick={context.getValue()}
        aria-label={`نمایش نمودار سود و زیان ${normalizePersian(context.row.original.longTicker)} و ${normalizePersian(context.row.original.shortTicker)}`}
        title="نمودار سود و زیان"
      >
        <Activity className="size-4" />
        چارت
      </button>
    ),
  }),
  bullCallColumn.accessor('longTicker', {
    header: 'کال خریداری‌شده',
    cell: (context) => (
      <strong className="text-blue-800">
        {normalizePersian(context.getValue())}
      </strong>
    ),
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
    cell: (context) => (
      <strong className="text-amber-800">
        {normalizePersian(context.getValue())}
      </strong>
    ),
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
    cell: (context) => (
      <strong className="text-emerald-700">
        {formatYtm(context.getValue())}
      </strong>
    ),
  }),
  bullCallColumn.accessor('riskReward', {
    header: 'R/R',
    cell: (context) => (
      <strong>
        {Number.isFinite(context.getValue())
          ? decimal.format(context.getValue())
          : '—'}
      </strong>
    ),
  }),
  bullCallColumn.accessor('hedgePercent', {
    header: 'فاصله تا سر به سر',
    cell: (context) => (
      <span className="risk-chip">
        {formatSignedPercent(context.getValue())}
      </span>
    ),
  }),
  bullCallColumn.accessor('distanceToMaxProfitPercent', {
    header: 'فاصله تا حداکثر بازده',
    cell: (context) => (
      <span className="target-chip">
        {formatSignedPercent(context.getValue())}
      </span>
    ),
  }),
  bullCallColumn.accessor('maxLoss', {
    header: 'حداکثر ضرر',
    cell: (context) => (
      <strong className="text-rose-700">
        {formatNumber(Math.round(context.getValue()))}
      </strong>
    ),
  }),
  bullCallColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => (
      <TradingStatusBadge
        active={context.getValue()}
        inactiveReasons={context.row.original.inactiveReasons}
        activeLabel="هر دو پایه فعال"
        inactiveLabel="خرید و فروش غیرفعال"
      />
    ),
  }),
  bullCallColumn.accessor('blackScholesPrice', {
    header: 'ارزش بلک–شولز اسپرد',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  bullCallColumn.accessor('longAsk', {
    header: 'Ask کال خرید',
    cell: (context) => (
      <span className="quote-ask">{formatNumber(context.getValue())}</span>
    ),
  }),
  bullCallColumn.accessor('shortBid', {
    header: 'Bid کال فروش',
    cell: (context) => (
      <span className="quote-bid">{formatNumber(context.getValue())}</span>
    ),
  }),
  bullCallColumn.accessor('breakEven', {
    header: 'قیمت سر به سر',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  bullCallColumn.accessor('maxReturnPercent', {
    header: 'حداکثر بازده',
    cell: (context) => (
      <strong
        className={
          context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'
        }
      >
        {formatPercent(context.getValue())}
      </strong>
    ),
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

const conversionColumn = createColumnHelper<
  typeof coveredCallFeatures,
  ConversionItem
>();
const conversionColumns = conversionColumn.columns([
  conversionColumn.accessor('marked', {
    header: 'نشان',
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-label={
          context.getValue()
            ? 'حذف از فرصت‌های منتخب'
            : 'افزودن به فرصت‌های منتخب'
        }
        title={context.getValue() ? 'حذف نشان' : 'نشان‌کردن فرصت'}
      >
        <Star
          className="size-4"
          fill={context.getValue() ? 'currentColor' : 'none'}
        />
      </button>
    ),
  }),
  conversionColumn.accessor('showChart', {
    header: 'چارت',
    cell: (context) => (
      <button
        type="button"
        className="chart-button chart-button-violet"
        onClick={context.getValue()}
        aria-label={`نمایش نمودار سود و زیان ${normalizePersian(context.row.original.callTicker)} و ${normalizePersian(context.row.original.putTicker)}`}
        title="نمودار سود و زیان"
      >
        <Activity className="size-4" />
        چارت
      </button>
    ),
  }),
  conversionColumn.accessor('callTicker', {
    header: 'کال فروخته‌شده',
    cell: (context) => (
      <strong className="text-amber-800">
        {normalizePersian(context.getValue())}
      </strong>
    ),
  }),
  conversionColumn.accessor('putTicker', {
    header: 'پوت خریداری‌شده',
    cell: (context) => (
      <strong className="text-violet-800">
        {normalizePersian(context.getValue())}
      </strong>
    ),
  }),
  conversionColumn.accessor('strikePrice', {
    header: 'قیمت اعمال مشترک',
    cell: (context) => <strong>{formatNumber(context.getValue())}</strong>,
  }),
  conversionColumn.accessor('ytmPercent', {
    header: 'YTM مؤثر سالانه',
    cell: (context) => (
      <strong
        className={
          context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'
        }
      >
        {formatYtm(context.getValue())}
      </strong>
    ),
  }),
  conversionColumn.accessor('returnPercent', {
    header: 'بازده تا سررسید',
    cell: (context) => (
      <strong
        className={
          context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'
        }
      >
        {formatPercent(context.getValue())}
      </strong>
    ),
  }),
  conversionColumn.accessor('profit', {
    header: 'سود خالص هر سهم',
    cell: (context) => (
      <strong
        className={
          context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'
        }
      >
        {formatNumber(Math.round(context.getValue()))}
      </strong>
    ),
  }),
  conversionColumn.accessor('executableVolume', {
    header: 'حجم قابل اجرا',
    cell: (context) => formatNumber(context.getValue()),
  }),
  conversionColumn.accessor('netInvestment', {
    header: 'سرمایه‌گذاری خالص',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  conversionColumn.accessor('maturityProceeds', {
    header: 'دریافتی خالص سررسید',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  conversionColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => (
      <TradingStatusBadge
        active={context.getValue()}
        inactiveReasons={context.row.original.inactiveReasons}
        activeLabel="هر سه پایه فعال"
        inactiveLabel="سفارش کامل نیست"
      />
    ),
  }),
  conversionColumn.accessor('underlyingAsk', {
    header: 'قیمت مبنای دارایی',
    cell: (context) => (
      <span className="quote-ask">{formatNumber(context.getValue())}</span>
    ),
  }),
  conversionColumn.accessor('putAsk', {
    header: 'Ask پوت',
    cell: (context) => (
      <span className="quote-ask">{formatNumber(context.getValue())}</span>
    ),
  }),
  conversionColumn.accessor('callBid', {
    header: 'Bid کال',
    cell: (context) => (
      <span className="quote-bid">{formatNumber(context.getValue())}</span>
    ),
  }),
  conversionColumn.accessor('putAskVolume', {
    header: 'حجم Ask پوت',
    cell: (context) => formatNumber(context.getValue()),
  }),
  conversionColumn.accessor('callBidVolume', {
    header: 'حجم Bid کال',
    cell: (context) => formatNumber(context.getValue()),
  }),
]);

const longStraddleColumn = createColumnHelper<
  typeof coveredCallFeatures,
  LongStraddleItem
>();
const longStraddleColumns = longStraddleColumn.columns([
  longStraddleColumn.accessor('marked', {
    header: 'نشان',
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-label={
          context.getValue()
            ? 'حذف از فرصت‌های منتخب'
            : 'افزودن به فرصت‌های منتخب'
        }
        title={context.getValue() ? 'حذف نشان' : 'نشان‌کردن فرصت'}
      >
        <Star
          className="size-4"
          fill={context.getValue() ? 'currentColor' : 'none'}
        />
      </button>
    ),
  }),
  longStraddleColumn.accessor('showChart', {
    header: 'چارت',
    cell: (context) => (
      <button
        type="button"
        className="chart-button"
        onClick={context.getValue()}
        aria-label="نمایش نمودار سود و زیان لانگ استرادل"
        title="نمودار سود و زیان"
      >
        <Activity className="size-4" /> چارت
      </button>
    ),
  }),
  longStraddleColumn.accessor('callTicker', {
    header: 'کال خریداری‌شده',
    cell: (context) => <strong>{normalizePersian(context.getValue())}</strong>,
  }),
  longStraddleColumn.accessor('putTicker', {
    header: 'پوت خریداری‌شده',
    cell: (context) => <strong>{normalizePersian(context.getValue())}</strong>,
  }),
  longStraddleColumn.accessor('strikePrice', {
    header: 'قیمت اعمال مشترک',
    cell: (context) => <strong>{formatNumber(context.getValue())}</strong>,
  }),
  longStraddleColumn.accessor('lowerBreakEven', {
    header: 'سر‌به‌سر پایین',
    cell: (context) => (
      <span className="risk-chip">
        {formatNumber(Math.round(context.getValue()))}
      </span>
    ),
  }),
  longStraddleColumn.accessor('upperBreakEven', {
    header: 'سر‌به‌سر بالا',
    cell: (context) => (
      <span className="target-chip">
        {formatNumber(Math.round(context.getValue()))}
      </span>
    ),
  }),
  longStraddleColumn.accessor('totalPremium', {
    header: 'هزینه ورود',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  longStraddleColumn.accessor('maxLoss', {
    header: 'حداکثر زیان',
    cell: (context) => (
      <strong className="text-rose-700">
        {formatNumber(Math.round(context.getValue()))}
      </strong>
    ),
  }),
  longStraddleColumn.accessor('downsideMaxProfit', {
    header: 'حداکثر سود نزولی',
    cell: (context) => (
      <strong className="text-emerald-700">
        {formatNumber(Math.round(context.getValue()))}
      </strong>
    ),
  }),
  longStraddleColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => (
      <TradingStatusBadge
        active={context.getValue()}
        inactiveReasons={context.row.original.inactiveReasons}
        activeLabel="هر دو پایه فعال"
        inactiveLabel="سفارش کامل نیست"
      />
    ),
  }),
  longStraddleColumn.accessor('executableVolume', {
    header: 'حجم قابل اجرا',
    cell: (context) => formatNumber(context.getValue()),
  }),
  longStraddleColumn.accessor('callAsk', {
    header: 'Ask کال',
    cell: (context) => (
      <span className="quote-ask">{formatNumber(context.getValue())}</span>
    ),
  }),
  longStraddleColumn.accessor('callAskVolume', {
    header: 'حجم Ask کال',
    cell: (context) => formatNumber(context.getValue()),
  }),
  longStraddleColumn.accessor('putAsk', {
    header: 'Ask پوت',
    cell: (context) => (
      <span className="quote-ask">{formatNumber(context.getValue())}</span>
    ),
  }),
  longStraddleColumn.accessor('putAskVolume', {
    header: 'حجم Ask پوت',
    cell: (context) => formatNumber(context.getValue()),
  }),
]);

export default function Home() {
  const [onlyActive, setOnlyActive] = useState(false);
  const [allSymbols, setAllSymbols] = useState(false);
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
  const [underlyingBook, setUnderlyingBook] =
    useState<UnderlyingOrderBook | null>(null);
  const [bookError, setBookError] = useState('');
  const optionsRequestInFlight = useRef(false);
  const quoteRequestInFlight = useRef(false);
  const hasOptionsData = useRef(false);
  const selectedUnderlyingRef = useRef('');

  useEffect(() => {
    selectedUnderlyingRef.current = selectedUnderlying;
  }, [selectedUnderlying]);

  useEffect(() => {
    const refreshMarkedCount = () => {
      const keys = new Set(
        readMarkedOpportunities().map((item) => `${item.strategy}:${item.id}`),
      );
      for (const id of readStringArray(COVERED_CALL_MARKS_KEY))
        keys.add(`covered-call:${id}`);
      for (const id of readStringArray(BULL_CALL_MARKS_KEY))
        keys.add(`bull-call-spread:${id}`);
      for (const id of readStringArray(CONVERSION_MARKS_KEY))
        keys.add(`conversion:${id}`);
      for (const id of readStringArray(LONG_STRADDLE_MARKS_KEY))
        keys.add(`long-straddle:${id}`);
      setMarkedCount(keys.size);
    };
    refreshMarkedCount();
    window.addEventListener(MARKS_CHANGED_EVENT, refreshMarkedCount);
    return () =>
      window.removeEventListener(MARKS_CHANGED_EVENT, refreshMarkedCount);
  }, []);

  const loadData = useCallback(async (manual = false, background = false) => {
    if (optionsRequestInFlight.current) return;
    optionsRequestInFlight.current = true;
    if (manual) setRefreshing(true);
    else if (!background) setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/options', { cache: 'no-store' });
      const payload = (await response.json()) as ApiResponse & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(payload.error || 'دریافت داده ناموفق بود');

      const selectedSymbol = selectedUnderlyingRef.current;
      const selectedSymbolIsMissing =
        selectedSymbol !== '' &&
        !payload.data.some((row) => row.underlying === selectedSymbol);
      if (background && selectedSymbolIsMissing) {
        setWarnings([
          ...(payload.meta.warnings ?? []),
          `داده ${selectedSymbol} در این نوبت ناقص بود؛ آخرین داده سالم حفظ شد.`,
        ]);
        return;
      }

      hasOptionsData.current = true;
      setRows(payload.data);
      setUpdatedAt(payload.meta.fetchedAt);
      setWarnings(payload.meta.warnings ?? []);
      setSelectedUnderlying((currentUnderlying) => {
        const nextUnderlying = payload.data.some(
          (row) => row.underlying === currentUnderlying,
        )
          ? currentUnderlying
          : findDefaultUnderlying(payload.data);
        selectedUnderlyingRef.current = nextUnderlying;
        setSelectedMaturity((currentMaturity) => {
          const valid = payload.data.some(
            (row) =>
              row.underlying === nextUnderlying &&
              getMaturityKey(row) === currentMaturity,
          );
          return valid
            ? currentMaturity
            : firstMaturity(payload.data, nextUnderlying);
        });
        return nextUnderlying;
      });
    } catch (reason) {
      if (!background || !hasOptionsData.current) {
        setError(
          reason instanceof Error
            ? reason.message
            : 'ارتباط با منبع داده برقرار نشد',
        );
      }
    } finally {
      optionsRequestInFlight.current = false;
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
    }, LIVE_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [loadData]);

  const underlyings = useMemo(() => {
    const aggregate = new Map<
      string,
      { market: string; openInterest: number }
    >();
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
    if (!underlyingInsCode || quoteRequestInFlight.current) return;
    quoteRequestInFlight.current = true;
    try {
      const response = await fetch(
        `/api/underlying-quote?insCode=${underlyingInsCode}`,
        {
          cache: 'no-store',
        },
      );
      const payload = (await response.json()) as UnderlyingOrderBook & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(payload.error || 'قیمت دارایی پایه در دسترس نیست.');
      setBookError('');
      setUnderlyingBook({ ...payload, insCode: underlyingInsCode });
    } catch (reason) {
      setBookError(
        reason instanceof Error
          ? reason.message
          : 'قیمت دارایی پایه در دسترس نیست.',
      );
    } finally {
      quoteRequestInFlight.current = false;
    }
  }, [underlyingInsCode]);

  // Keep the underlying's trade price and order book fresh independently from the option list.
  // oxlint-disable-next-line react/react-compiler
  useEffect(() => {
    if (!underlyingInsCode || view === 'strategies' || view === 'marked')
      return;
    // oxlint-disable-next-line react/react-compiler
    void loadUnderlyingQuote();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadUnderlyingQuote();
    }, LIVE_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [loadUnderlyingQuote, underlyingInsCode, view]);

  const maturities = useMemo(() => {
    return listMaturities(selectedRows);
  }, [selectedRows]);

  const activeRows = useMemo(
    () =>
      selectedRows.filter((row) => getMaturityKey(row) === selectedMaturity),
    [selectedMaturity, selectedRows],
  );

  const pairs = useMemo(() => {
    return pairOptionsByStrike(activeRows);
  }, [activeRows]);

  const optionUnderlyingQuote = selectedRows[0];
  const activeBook =
    underlyingBook?.insCode === underlyingInsCode ? underlyingBook : null;
  const latestFetchedAt = activeBook?.fetchedAt ?? updatedAt;
  const liveUnderlyingPrice =
    activeBook?.last ?? optionUnderlyingQuote?.underlyingLast ?? 0;
  const underlyingYesterday =
    activeBook?.yesterday ?? optionUnderlyingQuote?.underlyingYesterday ?? 0;
  const underlyingChange =
    underlyingYesterday > 0
      ? ((liveUnderlyingPrice - underlyingYesterday) / underlyingYesterday) *
        100
      : null;
  const closestStrike = pairs.reduce<number | null>((closest, pair) => {
    if (!liveUnderlyingPrice) return null;
    if (closest === null) return pair.strikePrice;
    return Math.abs(pair.strikePrice - liveUnderlyingPrice) <
      Math.abs(closest - liveUnderlyingPrice)
      ? pair.strikePrice
      : closest;
  }, null);
  const activeMaturity = maturities.find(
    (item) => item.key === selectedMaturity,
  );

  function chooseUnderlying(symbol: string) {
    selectedUnderlyingRef.current = symbol;
    setSelectedUnderlying(symbol);
    setSelectedMaturity(firstMaturity(rows, symbol));
  }

  function exportChain() {
    const headers = [
      'نماد خرید',
      'آخرین خرید',
      'تقاضای خرید',
      'عرضه خرید',
      'حجم خرید',
      'موقعیت باز خرید',
      'قیمت اعمال',
      'موقعیت باز فروش',
      'حجم فروش',
      'تقاضای فروش',
      'عرضه فروش',
      'آخرین فروش',
      'نماد فروش',
    ];
    const body = pairs.map((pair) =>
      [
        pair.call?.ticker,
        pair.call?.lastPrice,
        pair.call?.bid,
        pair.call?.ask,
        pair.call?.volume,
        pair.call?.openInterest,
        pair.strikePrice,
        pair.put?.openInterest,
        pair.put?.volume,
        pair.put?.bid,
        pair.put?.ask,
        pair.put?.lastPrice,
        pair.put?.ticker,
      ]
        .map(csvCell)
        .join(','),
    );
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
    <OnlyActiveContext.Provider value={onlyActive}>
    <main className="min-h-screen bg-background text-foreground" dir="rtl">
      <header className="app-header">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="brand-mark" aria-hidden="true">
              <TrendingUp className="size-5" />
            </div>
            <div>
              <h1 className="text-base font-black tracking-tight sm:text-lg">
                آپشن‌فایندر
              </h1>
              <p className="text-[11px] text-muted-foreground">
                دیده‌بان اختیار معامله ایران
              </p>
            </div>
          </div>

          <nav
            className="order-3 flex w-full items-center rounded-xl bg-slate-100 p-1 sm:order-none sm:w-auto"
            aria-label="بخش‌های برنامه"
          >
            <button
              type="button"
              className={`nav-item ${view === 'chain' ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('chain')}
            >
              <Layers3 className="size-4" /> زنجیره آپشن
            </button>
            <button
              type="button"
              className={`nav-item ${['strategies', 'covered-call', 'bull-call-spread', 'bear-call-spread', 'conversion', 'long-straddle'].includes(view) ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('strategies')}
            >
              <Puzzle className="size-4" /> استراتژی
            </button>
            <button
              type="button"
              className={`nav-item ${view === 'marked' ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('marked')}
            >
              <Star
                className="size-4"
                fill={view === 'marked' ? 'currentColor' : 'none'}
              />{' '}
              نشان‌شده‌ها
              {markedCount > 0 && (
                <span className="nav-count">{number.format(markedCount)}</span>
              )}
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
                if (view !== 'strategies' && view !== 'marked')
                  void loadUnderlyingQuote();
              }}
              disabled={refreshing}
            >
              <RefreshCw className={refreshing ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">به‌روزرسانی</span>
            </Button>
          </div>
        </div>
      </header>

      {isStrategyView(view) && (
        <div className="mx-auto flex max-w-[1680px] flex-wrap gap-6 px-6 pt-5 text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={onlyActive} onChange={(event) => setOnlyActive(event.target.checked)} />
            نمایش فقط فعال‌ها
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={allSymbols} onChange={(event) => setAllSymbols(event.target.checked)} />
            همه نمادها در یک لیست
          </label>
        </div>
      )}
      {view === 'chain' ? (
        <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
          <div className="chain-toolbar">
            <div className="min-w-[220px]">
              <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
                دارایی پایه
              </p>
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
                  <h2 className="text-xl font-black">
                    {normalizePersian(selectedUnderlying) || '—'}
                  </h2>
                  {optionUnderlyingQuote && (
                    <Badge variant="outline">
                      {optionUnderlyingQuote.market}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  آخرین معامله دارایی پایه
                </p>
              </div>
              <div className="text-left tabular-nums" dir="ltr">
                <p className="text-2xl font-black tracking-tight">
                  {formatNumber(liveUnderlyingPrice)}
                </p>
                {underlyingChange !== null && (
                  <p
                    className={`mt-0.5 flex items-center justify-end gap-1 text-xs font-bold ${underlyingChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}
                  >
                    {underlyingChange >= 0 ? (
                      <TrendingUp className="size-3.5" />
                    ) : (
                      <TrendingDown className="size-3.5" />
                    )}
                    {decimal.format(underlyingChange)}%
                  </p>
                )}
                {activeBook && (
                  <p className="mt-0.5 text-[9px] text-muted-foreground">
                    زمان بازار {formatMarketTime(activeBook.marketTime)}
                  </p>
                )}
              </div>
            </div>

            <div className="hidden min-w-56 grid-cols-2 gap-5 border-r border-slate-200 pr-5 xl:grid">
              <MiniStat
                label="قراردادهای این نماد"
                value={formatNumber(selectedRows.length)}
              />
              <MiniStat
                label="تعداد سررسید"
                value={formatNumber(maturities.length)}
              />
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
              بخشی از منابع پاسخ‌گو نبود؛ اطلاعات موجود از بازار فعال نمایش داده
              می‌شود.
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
              <p className="mt-1 text-xs text-muted-foreground">
                یک سررسید را برای مقایسه‌ی اختیار خرید و فروش انتخاب کنید.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={exportChain}
              disabled={!pairs.length}
            >
              <Download /> خروجی زنجیره
            </Button>
          </div>

          <div
            className="maturity-tabs"
            role="tablist"
            aria-label="سررسیدهای قرارداد"
          >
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
                <span className="font-bold">
                  {item.jalali || item.gregorian}
                </span>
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
                <h3 className="font-bold">
                  قراردادی برای این سررسید وجود ندارد
                </h3>
              </div>
            ) : (
              <div
                id="chain-table-scroll"
                className="table-scroll max-h-[67vh]"
              >
                <Table className="min-w-[1180px] text-xs" dir="ltr">
                  <TableHeader className="chain-table-head">
                    <TableRow className="chain-group-head hover:bg-transparent">
                      <TableHead
                        colSpan={6}
                        className="h-11 border-b border-amber-200 bg-amber-50/95 text-center text-amber-800"
                      >
                        اختیار فروش{' '}
                        <span className="font-normal opacity-60">PUT</span>
                      </TableHead>
                      <TableHead
                        rowSpan={2}
                        className="strike-head w-28 min-w-28 text-center"
                      >
                        قیمت اعمال
                      </TableHead>
                      <TableHead
                        colSpan={6}
                        className="h-11 border-b border-blue-200 bg-blue-50/95 text-center text-blue-800"
                      >
                        اختیار خرید{' '}
                        <span className="font-normal opacity-60">CALL</span>
                      </TableHead>
                    </TableRow>
                    <TableRow className="chain-columns hover:bg-transparent">
                      <ChainHead>نماد</ChainHead>
                      <ChainHead>آخرین</ChainHead>
                      <ChainHead>قیمت تقاضا</ChainHead>
                      <ChainHead>قیمت عرضه</ChainHead>
                      <ChainHead>حجم معاملات</ChainHead>
                      <ChainHead>موقعیت باز</ChainHead>
                      <ChainHead>موقعیت باز</ChainHead>
                      <ChainHead>حجم معاملات</ChainHead>
                      <ChainHead>قیمت تقاضا</ChainHead>
                      <ChainHead>قیمت عرضه</ChainHead>
                      <ChainHead>آخرین</ChainHead>
                      <ChainHead>نماد</ChainHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pairs.map((pair) => {
                      const isAtm = pair.strikePrice === closestStrike;
                      const callItm = liveUnderlyingPrice > pair.strikePrice;
                      const putItm = liveUnderlyingPrice < pair.strikePrice;
                      return (
                        <TableRow
                          key={pair.strikePrice}
                          className={`chain-row ${isAtm ? 'atm-row' : ''}`}
                        >
                          <OptionCell
                            option={pair.put}
                            field="ticker"
                            className={`symbol-cell ${putItm ? 'put-itm' : ''}`}
                          />
                          <OptionCell
                            option={pair.put}
                            field="lastPrice"
                            className={putItm ? 'put-itm' : ''}
                          />
                          <QuoteCell
                            value={pair.put?.bid}
                            volume={pair.put?.bidVolume}
                            tone="bid"
                            className={putItm ? 'put-itm' : ''}
                          />
                          <QuoteCell
                            value={pair.put?.ask}
                            volume={pair.put?.askVolume}
                            tone="ask"
                            className={putItm ? 'put-itm' : ''}
                          />
                          <OptionCell
                            option={pair.put}
                            field="volume"
                            className={putItm ? 'put-itm' : ''}
                          />
                          <OptionCell
                            option={pair.put}
                            field="openInterest"
                            className={putItm ? 'put-itm' : ''}
                          />

                          <TableCell className="strike-cell">
                            {isAtm && <span className="atm-badge">ATM</span>}
                            <span>{formatNumber(pair.strikePrice)}</span>
                          </TableCell>

                          <OptionCell
                            option={pair.call}
                            field="openInterest"
                            className={callItm ? 'call-itm' : ''}
                          />
                          <OptionCell
                            option={pair.call}
                            field="volume"
                            className={callItm ? 'call-itm' : ''}
                          />
                          <QuoteCell
                            value={pair.call?.bid}
                            volume={pair.call?.bidVolume}
                            tone="bid"
                            className={callItm ? 'call-itm' : ''}
                          />
                          <QuoteCell
                            value={pair.call?.ask}
                            volume={pair.call?.askVolume}
                            tone="ask"
                            className={callItm ? 'call-itm' : ''}
                          />
                          <OptionCell
                            option={pair.call}
                            field="lastPrice"
                            className={callItm ? 'call-itm' : ''}
                          />
                          <OptionCell
                            option={pair.call}
                            field="ticker"
                            className={`symbol-cell ${callItm ? 'call-itm' : ''}`}
                          />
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
                  <span>
                    <strong>{number.format(pairs.length)}</strong> قیمت اعمال
                  </span>
                  <span>
                    <strong>{number.format(activeRows.length)}</strong> قرارداد
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock3 className="size-3.5" />{' '}
                    {number.format(activeMaturity?.days ?? 0)} روز تا سررسید
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="font-bold text-slate-600">
                    عدد زیر قیمت عرضه/تقاضا = حجم سفارش در سرخط
                  </span>
                  <span className="legend-item">
                    <i className="bg-blue-50" /> خرید ITM
                  </span>
                  <span className="legend-item">
                    <i className="bg-amber-50" /> فروش ITM
                  </span>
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
          onOpenBearCallSpread={() => setView('bear-call-spread')}
          onOpenConversion={() => setView('conversion')}
          onOpenLongStraddle={() => setView('long-straddle')}
        />
      ) : isStrategyView(view) && allSymbols ? (
        <AllStrategyOpportunities
          key={view}
          rows={rows}
          strategy={view}
          onlyActive={onlyActive}
          onBack={() => setView('strategies')}
          onOpen={(symbol, maturity) => {
            chooseUnderlying(symbol);
            setSelectedMaturity(maturity);
            setAllSymbols(false);
          }}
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
      ) : view === 'bear-call-spread' ? (
        <BullCallSpreadView
          direction="bear"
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
      ) : view === 'conversion' ? (
        <ConversionView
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
      ) : view === 'long-straddle' ? (
        <LongStraddleView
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
        />
      ) : (
        <AllMarkedOpportunitiesView rows={rows} loading={loading} />
      )}
    </main>
    </OnlyActiveContext.Provider>
  );
}

function readStringArray(storageKey: string): string[] {
  try {
    const saved = window.localStorage.getItem(storageKey);
    const values = saved ? (JSON.parse(saved) as unknown) : [];
    return Array.isArray(values) &&
      values.every((value) => typeof value === 'string')
      ? (values as string[])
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
      activeTrading:
        option.bid > 0 &&
        option.bidVolume > 0 &&
        option.ask > 0 &&
        option.askVolume > 0,
      executableVolume: option.bidVolume,
      breakEven: Number.NaN,
      maxReturnPercent: Number.NaN,
      ytmPercent: Number.NaN,
      hedgePercent: Number.NaN,
      distanceToMaxProfitPercent:
        option.underlyingLast > 0
          ? ((option.strikePrice - option.underlyingLast) /
              option.underlyingLast) *
            100
          : Number.NaN,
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
      if (
        possibleShort?.type === 'call' &&
        possibleShort.underlying === candidate.underlying &&
        getMaturityKey(possibleShort) === getMaturityKey(candidate)
      ) {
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
      activeTrading:
        longCall.ask > 0 &&
        longCall.askVolume > 0 &&
        shortCall.bid > 0 &&
        shortCall.bidVolume > 0,
      executableVolume: Math.min(longCall.askVolume, shortCall.bidVolume),
      breakEven: Number.NaN,
      maxReturnPercent: Number.NaN,
      ytmPercent: Number.NaN,
      hedgePercent: Number.NaN,
      distanceToMaxProfitPercent:
        longCall.underlyingLast > 0
          ? ((shortCall.strikePrice - longCall.underlyingLast) /
              longCall.underlyingLast) *
            100
          : Number.NaN,
      maxLoss: Number.NaN,
      riskReward: Number.NaN,
      capturedAt: '',
    });
  }

  for (const id of readStringArray(CONVERSION_MARKS_KEY)) {
    if (known.has(`conversion:${id}`)) continue;
    let call: OptionRow | undefined;
    let put: OptionRow | undefined;
    for (const candidate of calls) {
      if (!id.startsWith(`${candidate.id}-`)) continue;
      const possiblePut = rowsById.get(id.slice(candidate.id.length + 1));
      if (
        possiblePut?.type === 'put' &&
        possiblePut.underlying === candidate.underlying &&
        possiblePut.strikePrice === candidate.strikePrice &&
        getMaturityKey(possiblePut) === getMaturityKey(candidate)
      ) {
        call = candidate;
        put = possiblePut;
        break;
      }
    }
    if (!call || !put) continue;
    recovered.push({
      id,
      strategy: 'conversion',
      strategyLabel: 'Conversion',
      underlying: call.underlying,
      maturity: call.maturityJalali || call.maturity,
      maturityGregorian: call.maturity,
      daysToMaturity: call.daysToMaturity,
      primaryTicker: call.ticker,
      secondaryTicker: put.ticker,
      primaryStrike: call.strikePrice,
      secondaryStrike: put.strikePrice,
      activeTrading:
        call.bid > 0 && call.bidVolume > 0 && put.ask > 0 && put.askVolume > 0,
      executableVolume: Math.min(call.bidVolume, put.askVolume),
      breakEven: Number.NaN,
      maxReturnPercent: Number.NaN,
      ytmPercent: Number.NaN,
      hedgePercent: Number.NaN,
      distanceToMaxProfitPercent: Number.NaN,
      capturedAt: '',
    });
  }

  return recovered;
}

async function recalculateMarkedOpportunity(
  item: MarkedOpportunity,
  rows: OptionRow[],
  underlyingBooks: Record<string, UnderlyingOrderBook>,
) {
  const primary =
    rows.find((row) => row.id === item.id) ??
    rows.find(
      (row) =>
        row.ticker === item.primaryTicker &&
        row.underlying === item.underlying &&
        row.maturity === item.maturityGregorian,
    );
  const secondary = item.secondaryTicker
    ? rows.find(
        (row) =>
          row.ticker === item.secondaryTicker &&
          row.underlying === item.underlying &&
          row.maturity === item.maturityGregorian,
      )
    : undefined;
  if (!primary) return item;

  const activeBook = underlyingBooks[item.underlying];
  if (!activeBook) return item;
  const spot = activeBook.last || primary.underlyingLast || 0;
  const underlying: UnderlyingExecution = {
    ask: activeBook.ask,
    askVolume: activeBook.askVolume,
    spot,
    assetKind: activeBook.assetKind,
    buyBlockedReason: activeBook.buyBlockedReason,
    hasExistingPosition:
      (item.strategy === 'covered-call' || item.strategy === 'conversion') &&
      item.hasExistingUnderlying === true,
  };
  const base = {
    ...item,
    maturity: primary.maturityJalali || primary.maturity,
    maturityGregorian: primary.maturity,
    daysToMaturity: primary.daysToMaturity,
    primaryTicker: primary.ticker,
    primaryStrike: primary.strikePrice,
  };
  const analyses = await requestFinancialAnalysis({
    strategy: item.strategy,
    options: rowsForUnderlying(rows, item.underlying),
    maturityKey: getMaturityKey(primary),
    underlying,
  });
  const analysis = analyses.find((candidate) =>
    item.strategy === 'covered-call'
      ? candidate.optionId === primary.id
      : item.strategy === 'conversion' || item.strategy === 'long-straddle'
        ? candidate.callOptionId === primary.id &&
          candidate.putOptionId === secondary?.id
        : candidate.longOptionId === primary.id &&
          candidate.shortOptionId === secondary?.id,
  );
  if (!analysis) return base;

  if (item.strategy === 'conversion') {
    return {
      ...base,
      secondaryTicker: secondary?.ticker,
      secondaryStrike: secondary?.strikePrice,
      activeTrading: analysis.activeTrading,
      executableVolume: analysis.executableVolume,
      breakEven: financialNumber(analysis.netInvestment),
      maxReturnPercent: financialNumber(analysis.returnPercent),
      ytmPercent: financialNumber(analysis.ytmPercent),
      hedgePercent: Number.NaN,
      distanceToMaxProfitPercent: Number.NaN,
    };
  }

  if (item.strategy === 'long-straddle') {
    return {
      ...base,
      secondaryTicker: secondary?.ticker,
      secondaryStrike: secondary?.strikePrice,
      activeTrading: analysis.activeTrading,
      executableVolume: analysis.executableVolume,
      breakEven: financialNumber(analysis.upperBreakEven),
      lowerBreakEven: financialNumber(analysis.lowerBreakEven),
      upperBreakEven: financialNumber(analysis.upperBreakEven),
      totalPremium: financialNumber(analysis.totalPremium),
      maxLoss: financialNumber(analysis.maxLoss),
      maxReturnPercent: Number.NaN,
      ytmPercent: Number.NaN,
      hedgePercent: Number.NaN,
      distanceToMaxProfitPercent: Number.NaN,
    };
  }

  return {
    ...base,
    secondaryTicker: secondary?.ticker,
    secondaryStrike: secondary?.strikePrice,
    activeTrading: analysis.activeTrading,
    executableVolume: analysis.executableVolume,
    breakEven: financialNumber(analysis.breakEven),
    maxReturnPercent: financialNumber(analysis.maxReturnPercent),
    ytmPercent: financialNumber(analysis.ytmPercent),
    hedgePercent: financialNumber(analysis.hedgePercent),
    distanceToMaxProfitPercent: financialNumber(
      analysis.distanceToMaxProfitPercent,
    ),
    maxLoss:
      item.strategy === 'bull-call-spread' ||
      item.strategy === 'bear-call-spread'
        ? financialNumber(analysis.maxLoss)
        : item.maxLoss,
    riskReward:
      item.strategy === 'bull-call-spread' ||
      item.strategy === 'bear-call-spread'
        ? financialNumber(analysis.riskReward)
        : item.riskReward,
  };
}

function AllMarkedOpportunitiesView({
  rows,
  loading,
}: {
  rows: OptionRow[];
  loading: boolean;
}) {
  const [savedOpportunities, setSavedOpportunities] = useState<
    MarkedOpportunity[]
  >([]);
  const [underlyingBooks, setUnderlyingBooks] = useState<
    Record<string, UnderlyingOrderBook>
  >({});
  const [opportunities, setOpportunities] = useState<MarkedOpportunity[]>([]);

  useEffect(() => {
    const refresh = () => {
      const persisted = readMarkedOpportunities();
      const legacy = recoverLegacyMarkedOpportunities(rows, persisted);
      setSavedOpportunities([...persisted, ...legacy]);
    };
    refresh();
    window.addEventListener(MARKS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(MARKS_CHANGED_EVENT, refresh);
  }, [rows]);

  const underlyingTargets = useMemo(() => {
    const targets = new Map<string, string>();
    for (const opportunity of savedOpportunities) {
      const insCode = rows.find(
        (row) => row.underlying === opportunity.underlying,
      )?.underlyingInsCode;
      if (insCode) targets.set(opportunity.underlying, insCode);
    }
    return [...targets.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [rows, savedOpportunities]);
  useEffect(() => {
    if (underlyingTargets.length === 0) return;
    let cancelled = false;
    let refreshInFlight = false;
    const targets = underlyingTargets;
    const refreshBooks = async () => {
      if (refreshInFlight) return;
      refreshInFlight = true;
      const results = await Promise.allSettled(
        targets.map(async ([symbol, insCode]) => {
          const response = await fetch(
            `/api/underlying-quote?insCode=${insCode}`,
            { cache: 'no-store' },
          );
          const payload = (await response.json()) as UnderlyingOrderBook & {
            error?: string;
          };
          if (!response.ok)
            throw new Error(payload.error || `قیمت ${symbol} در دسترس نیست.`);
          return [symbol, { ...payload, insCode }] as const;
        }),
      );
      refreshInFlight = false;
      if (cancelled) return;
      setUnderlyingBooks((current) => {
        const next = { ...current };
        for (const result of results) {
          if (result.status === 'fulfilled')
            next[result.value[0]] = result.value[1];
        }
        return next;
      });
    };
    void refreshBooks();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshBooks();
    }, LIVE_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [underlyingTargets]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      savedOpportunities.map(async (item) => {
        try {
          return await recalculateMarkedOpportunity(
            item,
            rows,
            underlyingBooks,
          );
        } catch {
          return item;
        }
      }),
    ).then((values) => {
      if (cancelled) return;
      setOpportunities(
        values.sort(
          (a, b) =>
            a.daysToMaturity - b.daysToMaturity ||
            a.strategyLabel.localeCompare(b.strategyLabel),
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [rows, savedOpportunities, underlyingBooks]);

  const coveredCount = opportunities.filter(
    (item) => item.strategy === 'covered-call',
  ).length;
  const spreadCount = opportunities.filter(
    (item) => item.strategy === 'bull-call-spread',
  ).length;
  const bearSpreadCount = opportunities.filter(
    (item) => item.strategy === 'bear-call-spread',
  ).length;
  const conversionCount = opportunities.filter(
    (item) => item.strategy === 'conversion',
  ).length;
  const straddleCount = opportunities.filter(
    (item) => item.strategy === 'long-straddle',
  ).length;

  return (
    <section className="marked-page mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      <div className="marked-page-hero">
        <div className="strategy-icon marked-page-icon">
          <ClipboardList className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">
              فرصت‌های نشان‌شده
            </h2>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(opportunities.length)} مورد
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            همه انتخاب‌ها از تمام استراتژی‌ها، مرتب‌شده بر اساس نزدیک‌ترین سررسید
          </p>
        </div>
        <div className="marked-summary">
          <span>
            <strong>{number.format(coveredCount)}</strong> Covered Call
          </span>
          <span>
            <strong>{number.format(spreadCount)}</strong> Bull Call Spread
          </span>
          <span>
            <strong>{number.format(bearSpreadCount)}</strong> Bear Call Spread
          </span>
          <span>
            <strong>{number.format(conversionCount)}</strong> Conversion
          </span>
          <span>
            <strong>{number.format(straddleCount)}</strong> Long Straddle
          </span>
        </div>
        <Button
          className="print-button"
          variant="outline"
          onClick={() => window.print()}
          disabled={!opportunities.length}
        >
          <Printer /> چاپ / ذخیره PDF
        </Button>
      </div>

      <div className="marked-report-meta">
        <span>گزارش نشان‌شده‌های آپشن‌فایندر</span>
        <span>
          {new Date().toLocaleString('fa-IR', {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
        </span>
      </div>

      {loading && opportunities.length === 0 ? (
        <LoadingChain />
      ) : opportunities.length === 0 ? (
        <div className="marked-empty">
          <Star className="size-9 text-amber-500" />
          <h3 className="mt-3 text-lg font-black">هنوز فرصتی نشان نشده است</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            در جدول هر استراتژی، دکمه ستاره را بزنید تا آن فرصت اینجا اضافه شود.
          </p>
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
                <TableHead>فاصله تا حداکثر سود</TableHead>
                <TableHead>فاصله تا سر‌به‌سر</TableHead>
                <TableHead>حجم سرخط</TableHead>
                <TableHead className="report-actions">حذف</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {opportunities.map((item, index) => (
                <TableRow
                  key={`${item.strategy}-${item.id}`}
                  className={item.activeTrading ? '' : 'inactive-strategy-row'}
                >
                  <TableCell className="font-bold text-slate-400">
                    {number.format(index + 1)}
                  </TableCell>
                  <TableCell>
                    <Badge
                      className={
                        item.strategy === 'covered-call'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.strategy === 'bull-call-spread'
                            ? 'bg-blue-100 text-blue-800'
                            : item.strategy === 'bear-call-spread'
                              ? 'bg-rose-100 text-rose-800'
                              : item.strategy === 'conversion'
                                ? 'bg-violet-100 text-violet-800'
                                : 'bg-rose-100 text-rose-800'
                      }
                    >
                      {item.strategyLabel}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-black">
                    {normalizePersian(item.underlying)}
                  </TableCell>
                  <TableCell>
                    <div className="report-contracts">
                      <strong>{normalizePersian(item.primaryTicker)}</strong>
                      {item.secondaryTicker && (
                        <>
                          <span>←</span>
                          <strong>
                            {normalizePersian(item.secondaryTicker)}
                          </strong>
                        </>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <strong>{item.maturity}</strong>
                    {item.maturityGregorian &&
                      item.maturityGregorian !== item.maturity && (
                        <span className="report-secondary-date">
                          {item.maturityGregorian}
                        </span>
                      )}
                  </TableCell>
                  <TableCell>{number.format(item.daysToMaturity)}</TableCell>
                  <TableCell>
                    {formatNumber(item.primaryStrike)}
                    {item.secondaryStrike !== undefined &&
                      ` ← ${formatNumber(item.secondaryStrike)}`}
                  </TableCell>
                  <TableCell className="font-black text-emerald-700">
                    {formatYtm(item.ytmPercent)}
                  </TableCell>
                  <TableCell className="font-black">
                    {formatPercent(item.maxReturnPercent)}
                  </TableCell>
                  <TableCell>
                    <span className="target-chip">
                      {formatPercent(item.distanceToMaxProfitPercent)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="risk-chip">
                      {formatPercent(item.hedgePercent)}
                    </span>
                  </TableCell>
                  <TableCell className="font-black">
                    {formatNumber(item.executableVolume)}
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
        <p className="legacy-marks-note">
          بعضی انتخاب‌ها مربوط به نسخه قبلی‌اند؛ اطلاعات پایه نمایش داده شده و
          مقادیر محاسباتی پس از نشان‌گذاری دوباره تکمیل می‌شوند.
        </p>
      )}
    </section>
  );
}

function StrategiesView({
  onOpenCoveredCall,
  onOpenBullCallSpread,
  onOpenBearCallSpread,
  onOpenConversion,
  onOpenLongStraddle,
}: {
  onOpenCoveredCall: () => void;
  onOpenBullCallSpread: () => void;
  onOpenBearCallSpread: () => void;
  onOpenConversion: () => void;
  onOpenLongStraddle: () => void;
}) {
  return (
    <section className="mx-auto max-w-[1680px] px-4 py-7 sm:px-6 sm:py-10">
      <div className="mb-7">
        <div className="flex items-center gap-2 text-xs font-bold text-emerald-700">
          <Puzzle className="size-4" /> آزمایشگاه استراتژی
        </div>
        <h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">
          استراتژی‌های اختیار معامله
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          نماد و سررسید را انتخاب کنید تا فرصت‌های هر استراتژی با داده زنده بازار
          محاسبه و مقایسه شوند.
        </p>
      </div>

      <div className="strategy-grid">
        <button
          type="button"
          className="strategy-card"
          onClick={onOpenCoveredCall}
        >
          <div className="strategy-icon">
            <ShieldCheck className="size-6" />
          </div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Covered Call</h3>
              <Badge className="bg-emerald-100 text-emerald-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              خرید دارایی پایه و فروش اختیار خرید برای کسب بازده و ایجاد حاشیه
              پوشش ریسک.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">بازده تا سررسید</span>
              <span className="strategy-tag">YTM</span>
              <span className="strategy-tag">نقطه سر‌به‌سر</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-emerald-700" />
        </button>

        <button
          type="button"
          className="strategy-card"
          onClick={onOpenBullCallSpread}
        >
          <div className="strategy-icon strategy-icon-blue">
            <TrendingUp className="size-6" />
          </div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Bull Call Spread</h3>
              <Badge className="bg-blue-100 text-blue-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              خرید کال با اعمال پایین‌تر و فروش کال با اعمال بالاتر؛ وجه فروش،
              هزینه ورود به اسپرد را کاهش می‌دهد.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">R/R</span>
              <span className="strategy-tag">YTM مؤثر</span>
              <span className="strategy-tag">حداکثر سود و زیان</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-blue-700" />
        </button>

        <button
          type="button"
          className="strategy-card"
          onClick={onOpenBearCallSpread}
        >
          <div className="strategy-icon strategy-icon-rose">
            <TrendingDown className="size-6" />
          </div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Bear Call Spread</h3>
              <Badge className="bg-rose-100 text-rose-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              فروش کال با اعمال پایین‌تر و خرید کال با اعمال بالاتر؛ مناسب دیدگاه
              خنثی تا نزولی با سود و زیان محدود.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">اعتبار خالص</span>
              <span className="strategy-tag">R/R</span>
              <span className="strategy-tag">ریسک محدود</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-rose-700" />
        </button>

        <button
          type="button"
          className="strategy-card"
          onClick={onOpenConversion}
        >
          <div className="strategy-icon strategy-icon-violet">
            <RefreshCw className="size-6" />
          </div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Conversion</h3>
              <Badge className="bg-violet-100 text-violet-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              خرید دارایی پایه و Put، همراه با فروش Call هم‌قیمت و هم‌سررسید؛ برای
              یافتن بازده تقریباً بدون ریسک تا سررسید.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">Put–Call Parity</span>
              <span className="strategy-tag">YTM مؤثر</span>
              <span className="strategy-tag">سود خالص پس از کارمزد</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-violet-700" />
        </button>

        <button
          type="button"
          className="strategy-card"
          onClick={onOpenLongStraddle}
        >
          <div className="strategy-icon strategy-icon-rose">
            <ArrowUpDown className="size-6" />
          </div>
          <div className="flex-1 text-right">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-black">Long Straddle</h3>
              <Badge className="bg-rose-100 text-rose-800">فعال</Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              خرید هم‌زمان Call و Put با قیمت اعمال و سررسید یکسان؛ مناسب انتظار
              نوسان شدید در هر جهت با زیان محدود به هزینه ورود.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-slate-500">
              <span className="strategy-tag">دو نقطه سر‌به‌سر</span>
              <span className="strategy-tag">زیان محدود</span>
              <span className="strategy-tag">سود صعودی نامحدود</span>
            </div>
          </div>
          <ArrowLeft className="size-5 text-rose-700" />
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
  const onlyActive = useContext(OnlyActiveContext);
  const [minimumYtm, setMinimumYtm] = useState('40');
  const [chartConfig, setChartConfig] = useState<StrategyChartConfig | null>(
    null,
  );
  const [showBlackScholes, setShowBlackScholes] = useState(false);
  const [volatility, setVolatility] = useState('');
  const [riskFreeRate, setRiskFreeRate] = useState('');
  const [dividendYield, setDividendYield] = useState('0');
  const [hasExistingUnderlying, setHasExistingUnderlying] = useState(false);
  const { markedIds, toggleMarked } = usePersistedMarks(COVERED_CALL_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const activeMaturity = maturities.find(
    (item) => item.key === selectedMaturity,
  );
  const underlyingLast =
    activeBook?.last ?? selectedRows[0]?.underlyingLast ?? 0;
  const purchaseAsk =
    activeBook && activeBook.ask > 0 ? activeBook.ask : underlyingLast;
  const purchaseAskVolume =
    activeBook && activeBook.ask > 0 ? activeBook.askVolume : 0;
  const calculationUnderlyingPrice = hasExistingUnderlying
    ? underlyingLast
    : purchaseAsk;
  const volatilityValue = Number.parseFloat(volatility);
  const riskFreeRateValue = Number.parseFloat(riskFreeRate);
  const dividendYieldValue = Number.parseFloat(dividendYield);
  const hasBlackScholesInputs =
    volatility.trim() !== '' &&
    riskFreeRate.trim() !== '' &&
    Number.isFinite(volatilityValue) &&
    volatilityValue > 0 &&
    Number.isFinite(riskFreeRateValue) &&
    Number.isFinite(dividendYieldValue);
  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0)
      return null;
    const underlying: UnderlyingExecution = {
      ask: purchaseAsk,
      askVolume: purchaseAskVolume,
      spot: underlyingLast,
      assetKind: activeBook.assetKind,
      hasExistingPosition: hasExistingUnderlying,
      buyBlockedReason: activeBook.buyBlockedReason,
    };
    const pricing: PricingAssumptions | undefined = hasBlackScholesInputs
      ? {
          riskFreeRate: riskFreeRateValue / 100,
          volatility: volatilityValue / 100,
          dividendYield: dividendYieldValue / 100,
        }
      : undefined;
    return {
      strategy: 'covered-call' as const,
      options: selectedRows,
      maturityKey: selectedMaturity,
      underlying,
      pricing,
    };
  }, [
    activeBook,
    dividendYieldValue,
    hasBlackScholesInputs,
    hasExistingUnderlying,
    purchaseAsk,
    purchaseAskVolume,
    riskFreeRateValue,
    selectedMaturity,
    selectedRows,
    underlyingLast,
    volatilityValue,
  ]);
  const {
    items: financialItems,
    loading: financialLoading,
    error: financialError,
  } = useFinancialAnalysis(financialRequest);
  const strategyData = useMemo<CoveredCallItem[]>(() => {
    const optionsById = new Map(
      selectedRows.map((option) => [option.id, option]),
    );
    return financialItems
      .flatMap((analysis) => {
        const option = analysis.optionId
          ? optionsById.get(analysis.optionId)
          : undefined;
        if (!option) return [];
        const breakEven = financialNumber(analysis.breakEven);
        const maxReturnPercent = financialNumber(analysis.maxReturnPercent);
        const ytmPercent = financialNumber(analysis.ytmPercent);
        const hedgePercent = financialNumber(analysis.hedgePercent);
        const distanceToMaxProfitPercent = financialNumber(
          analysis.distanceToMaxProfitPercent,
        );
        return [
          {
            id: option.id,
            activeTrading: analysis.activeTrading,
            inactiveReasons: analysis.inactiveReasons,
            lastPrice: option.lastPrice,
            ticker: option.ticker,
            moneyness: getCallMoneyness(
              activeBook?.last || option.underlyingLast,
              option.strikePrice,
            ),
            strikePrice: option.strikePrice,
            openInterest: option.openInterest,
            bid: option.bid,
            bidVolume: option.bidVolume,
            breakEven,
            maxReturnPercent,
            ytmPercent,
            hedgePercent,
            distanceToMaxProfitPercent,
            blackScholesPrice: financialNumber(analysis.blackScholesPrice),
            showChart: () =>
              setChartConfig({
                kind: 'covered-call',
                shortExerciseCost: analysis.shortExerciseCost,
                title: `Covered Call · ${normalizePersian(option.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${option.maturityJalali || option.maturity}`,
                spotPrice: calculationUnderlyingPrice,
                capitalRequired: breakEven,
                daysToMaturity: option.daysToMaturity,
                breakEven,
                strike: option.strikePrice,
              }),
            marked: markedIds.has(option.id),
            toggleMarked: () =>
              toggleMarked(option.id, {
                id: option.id,
                strategy: 'covered-call',
                strategyLabel: 'Covered Call',
                underlying: selectedUnderlying,
                maturity: option.maturityJalali || option.maturity,
                maturityGregorian: option.maturity,
                daysToMaturity: option.daysToMaturity,
                primaryTicker: option.ticker,
                primaryStrike: option.strikePrice,
                activeTrading: analysis.activeTrading,
                executableVolume: analysis.executableVolume,
                breakEven,
                maxReturnPercent,
                ytmPercent,
                hedgePercent,
                distanceToMaxProfitPercent,
                hasExistingUnderlying,
                capturedAt: new Date().toISOString(),
              }),
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.activeTrading) - Number(a.activeTrading) ||
          b.maxReturnPercent - a.maxReturnPercent,
      );
  }, [
    activeBook?.last,
    calculationUnderlyingPrice,
    financialItems,
    hasExistingUnderlying,
    markedIds,
    selectedRows,
    selectedUnderlying,
    toggleMarked,
  ]);

  const minimumYtmValue = Number.parseFloat(minimumYtm);
  const markedStrategyData = useMemo(
    () => strategyData.filter((item) => item.marked && (!onlyActive || item.activeTrading)),
    [strategyData, onlyActive],
  );
  const filteredStrategyData = useMemo(
    () =>
      strategyData.filter(
        (item) =>
          !item.marked &&
          (!onlyActive || item.activeTrading) &&
          (!Number.isFinite(minimumYtmValue) ||
            item.ytmPercent >= minimumYtmValue),
      ),
    [minimumYtmValue, strategyData, onlyActive],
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
      {chartConfig && (
        <StrategyPayoffChart
          config={chartConfig}
          onClose={() => setChartConfig(null)}
        />
      )}
      <button
        type="button"
        className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-emerald-700"
        onClick={onBack}
      >
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>

      <div className="strategy-hero">
        <div className="strategy-icon">
          <ShieldCheck className="size-6" />
        </div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">Covered Call</h2>
            <Badge className="bg-emerald-100 text-emerald-800">
              فروش کال پوشش‌داده‌شده
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            مقایسه فرصت‌های فروش اختیار خرید در برابر نگهداری دارایی پایه
          </p>
        </div>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">
            آخرین معامله {normalizePersian(selectedUnderlying)}
          </p>
          <p className="mt-1 text-2xl font-black">
            {formatNumber(activeBook?.last)}
          </p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">
            {hasExistingUnderlying ? 'ارزش روز محاسبات' : 'Ask محاسبات'}:{' '}
            {formatNumber(calculationUnderlyingPrice)} · زمان بازار{' '}
            {formatMarketTime(activeBook?.marketTime)}
          </p>
        </div>
      </div>

      <button
        type="button"
        className={`existing-underlying-toggle ${hasExistingUnderlying ? 'existing-underlying-toggle-active' : ''}`}
        aria-pressed={hasExistingUnderlying}
        onClick={() => setHasExistingUnderlying((current) => !current)}
      >
        <span className="existing-underlying-check" aria-hidden="true">
          {hasExistingUnderlying ? '✓' : ''}
        </span>
        <span>
          <strong>دارایی پایه را از قبل دارم</strong>
          <small>
            بدون نیاز به Ask دارایی پایه؛ ارزش روز و بدون کارمزد خرید مجدد
            محاسبه شود
          </small>
        </span>
      </button>

      <div className="mt-4 grid gap-3 lg:grid-cols-[240px_1fr_170px_auto] lg:items-end">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted-foreground">
              ۱. انتخاب نماد
            </p>
            <button
              type="button"
              className={`black-scholes-trigger ${showBlackScholes ? 'black-scholes-trigger-active' : ''}`}
              onClick={() => setShowBlackScholes((current) => !current)}
              aria-expanded={showBlackScholes}
            >
              <Calculator className="size-3.5" /> بلک–شولز
            </button>
          </div>
          <NativeSelect
            value={selectedUnderlying}
            onChange={(event) => onUnderlyingChange(event.target.value)}
            className="w-full"
          >
            {underlyings.map(([symbol, info]) => (
              <NativeSelectOption key={symbol} value={symbol}>
                {normalizePersian(symbol)} — {info.market}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            ۲. انتخاب سررسید
          </p>
          <div
            className="maturity-tabs compact-maturity-tabs !p-0"
            role="tablist"
            aria-label="سررسید Covered Call"
          >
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
                <span className="font-bold">
                  {item.jalali || item.gregorian}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            حداقل YTM
          </p>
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
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              ٪
            </span>
          </div>
        </div>
        <div className="flex gap-2">
          <MiniStatCard label="کال‌های فعال" value={activeCount} tone="green" />
          <MiniStatCard
            label="منتخب"
            value={markedStrategyData.length}
            tone="slate"
          />
          <MiniStatCard
            label="نتیجه فیلتر"
            value={filteredStrategyData.length}
            tone="slate"
          />
        </div>
      </div>

      {showBlackScholes && (
        <div className="black-scholes-panel mt-3">
          <div className="flex min-w-52 items-center gap-2">
            <div className="strategy-icon !h-9 !w-9 !rounded-lg">
              <Calculator className="size-4" />
            </div>
            <div>
              <p className="text-xs font-black">ورودی‌های بلک–شولز</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                قیمت لحظه‌ای و زمان سررسید خودکار خوانده می‌شوند.
              </p>
            </div>
          </div>
          <BlackScholesInput
            label="نوسان سالانه"
            value={volatility}
            onChange={setVolatility}
            placeholder="مثلاً ۴۵"
          />
          <HistoricalVolatilityButton
            insCode={selectedRows[0]?.underlyingInsCode ?? ''}
            onCalculated={setVolatility}
          />
          <BlackScholesInput
            label="نرخ بدون ریسک"
            value={riskFreeRate}
            onChange={setRiskFreeRate}
            placeholder="مثلاً ۳۰"
          />
          <BlackScholesInput
            label="بازده نقدی"
            value={dividendYield}
            onChange={setDividendYield}
            placeholder="۰"
          />
          <div
            className={`bs-status ${hasBlackScholesInputs ? 'bs-status-ready' : ''}`}
          >
            {hasBlackScholesInputs
              ? 'ستون ارزش نظری محاسبه شد'
              : 'نوسان و نرخ بدون ریسک را وارد کنید'}
          </div>
        </div>
      )}

      {bookError && !hasExistingUnderlying && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {bookError} محاسبات بازده تا دریافت Ask معتبر انجام نمی‌شود.
        </div>
      )}

      {markedStrategyData.length > 0 && (
        <section
          className="marked-opportunities mt-4"
          aria-label="فرصت‌های منتخب Covered Call"
        >
          <div className="marked-opportunities-head">
            <div>
              <div className="flex items-center gap-2 text-xs font-black text-amber-800">
                <Star className="size-4" fill="currentColor" /> فرصت‌های منتخب
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                این موارد از جدول اصلی جدا شده‌اند و قیمت و محاسباتشان خودکار
                به‌روزرسانی می‌شود.
              </p>
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="covered-call-marked-table-scroll" />
          <div
            id="covered-call-marked-table-scroll"
            className="table-scroll max-h-[42vh]"
          >
            <Table className="min-w-[1750px] text-xs">
              <TableHeader className="strategy-table-head marked-table-head">
                {markedTable.getHeaderGroups().map((headerGroup) => (
                  <TableRow
                    key={headerGroup.id}
                    className="hover:bg-transparent"
                  >
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}
                        >
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-amber-700"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <markedTable.FlexRender header={header} />
                              <ArrowUpDown
                                className={`size-3.5 ${sorted ? 'text-amber-700' : 'opacity-25'}`}
                              />
                              {sorted && (
                                <span className="text-[9px] text-amber-700">
                                  {sorted === 'asc' ? '↑' : '↓'}
                                </span>
                              )}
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
                  <TableRow
                    key={row.id}
                    className={
                      row.original.activeTrading
                        ? 'marked-table-row'
                        : 'inactive-strategy-row'
                    }
                  >
                    {row.getAllCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={`h-12 border-x border-amber-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}
                      >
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
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          <div
            id="covered-call-table-scroll"
            className="table-scroll max-h-[66vh]"
          >
            <Table className="min-w-[1750px] text-xs">
              <TableHeader className="strategy-table-head">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow
                    key={headerGroup.id}
                    className="hover:bg-transparent"
                  >
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}
                        >
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-emerald-700"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <table.FlexRender header={header} />
                              <ArrowUpDown
                                className={`size-3.5 ${sorted ? 'text-emerald-700' : 'opacity-25'}`}
                              />
                              {sorted && (
                                <span className="text-[9px] text-emerald-700">
                                  {sorted === 'asc' ? '↑' : '↓'}
                                </span>
                              )}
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
                  <TableRow
                    key={row.id}
                    className={
                      row.original.activeTrading ? '' : 'inactive-strategy-row'
                    }
                  >
                    {row.getAllCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={`h-12 border-x border-slate-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {!loading && !financialLoading && !error && !financialError && (
          <div className="strategy-formula-note">
            <CircleDollarSign className="size-4 shrink-0" />
            {hasExistingUnderlying
              ? 'دارایی پایه موجود فرض می‌شود؛ ارزش روز آن با آخرین معامله و بدون کارمزد خرید مجدد در محاسبات می‌آید. '
              : 'خرید دارایی پایه با Ask محاسبه می‌شود. '}
            فروش کال با Bid محاسبه می‌شود. کارمزد فروش آپشن، اعمال و مالیات تسویه
            سهام در بازده خالص لحاظ شده‌اند؛ ETF از مالیات تسویه معاف است. YTM
            بازده مرکب سالانه است و ردیف خاکستری سفارش معتبر دوطرفه ندارد. علامت
            هر دو ستون فاصله یکسان است: مثبت یعنی دارایی پایه باید به همان درصد
            رشد کند تا به نقطه برسد؛ منفی یعنی آن نقطه به همان درصد پایین‌تر از
            قیمت فعلی است؛ صفر یعنی قیمت فعلی تقریباً روی نقطه قرار دارد. فاصله
            تا سود حداکثر بر مبنای قیمت اعمال است. ارزش بلک–شولز با آخرین معامله
            دارایی پایه محاسبه می‌شود.
            {activeBook && (
              <span className="whitespace-nowrap">
                نوع دارایی: <strong>{activeBook.assetType}</strong>
              </span>
            )}
            {activeMaturity && (
              <strong className="mr-auto whitespace-nowrap">
                سررسید: {activeMaturity.jalali || activeMaturity.gregorian}
              </strong>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function BullCallSpreadView({
  direction = 'bull',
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
  direction?: 'bull' | 'bear';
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
  const onlyActive = useContext(OnlyActiveContext);
  const isBear = direction === 'bear';
  const strategyKey: 'bear-call-spread' | 'bull-call-spread' = isBear
    ? 'bear-call-spread'
    : 'bull-call-spread';
  const strategyLabel = isBear ? 'Bear Call Spread' : 'Bull Call Spread';
  const [minimumYtm, setMinimumYtm] = useState('');
  const [chartCombinationId, setChartCombinationId] = useState<string | null>(
    null,
  );
  const [minimumRiskReward, setMinimumRiskReward] = useState('');
  const [onlyActiveLegs, setOnlyActiveLegs] = useState(false);
  const [showBlackScholes, setShowBlackScholes] = useState(false);
  const [volatility, setVolatility] = useState('');
  const [riskFreeRate, setRiskFreeRate] = useState('');
  const [dividendYield, setDividendYield] = useState('0');
  const { markedIds, toggleMarked } = usePersistedMarks(
    isBear ? BEAR_CALL_MARKS_KEY : BULL_CALL_MARKS_KEY,
  );
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const activeMaturity = maturities.find(
    (item) => item.key === selectedMaturity,
  );
  const volatilityValue = Number.parseFloat(volatility);
  const riskFreeRateValue = Number.parseFloat(riskFreeRate);
  const dividendYieldValue = Number.parseFloat(dividendYield);
  const hasBlackScholesInputs =
    volatility.trim() !== '' &&
    riskFreeRate.trim() !== '' &&
    Number.isFinite(volatilityValue) &&
    volatilityValue > 0 &&
    Number.isFinite(riskFreeRateValue) &&
    Number.isFinite(dividendYieldValue);

  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0)
      return null;
    const spot = activeBook?.last || selectedRows[0]?.underlyingLast || 0;
    const pricing: PricingAssumptions | undefined = hasBlackScholesInputs
      ? {
          riskFreeRate: riskFreeRateValue / 100,
          volatility: volatilityValue / 100,
          dividendYield: dividendYieldValue / 100,
        }
      : undefined;
    return {
      strategy: strategyKey,
      options: selectedRows,
      maturityKey: selectedMaturity,
      underlying: {
        ask: activeBook.ask,
        askVolume: activeBook.askVolume,
        spot,
        assetKind: activeBook.assetKind,
        buyBlockedReason: activeBook.buyBlockedReason,
      },
      pricing,
    };
  }, [
    activeBook,
    dividendYieldValue,
    hasBlackScholesInputs,
    riskFreeRateValue,
    selectedMaturity,
    selectedRows,
    strategyKey,
    volatilityValue,
  ]);
  const {
    items: financialItems,
    loading: financialLoading,
    error: financialError,
  } = useFinancialAnalysis(financialRequest);
  const strategyData = useMemo<BullCallSpreadItem[]>(() => {
    const optionsById = new Map(
      selectedRows.map((option) => [option.id, option]),
    );
    const spot = activeBook?.last || selectedRows[0]?.underlyingLast || 0;
    const combinations = financialItems.flatMap((analysis) => {
      const longCall = analysis.longOptionId
        ? optionsById.get(analysis.longOptionId)
        : undefined;
      const shortCall = analysis.shortOptionId
        ? optionsById.get(analysis.shortOptionId)
        : undefined;
      if (!longCall || !shortCall) return [];
      const combinationId = `${longCall.id}-${shortCall.id}`;
      const breakEven = financialNumber(analysis.breakEven);
      const maxReturnPercent = financialNumber(analysis.maxReturnPercent);
      const maxLoss = financialNumber(analysis.maxLoss);
      const ytmPercent = financialNumber(analysis.ytmPercent);
      const hedgePercent = financialNumber(analysis.hedgePercent);
      const distanceToMaxProfitPercent = financialNumber(
        analysis.distanceToMaxProfitPercent,
      );
      const riskReward = financialNumber(analysis.riskReward);

      return [
        {
          id: combinationId,
          activeTrading: analysis.activeTrading,
          inactiveReasons: analysis.inactiveReasons,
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
          blackScholesPrice: financialNumber(analysis.blackScholesPrice),
          chartConfig: isBear
            ? {
                kind: 'bear-call-spread' as const,
                entryCost: financialNumber(analysis.entryCost),
                longExerciseCost: analysis.longExerciseCost,
                shortExerciseCost: analysis.shortExerciseCost,
                title: `${strategyLabel} · ${normalizePersian(longCall.ticker)} / ${normalizePersian(shortCall.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${longCall.maturityJalali || longCall.maturity}`,
                spotPrice: spot,
                capitalRequired: maxLoss,
                daysToMaturity: longCall.daysToMaturity,
                breakEven,
                longStrike: longCall.strikePrice,
                shortStrike: shortCall.strikePrice,
                longOptionPrice: longCall.ask,
                shortOptionPrice: shortCall.bid,
                netCredit: financialNumber(analysis.profit),
                maxLoss,
              }
            : {
                kind: 'bull-call-spread' as const,
                entryCost: financialNumber(analysis.entryCost),
                longExerciseCost: analysis.longExerciseCost,
                shortExerciseCost: analysis.shortExerciseCost,
                title: `${strategyLabel} · ${normalizePersian(longCall.ticker)} / ${normalizePersian(shortCall.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${longCall.maturityJalali || longCall.maturity}`,
                spotPrice: spot,
                capitalRequired: maxLoss,
                daysToMaturity: longCall.daysToMaturity,
                breakEven,
                longStrike: longCall.strikePrice,
                shortStrike: shortCall.strikePrice,
                longOptionPrice: longCall.ask,
                shortOptionPrice: shortCall.bid,
              },
          showChart: () => setChartCombinationId(combinationId),
          marked: markedIds.has(combinationId),
          toggleMarked: () =>
            toggleMarked(combinationId, {
              id: combinationId,
              strategy: strategyKey,
              strategyLabel,
              underlying: selectedUnderlying,
              maturity: longCall.maturityJalali || longCall.maturity,
              maturityGregorian: longCall.maturity,
              daysToMaturity: longCall.daysToMaturity,
              primaryTicker: longCall.ticker,
              secondaryTicker: shortCall.ticker,
              primaryStrike: longCall.strikePrice,
              secondaryStrike: shortCall.strikePrice,
              activeTrading: analysis.activeTrading,
              executableVolume: analysis.executableVolume,
              breakEven,
              maxReturnPercent,
              ytmPercent,
              hedgePercent,
              distanceToMaxProfitPercent,
              maxLoss,
              riskReward,
              capturedAt: new Date().toISOString(),
            }),
        },
      ];
    });
    return combinations.sort(
      (a, b) =>
        Number(b.activeTrading) - Number(a.activeTrading) ||
        b.riskReward - a.riskReward,
    );
  }, [
    activeBook,
    financialItems,
    isBear,
    markedIds,
    selectedRows,
    selectedUnderlying,
    strategyKey,
    strategyLabel,
    toggleMarked,
  ]);

  const minimumYtmValue = Number.parseFloat(minimumYtm);
  const minimumRiskRewardValue = Number.parseFloat(minimumRiskReward);
  const markedStrategyData = useMemo(
    () => strategyData.filter((item) => item.marked && (!onlyActive || item.activeTrading)),
    [strategyData, onlyActive],
  );
  const filteredStrategyData = useMemo(
    () =>
      strategyData.filter(
        (item) =>
          !item.marked &&
          (!(onlyActiveLegs || onlyActive) || item.activeTrading) &&
          (!Number.isFinite(minimumYtmValue) ||
            item.ytmPercent >= minimumYtmValue) &&
          (!Number.isFinite(minimumRiskRewardValue) ||
            item.riskReward >= minimumRiskRewardValue),
      ),
    [minimumRiskRewardValue, minimumYtmValue, onlyActiveLegs, strategyData, onlyActive],
  );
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
  const chartConfig = chartCombinationId
    ? (strategyData.find((item) => item.id === chartCombinationId)
        ?.chartConfig ?? null)
    : null;

  return (
    <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      {chartConfig && (
        <StrategyPayoffChart
          config={chartConfig}
          onClose={() => setChartCombinationId(null)}
        />
      )}
      <button
        type="button"
        className={`mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground ${isBear ? 'hover:text-rose-700' : 'hover:text-blue-700'}`}
        onClick={onBack}
      >
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>

      <div
        className={`strategy-hero ${isBear ? 'long-straddle-hero' : 'bull-call-hero'}`}
      >
        <div
          className={`strategy-icon ${isBear ? 'strategy-icon-rose' : 'strategy-icon-blue'}`}
        >
          {isBear ? (
            <TrendingDown className="size-6" />
          ) : (
            <TrendingUp className="size-6" />
          )}
        </div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">
              {strategyLabel}
            </h2>
            <Badge
              className={
                isBear
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-blue-100 text-blue-800'
              }
            >
              {isBear ? 'اسپرد نزولی کال' : 'اسپرد صعودی کال'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {isBear
              ? 'فروش کال با اعمال پایین‌تر و خرید کال با اعمال بالاتر در تمام ترکیب‌های همان سررسید'
              : 'خرید کال نزدیک‌تر و فروش کال دورتر در تمام ترکیب‌های همان سررسید'}
          </p>
        </div>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">
            آخرین معامله {normalizePersian(selectedUnderlying)}
          </p>
          <p className="mt-1 text-2xl font-black">
            {formatNumber(activeBook?.last)}
          </p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">
            زمان بازار {formatMarketTime(activeBook?.marketTime)}
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-3 xl:grid-cols-[220px_minmax(260px,1fr)_140px_140px_180px_auto] xl:items-end">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted-foreground">
              ۱. انتخاب نماد
            </p>
            <button
              type="button"
              className={`black-scholes-trigger ${showBlackScholes ? 'black-scholes-trigger-active' : ''}`}
              onClick={() => setShowBlackScholes((current) => !current)}
              aria-expanded={showBlackScholes}
            >
              <Calculator className="size-3.5" /> بلک–شولز
            </button>
          </div>
          <NativeSelect
            value={selectedUnderlying}
            onChange={(event) => onUnderlyingChange(event.target.value)}
            className="w-full"
          >
            {underlyings.map(([symbol, info]) => (
              <NativeSelectOption key={symbol} value={symbol}>
                {normalizePersian(symbol)} — {info.market}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            ۲. انتخاب سررسید
          </p>
          <div
            className="maturity-tabs compact-maturity-tabs !p-0"
            role="tablist"
            aria-label={`سررسید ${strategyLabel}`}
          >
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
                <span className="font-bold">
                  {item.jalali || item.gregorian}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <StrategyFilterInput
          label="حداقل YTM مؤثر"
          value={minimumYtm}
          onChange={setMinimumYtm}
          suffix="٪"
        />
        <StrategyFilterInput
          label="حداقل R/R"
          value={minimumRiskReward}
          onChange={setMinimumRiskReward}
          suffix="×"
        />
        <button
          type="button"
          className={`active-legs-toggle ${onlyActiveLegs ? 'active-legs-toggle-on' : ''}`}
          aria-pressed={onlyActiveLegs}
          onClick={() => setOnlyActiveLegs((current) => !current)}
        >
          <span className="active-legs-check" aria-hidden="true">
            {onlyActiveLegs ? '✓' : ''}
          </span>
          <span>
            <strong>فقط دو پای فعال</strong>
            <small>هر دو قرارداد قابل معامله باشند</small>
          </span>
        </button>
        <div className="flex gap-2">
          <MiniStatCard label="اسپرد فعال" value={activeCount} tone="green" />
          <MiniStatCard
            label="منتخب"
            value={markedStrategyData.length}
            tone="slate"
          />
          <MiniStatCard
            label="نتیجه فیلتر"
            value={filteredStrategyData.length}
            tone="slate"
          />
        </div>
      </div>

      {showBlackScholes && (
        <div className="black-scholes-panel mt-3">
          <div className="flex min-w-52 items-center gap-2">
            <div className="strategy-icon !h-9 !w-9 !rounded-lg">
              <Calculator className="size-4" />
            </div>
            <div>
              <p className="text-xs font-black">ورودی‌های بلک–شولز اسپرد</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {isBear
                  ? 'ارزش کال فروش منهای ارزش کال خرید محاسبه می‌شود.'
                  : 'ارزش کال خرید منهای ارزش کال فروش محاسبه می‌شود.'}
              </p>
            </div>
          </div>
          <BlackScholesInput
            label="نوسان سالانه"
            value={volatility}
            onChange={setVolatility}
            placeholder="مثلاً ۴۵"
          />
          <HistoricalVolatilityButton
            insCode={selectedRows[0]?.underlyingInsCode ?? ''}
            onCalculated={setVolatility}
          />
          <BlackScholesInput
            label="نرخ بدون ریسک"
            value={riskFreeRate}
            onChange={setRiskFreeRate}
            placeholder="مثلاً ۳۰"
          />
          <BlackScholesInput
            label="بازده نقدی"
            value={dividendYield}
            onChange={setDividendYield}
            placeholder="۰"
          />
          <div
            className={`bs-status ${hasBlackScholesInputs ? 'bs-status-ready' : ''}`}
          >
            {hasBlackScholesInputs
              ? 'ارزش نظری اسپرد محاسبه شد'
              : 'نوسان و نرخ بدون ریسک را وارد کنید'}
          </div>
        </div>
      )}

      {bookError && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {bookError} محاسبات فاصله قیمتی تا دریافت قیمت معتبر انجام نمی‌شود.
        </div>
      )}

      {markedStrategyData.length > 0 && (
        <section
          className="marked-opportunities mt-4"
          aria-label={`فرصت‌های منتخب ${strategyLabel}`}
        >
          <div className="marked-opportunities-head">
            <div>
              <div className="flex items-center gap-2 text-xs font-black text-amber-800">
                <Star className="size-4" fill="currentColor" /> فرصت‌های منتخب
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                اسپردهای نشان‌شده جدا می‌مانند و با هر دریافت داده بازار دوباره
                محاسبه می‌شوند.
              </p>
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="bull-call-marked-table-scroll" />
          <div
            id="bull-call-marked-table-scroll"
            className="table-scroll max-h-[42vh]"
          >
            <Table className="min-w-[2600px] text-xs">
              <TableHeader className="strategy-table-head marked-table-head">
                {markedTable.getHeaderGroups().map((headerGroup) => (
                  <TableRow
                    key={headerGroup.id}
                    className="hover:bg-transparent"
                  >
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}
                        >
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-amber-700"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <markedTable.FlexRender header={header} />
                              <ArrowUpDown
                                className={`size-3.5 ${sorted ? 'text-amber-700' : 'opacity-25'}`}
                              />
                              {sorted && (
                                <span className="text-[9px] text-amber-700">
                                  {sorted === 'asc' ? '↑' : '↓'}
                                </span>
                              )}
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
                  <TableRow
                    key={row.id}
                    className={
                      row.original.activeTrading
                        ? 'marked-table-row'
                        : 'inactive-strategy-row'
                    }
                  >
                    {row.getAllCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={`h-12 border-x border-amber-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}
                      >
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
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          <div
            id="bull-call-table-scroll"
            className="table-scroll max-h-[66vh]"
          >
            <Table className="min-w-[2600px] text-xs">
              <TableHeader className="strategy-table-head">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow
                    key={headerGroup.id}
                    className="hover:bg-transparent"
                  >
                    {headerGroup.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}
                        >
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-blue-700"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <table.FlexRender header={header} />
                              <ArrowUpDown
                                className={`size-3.5 ${sorted ? 'text-blue-700' : 'opacity-25'}`}
                              />
                              {sorted && (
                                <span className="text-[9px] text-blue-700">
                                  {sorted === 'asc' ? '↑' : '↓'}
                                </span>
                              )}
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
                  <TableRow
                    key={row.id}
                    className={
                      row.original.activeTrading ? '' : 'inactive-strategy-row'
                    }
                  >
                    {row.getAllCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={`h-12 border-x border-slate-100 px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {!loading && !financialLoading && !error && !financialError && (
          <div className="strategy-formula-note">
            <CircleDollarSign className="size-4 shrink-0" />
            {isBear
              ? 'کال پایین‌تر با Bid فروخته و کال بالاتر با Ask خریداری می‌شود؛ اعتبار خالص، حداکثر سود است و حداکثر زیان از فاصله دو اعمال پس از اعتبار و هزینه‌های اعمال به دست می‌آید. '
              : 'کال پایین‌تر با Ask خرید و کال بالاتر با Bid فروخته می‌شود؛ اعتبار خالص فروش کال مستقیماً از هزینه خرید کم شده است. حداکثر ضرر برابر بدهی خالص ورود است. '}
            R/R برابر حداکثر سود تقسیم بر حداکثر ضرر است. کارمزد خرید و فروش
            آپشن، اعمال و مالیات تسویه سهام در محاسبات لحاظ شده‌اند. علامت فاصله‌ها
            یکسان است: مثبت یعنی قیمت دارایی پایه باید رشد کند تا به نقطه برسد؛
            منفی یعنی نقطه هدف پایین‌تر از قیمت فعلی است؛ صفر یعنی قیمت فعلی
            تقریباً روی آن نقطه قرار دارد. ردیف خاکستری یعنی حداقل یکی از دو کال
            دفتر سفارش دوطرفه فعال ندارد.
            {activeMaturity && (
              <strong className="mr-auto whitespace-nowrap">
                سررسید: {activeMaturity.jalali || activeMaturity.gregorian}
              </strong>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ConversionView({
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
  const onlyActive = useContext(OnlyActiveContext);
  const [minimumYtm, setMinimumYtm] = useState('');
  const [chartConfig, setChartConfig] = useState<StrategyChartConfig | null>(
    null,
  );
  const [hasExistingUnderlying, setHasExistingUnderlying] = useState(false);
  const { markedIds, toggleMarked } = usePersistedMarks(CONVERSION_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const activeMaturity = maturities.find(
    (item) => item.key === selectedMaturity,
  );
  const underlyingLast =
    activeBook?.last ?? selectedRows[0]?.underlyingLast ?? 0;
  const purchaseAsk =
    activeBook && activeBook.ask > 0 ? activeBook.ask : underlyingLast;
  const purchaseAskVolume =
    activeBook && activeBook.ask > 0 ? activeBook.askVolume : 0;
  const calculationUnderlyingPrice = hasExistingUnderlying
    ? underlyingLast
    : purchaseAsk;

  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0)
      return null;
    const underlying: UnderlyingExecution = {
      ask: purchaseAsk,
      askVolume: purchaseAskVolume,
      spot: underlyingLast,
      assetKind: activeBook.assetKind,
      hasExistingPosition: hasExistingUnderlying,
      buyBlockedReason: activeBook.buyBlockedReason,
    };
    return {
      strategy: 'conversion' as const,
      options: selectedRows,
      maturityKey: selectedMaturity,
      underlying,
    };
  }, [
    activeBook,
    hasExistingUnderlying,
    purchaseAsk,
    purchaseAskVolume,
    selectedMaturity,
    selectedRows,
    underlyingLast,
  ]);
  const {
    items: financialItems,
    loading: financialLoading,
    error: financialError,
  } = useFinancialAnalysis(financialRequest);
  const strategyData = useMemo<ConversionItem[]>(() => {
    const optionsById = new Map(
      selectedRows.map((option) => [option.id, option]),
    );
    return financialItems
      .flatMap((analysis) => {
        const call = analysis.callOptionId
          ? optionsById.get(analysis.callOptionId)
          : undefined;
        const put = analysis.putOptionId
          ? optionsById.get(analysis.putOptionId)
          : undefined;
        if (!call || !put) return [];
        const id = `${call.id}-${put.id}`;
        const netInvestment = financialNumber(analysis.netInvestment);
        const maturityProceeds = financialNumber(analysis.maturityProceeds);
        const profit = financialNumber(analysis.profit);
        const returnPercent = financialNumber(analysis.returnPercent);
        const ytmPercent = financialNumber(analysis.ytmPercent);
        return [
          {
            id,
            activeTrading: analysis.activeTrading,
            inactiveReasons: analysis.inactiveReasons,
            callTicker: call.ticker,
            putTicker: put.ticker,
            strikePrice: call.strikePrice,
            underlyingAsk: calculationUnderlyingPrice,
            callBid: call.bid,
            callBidVolume: call.bidVolume,
            putAsk: put.ask,
            putAskVolume: put.askVolume,
            netInvestment,
            maturityProceeds,
            profit,
            returnPercent,
            ytmPercent,
            executableVolume: analysis.executableVolume,
            showChart: () =>
              setChartConfig({
                kind: 'conversion',
                title: `Conversion · ${normalizePersian(call.ticker)} / ${normalizePersian(put.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${call.maturityJalali || call.maturity}`,
                spotPrice: calculationUnderlyingPrice,
                capitalRequired: netInvestment,
                daysToMaturity: call.daysToMaturity,
                strike: call.strikePrice,
                profit,
              }),
            marked: markedIds.has(id),
            toggleMarked: () =>
              toggleMarked(id, {
                id,
                strategy: 'conversion',
                strategyLabel: 'Conversion',
                underlying: selectedUnderlying,
                maturity: call.maturityJalali || call.maturity,
                maturityGregorian: call.maturity,
                daysToMaturity: call.daysToMaturity,
                primaryTicker: call.ticker,
                secondaryTicker: put.ticker,
                primaryStrike: call.strikePrice,
                secondaryStrike: put.strikePrice,
                activeTrading: analysis.activeTrading,
                executableVolume: analysis.executableVolume,
                breakEven: netInvestment,
                maxReturnPercent: returnPercent,
                ytmPercent,
                hedgePercent: Number.NaN,
                distanceToMaxProfitPercent: Number.NaN,
                hasExistingUnderlying,
                capturedAt: new Date().toISOString(),
              }),
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.activeTrading) - Number(a.activeTrading) ||
          b.ytmPercent - a.ytmPercent,
      );
  }, [
    financialItems,
    calculationUnderlyingPrice,
    hasExistingUnderlying,
    markedIds,
    selectedRows,
    selectedUnderlying,
    toggleMarked,
  ]);

  const minimumYtmValue = Number.parseFloat(minimumYtm);
  const markedStrategyData = useMemo(
    () => strategyData.filter((item) => item.marked && (!onlyActive || item.activeTrading)),
    [strategyData, onlyActive],
  );
  const filteredStrategyData = useMemo(
    () =>
      strategyData.filter(
        (item) =>
          !item.marked &&
          (!onlyActive || item.activeTrading) &&
          (!Number.isFinite(minimumYtmValue) ||
            item.ytmPercent >= minimumYtmValue),
      ),
    [minimumYtmValue, strategyData, onlyActive],
  );
  const table = useTable({
    features: coveredCallFeatures,
    columns: conversionColumns,
    data: filteredStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    columns: conversionColumns,
    data: markedStrategyData,
  });
  const activeCount = strategyData.filter((item) => item.activeTrading).length;

  const renderTable = (
    currentTable: typeof table,
    scrollId: string,
    marked = false,
  ) => (
    <div
      id={scrollId}
      className={`table-scroll ${marked ? 'max-h-[42vh]' : 'max-h-[66vh]'}`}
    >
      <Table className="min-w-[2100px] text-xs">
        <TableHeader
          className={`strategy-table-head ${marked ? 'marked-table-head' : ''}`}
        >
          {currentTable.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}
                  >
                    {header.isPlaceholder ? null : (
                      <button
                        type="button"
                        className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-violet-700"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <currentTable.FlexRender header={header} />
                        <ArrowUpDown
                          className={`size-3.5 ${sorted ? 'text-violet-700' : 'opacity-25'}`}
                        />
                        {sorted && (
                          <span className="text-[9px] text-violet-700">
                            {sorted === 'asc' ? '↑' : '↓'}
                          </span>
                        )}
                      </button>
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {currentTable.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={
                row.original.activeTrading
                  ? marked
                    ? 'marked-table-row'
                    : ''
                  : 'inactive-strategy-row'
              }
            >
              {row.getAllCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={`h-12 border-x ${marked ? 'border-amber-100' : 'border-slate-100'} px-2 text-center tabular-nums ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}
                >
                  <currentTable.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      {chartConfig && (
        <StrategyPayoffChart
          config={chartConfig}
          onClose={() => setChartConfig(null)}
        />
      )}
      <button
        type="button"
        className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-violet-700"
        onClick={onBack}
      >
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>

      <div className="strategy-hero conversion-hero">
        <div className="strategy-icon strategy-icon-violet">
          <RefreshCw className="size-6" />
        </div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">Conversion</h2>
            <Badge className="bg-violet-100 text-violet-800">کانورژن</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            خرید دارایی پایه + خرید Put − فروش Call با اعمال و سررسید یکسان
          </p>
        </div>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">
            {hasExistingUnderlying ? 'ارزش روز' : 'Ask خرید'}{' '}
            {normalizePersian(selectedUnderlying)}
          </p>
          <p className="mt-1 text-2xl font-black">
            {formatNumber(calculationUnderlyingPrice)}
          </p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">
            زمان بازار {formatMarketTime(activeBook?.marketTime)}
          </p>
        </div>
      </div>

      <button
        type="button"
        className={`existing-underlying-toggle ${hasExistingUnderlying ? 'existing-underlying-toggle-active' : ''}`}
        aria-pressed={hasExistingUnderlying}
        onClick={() => setHasExistingUnderlying((current) => !current)}
      >
        <span className="existing-underlying-check" aria-hidden="true">
          {hasExistingUnderlying ? '✓' : ''}
        </span>
        <span>
          <strong>دارایی پایه را از قبل دارم</strong>
          <small>
            بدون نیاز به Ask دارایی پایه؛ ارزش روز و بدون کارمزد خرید مجدد
            محاسبه شود
          </small>
        </span>
      </button>

      <div className="mt-4 grid gap-3 lg:grid-cols-[240px_1fr_170px_auto] lg:items-end">
        <div>
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            ۱. انتخاب نماد
          </p>
          <NativeSelect
            value={selectedUnderlying}
            onChange={(event) => onUnderlyingChange(event.target.value)}
            className="w-full"
          >
            {underlyings.map(([symbol, info]) => (
              <NativeSelectOption key={symbol} value={symbol}>
                {normalizePersian(symbol)} — {info.market}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            ۲. انتخاب سررسید
          </p>
          <div
            className="maturity-tabs compact-maturity-tabs !p-0"
            role="tablist"
            aria-label="سررسید Conversion"
          >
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
                <span className="font-bold">
                  {item.jalali || item.gregorian}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <StrategyFilterInput
          label="حداقل YTM مؤثر"
          value={minimumYtm}
          onChange={setMinimumYtm}
          suffix="٪"
        />
        <div className="flex gap-2">
          <MiniStatCard label="کانورژن فعال" value={activeCount} tone="green" />
          <MiniStatCard
            label="منتخب"
            value={markedStrategyData.length}
            tone="slate"
          />
          <MiniStatCard
            label="نتیجه فیلتر"
            value={filteredStrategyData.length}
            tone="slate"
          />
        </div>
      </div>

      {bookError && !hasExistingUnderlying && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {bookError} محاسبات تا دریافت Ask معتبر دارایی پایه انجام نمی‌شود.
        </div>
      )}

      {markedStrategyData.length > 0 && (
        <section
          className="marked-opportunities mt-4"
          aria-label="فرصت‌های منتخب Conversion"
        >
          <div className="marked-opportunities-head">
            <div>
              <div className="flex items-center gap-2 text-xs font-black text-amber-800">
                <Star className="size-4" fill="currentColor" /> فرصت‌های منتخب
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                کانورژن‌های نشان‌شده با آخرین سفارش‌های بازار دوباره محاسبه می‌شوند.
              </p>
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="conversion-marked-table-scroll" />
          {renderTable(markedTable, 'conversion-marked-table-scroll', true)}
        </section>
      )}

      <div className="strategy-table-panel mt-4">
        <TableHorizontalControls targetId="conversion-table-scroll" />
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          renderTable(table, 'conversion-table-scroll')
        )}
        {!loading && !financialLoading && !error && !financialError && (
          <div className="strategy-formula-note">
            <CircleDollarSign className="size-4 shrink-0" />
            {hasExistingUnderlying
              ? 'دارایی پایه موجود فرض می‌شود؛ ارزش روز آن با آخرین معامله و بدون کارمزد خرید مجدد محاسبه می‌شود. '
              : 'دارایی پایه با Ask خریداری می‌شود. '}
            Put با Ask خریداری و Call با Bid فروخته می‌شود. دریافتی سررسید برابر
            قیمت اعمال پس از هزینه اعمال و مالیات تسویه است؛ بنابراین بازده به
            مسیر قیمت دارایی پایه با فرض تسویه فیزیکی موفق وابسته نیست؛ روی قیمت اعمال، اعمال خودکار تضمین نمی‌شود. کارمزد خرید Put و فروش Call در
            سرمایه‌گذاری خالص لحاظ شده است. ردیف خاکستری یعنی یکی از سه جزء سفارش
            معتبر ندارد.
            {activeBook && (
              <span className="whitespace-nowrap">
                نوع دارایی: <strong>{activeBook.assetType}</strong>
              </span>
            )}
            {activeMaturity && (
              <strong className="mr-auto whitespace-nowrap">
                سررسید: {activeMaturity.jalali || activeMaturity.gregorian}
              </strong>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function LongStraddleView({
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
}) {
  const onlyActive = useContext(OnlyActiveContext);
  const [chartConfig, setChartConfig] = useState<StrategyChartConfig | null>(
    null,
  );
  const { markedIds, toggleMarked } = usePersistedMarks(
    LONG_STRADDLE_MARKS_KEY,
  );
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const activeMaturity = maturities.find(
    (item) => item.key === selectedMaturity,
  );
  const spotPrice = activeBook?.last ?? selectedRows[0]?.underlyingLast ?? 0;
  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0)
      return null;
    return {
      strategy: 'long-straddle' as const,
      options: selectedRows,
      maturityKey: selectedMaturity,
      underlying: {
        ask: activeBook.ask,
        askVolume: activeBook.askVolume,
        spot: spotPrice,
        assetKind: activeBook.assetKind,
        buyBlockedReason: activeBook.buyBlockedReason,
      },
    };
  }, [activeBook, selectedMaturity, selectedRows, spotPrice]);
  const {
    items: financialItems,
    loading: financialLoading,
    error: financialError,
  } = useFinancialAnalysis(financialRequest);

  const strategyData = useMemo<LongStraddleItem[]>(() => {
    const optionsById = new Map(
      selectedRows.map((option) => [option.id, option]),
    );
    return financialItems
      .flatMap((analysis) => {
        const call = analysis.callOptionId
          ? optionsById.get(analysis.callOptionId)
          : undefined;
        const put = analysis.putOptionId
          ? optionsById.get(analysis.putOptionId)
          : undefined;
        if (!call || !put) return [];
        const id = `${call.id}-${put.id}`;
        const lowerBreakEven = financialNumber(analysis.lowerBreakEven);
        const upperBreakEven = financialNumber(analysis.upperBreakEven);
        const totalPremium = financialNumber(analysis.totalPremium);
        const maxLoss = financialNumber(analysis.maxLoss);
        const downsideMaxProfit = financialNumber(analysis.downsideMaxProfit);
        return [
          {
            id,
            activeTrading: analysis.activeTrading,
            inactiveReasons: analysis.inactiveReasons,
            callTicker: call.ticker,
            putTicker: put.ticker,
            strikePrice: call.strikePrice,
            callAsk: call.ask,
            callAskVolume: call.askVolume,
            putAsk: put.ask,
            putAskVolume: put.askVolume,
            totalPremium,
            lowerBreakEven,
            upperBreakEven,
            maxLoss,
            downsideMaxProfit,
            executableVolume: analysis.executableVolume,
            showChart: () =>
              setChartConfig({
                kind: 'long-straddle',
                longExerciseCost: analysis.longExerciseCost,
                shortExerciseCost: analysis.shortExerciseCost,
                title: `Long Straddle · ${normalizePersian(call.ticker)} / ${normalizePersian(put.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${call.maturityJalali || call.maturity}`,
                spotPrice,
                capitalRequired: totalPremium,
                daysToMaturity: call.daysToMaturity,
                strike: call.strikePrice,
                lowerBreakEven,
                upperBreakEven,
                totalPremium,
              }),
            marked: markedIds.has(id),
            toggleMarked: () =>
              toggleMarked(id, {
                id,
                strategy: 'long-straddle',
                strategyLabel: 'Long Straddle',
                underlying: selectedUnderlying,
                maturity: call.maturityJalali || call.maturity,
                maturityGregorian: call.maturity,
                daysToMaturity: call.daysToMaturity,
                primaryTicker: call.ticker,
                secondaryTicker: put.ticker,
                primaryStrike: call.strikePrice,
                secondaryStrike: put.strikePrice,
                activeTrading: analysis.activeTrading,
                executableVolume: analysis.executableVolume,
                breakEven: upperBreakEven,
                lowerBreakEven,
                upperBreakEven,
                totalPremium,
                maxLoss,
                maxReturnPercent: Number.NaN,
                ytmPercent: Number.NaN,
                hedgePercent: Number.NaN,
                distanceToMaxProfitPercent: Number.NaN,
                capturedAt: new Date().toISOString(),
              }),
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.activeTrading) - Number(a.activeTrading) ||
          Math.abs(a.strikePrice - spotPrice) -
            Math.abs(b.strikePrice - spotPrice),
      );
  }, [
    financialItems,
    markedIds,
    selectedRows,
    selectedUnderlying,
    spotPrice,
    toggleMarked,
  ]);

  const markedStrategyData = useMemo(
    () => strategyData.filter((item) => item.marked && (!onlyActive || item.activeTrading)),
    [strategyData, onlyActive],
  );
  const regularStrategyData = useMemo(
    () => strategyData.filter((item) => !item.marked && (!onlyActive || item.activeTrading)),
    [strategyData, onlyActive],
  );
  const table = useTable({
    features: coveredCallFeatures,
    columns: longStraddleColumns,
    data: regularStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    columns: longStraddleColumns,
    data: markedStrategyData,
  });
  const activeCount = strategyData.filter((item) => item.activeTrading).length;

  const renderTable = (
    currentTable: typeof table,
    scrollId: string,
    marked = false,
  ) => (
    <div
      id={scrollId}
      className={`table-scroll ${marked ? 'max-h-[42vh]' : 'max-h-[66vh]'}`}
    >
      <Table className="min-w-[1900px] text-xs">
        <TableHeader
          className={`strategy-table-head ${marked ? 'marked-table-head' : ''}`}
        >
          {currentTable.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    className={`h-11 px-2 text-center ${header.column.id === 'marked' ? 'mark-sticky-head' : ''}`}
                  >
                    {header.isPlaceholder ? null : (
                      <button
                        type="button"
                        className="mx-auto inline-flex h-full items-center gap-1.5 font-bold hover:text-rose-700"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <currentTable.FlexRender header={header} />
                        <ArrowUpDown
                          className={`size-3.5 ${sorted ? 'text-rose-700' : 'opacity-25'}`}
                        />
                      </button>
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {currentTable.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={
                row.original.activeTrading
                  ? marked
                    ? 'marked-table-row'
                    : ''
                  : 'inactive-strategy-row'
              }
            >
              {row.getAllCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={`h-12 border-x px-2 text-center tabular-nums ${marked ? 'border-amber-100' : 'border-slate-100'} ${cell.column.id === 'marked' ? 'mark-sticky-cell' : ''}`}
                >
                  <currentTable.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6 sm:py-7">
      {chartConfig && (
        <StrategyPayoffChart
          config={chartConfig}
          onClose={() => setChartConfig(null)}
        />
      )}
      <button
        type="button"
        className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-rose-700"
        onClick={onBack}
      >
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>
      <div className="strategy-hero long-straddle-hero">
        <div className="strategy-icon strategy-icon-rose">
          <ArrowUpDown className="size-6" />
        </div>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-black tracking-tight">
              Long Straddle
            </h2>
            <Badge className="bg-rose-100 text-rose-800">لانگ استرادل</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            خرید Call + خرید Put با قیمت اعمال و سررسید یکسان
          </p>
        </div>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">
            قیمت فعلی {normalizePersian(selectedUnderlying)}
          </p>
          <p className="mt-1 text-2xl font-black">{formatNumber(spotPrice)}</p>
        </div>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[240px_1fr_auto] lg:items-end">
        <div>
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            ۱. انتخاب نماد
          </p>
          <NativeSelect
            value={selectedUnderlying}
            onChange={(event) => onUnderlyingChange(event.target.value)}
            className="w-full"
          >
            {underlyings.map(([symbol, info]) => (
              <NativeSelectOption key={symbol} value={symbol}>
                {normalizePersian(symbol)} — {info.market}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            ۲. انتخاب سررسید
          </p>
          <div
            className="maturity-tabs compact-maturity-tabs !p-0"
            role="tablist"
            aria-label="سررسید Long Straddle"
          >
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
                <span className="font-bold">
                  {item.jalali || item.gregorian}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <MiniStatCard label="استرادل فعال" value={activeCount} tone="green" />
          <MiniStatCard
            label="منتخب"
            value={markedStrategyData.length}
            tone="slate"
          />
          <MiniStatCard
            label="کل جفت‌ها"
            value={strategyData.length}
            tone="slate"
          />
        </div>
      </div>

      {markedStrategyData.length > 0 && (
        <section
          className="marked-opportunities mt-4"
          aria-label="فرصت‌های منتخب Long Straddle"
        >
          <div className="marked-opportunities-head">
            <div>
              <div className="flex items-center gap-2 text-xs font-black text-amber-800">
                <Star className="size-4" fill="currentColor" /> فرصت‌های منتخب
              </div>
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="long-straddle-marked-table-scroll" />
          {renderTable(markedTable, 'long-straddle-marked-table-scroll', true)}
        </section>
      )}

      <div className="strategy-table-panel mt-4">
        <TableHorizontalControls targetId="long-straddle-table-scroll" />
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          renderTable(table, 'long-straddle-table-scroll')
        )}
        {!loading && !financialLoading && !error && !financialError && (
          <div className="strategy-formula-note">
            <CircleDollarSign className="size-4 shrink-0" />
            هر دو اختیار با Ask خریداری می‌شوند. هزینه ورود شامل پریمیوم و کارمزد
            خرید است؛ حداکثر زیان در قیمت اعمال برابر همین هزینه است. هزینه
            اعمال در دو نقطه سر‌به‌سر لحاظ شده و سود صعودی نامحدود است. ردیف
            خاکستری یعنی Ask یا حجم یکی از دو پایه معتبر نیست.
            {activeMaturity && (
              <strong className="mr-auto whitespace-nowrap">
                سررسید: {activeMaturity.jalali || activeMaturity.gregorian}
              </strong>
            )}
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
      <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
        {label}
      </p>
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
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          {suffix}
        </span>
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
      const response = await fetch(
        `/api/historical-volatility?insCode=${insCode}`,
        {
          cache: 'no-store',
        },
      );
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
      setMessage(
        reason instanceof Error ? reason.message : 'محاسبه ناموفق بود',
      );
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
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
          ٪
        </span>
      </div>
    </label>
  );
}

function TableHorizontalControls({ targetId }: { targetId: string }) {
  function move(direction: 'left' | 'right') {
    const target = document.getElementById(targetId);
    if (!target) return;
    const amount = Math.max(360, target.clientWidth * 0.72);
    target.scrollBy({
      left: direction === 'left' ? -amount : amount,
      behavior: 'smooth',
    });
  }

  return (
    <div className="table-pan-controls" aria-label="حرکت افقی جدول">
      <span>حرکت جدول</span>
      <button
        type="button"
        onClick={() => move('right')}
        aria-label="حرکت جدول به راست"
        title="حرکت به راست"
      >
        <ArrowRight className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => move('left')}
        aria-label="حرکت جدول به چپ"
        title="حرکت به چپ"
      >
        <ArrowLeft className="size-4" />
      </button>
    </div>
  );
}

function MiniStatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'green' | 'slate';
}) {
  return (
    <div
      className={`mini-stat-card ${tone === 'green' ? 'mini-stat-green' : ''}`}
    >
      <span>{label}</span>
      <strong>{number.format(value)}</strong>
    </div>
  );
}

function MoneynessBadge({ value }: { value: Moneyness }) {
  return (
    <span className={`moneyness-badge moneyness-${value.toLowerCase()}`}>
      {value}
    </span>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-black">{value}</p>
    </div>
  );
}

function ChainHead({ children }: { children: React.ReactNode }) {
  return (
    <TableHead className="h-9 bg-slate-50/95 px-2 text-center text-[10px] font-bold text-slate-500">
      {children}
    </TableHead>
  );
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
    <TableCell
      className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}
    >
      {typeof value === 'number'
        ? formatNumber(value)
        : normalizePersian(value ?? '—')}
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
    <TableCell
      className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}
    >
      <span className={tone === 'bid' ? 'quote-bid' : 'quote-ask'}>
        {formatNumber(value)}
      </span>
      {volume !== undefined && (
        <span className="quote-depth-volume">
          حجم سرخط: {formatNumber(volume)}
        </span>
      )}
    </TableCell>
  );
}

function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="empty-state">
      <div className="mb-3 rounded-full bg-rose-50 p-3 text-rose-600">
        <RefreshCw className="size-5" />
      </div>
      <h3 className="font-bold">دریافت اطلاعات ممکن نشد</h3>
      <p className="mt-1 max-w-md text-center text-sm text-muted-foreground">
        {message}
      </p>
      <Button className="mt-4" onClick={onRetry}>
        تلاش دوباره
      </Button>
    </div>
  );
}

function LoadingChain() {
  return (
    <div
      className="space-y-2 p-4"
      aria-label="در حال بارگذاری"
      aria-busy="true"
    >
      {Array.from({ length: 10 }).map((_, index) => (
        <div
          key={index}
          className="h-11 animate-pulse rounded-lg bg-slate-100"
          style={{ opacity: 1 - index * 0.055 }}
        />
      ))}
    </div>
  );
}
