'use client';

import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { AllStrategyOpportunities, type AllSymbolsResults, type StrategyOpportunity } from '@/components/all-strategy-opportunities';
import { HedgedBullCallSpread } from '@/components/hedged-bull-call-spread';
import { BullCallOrderPanel } from '@/components/bull-call-order-panel';
import { ProtectivePut } from '@/components/protective-put';
import { ChainChartCell, ChainHead, OptionCell, QuoteCell, QuoteRatioCell, chainFilterColumns, chainFilterLabels } from '@/components/option-chain-cells';
import { MiniStatCard, MoneynessBadge, StrategyFilterInput, StrategyFilterSummary, StrategySortControls, StrategyToggle, TradingStatusBadge, useTableColumnFilters } from '@/components/strategy-table-ui';
import { columnFilterKind, filterColumnRow, type ColumnFilter } from '@/lib/column-filter';
import { StrategyCollateralControls, StrategyCollateralProvider, useStrategyCollateral } from '@/components/strategy-collateral-filter';
import { applyStrategyCollateral, holdingMatchesUnderlying, type StrategyCollateralQuote } from '@/lib/strategy-collateral';
import { PositionsMonitor } from '@/components/positions-monitor';
import type { FinancialStrategy } from '@/lib/financial-api';
import {
  Activity,
  BriefcaseBusiness,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Layers3,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Star,
  TrendingUp,
} from 'lucide-react';
import {
  createColumnHelper,
  createSortedRowModel,
  createFilteredRowModel,
  columnFilteringFeature,

  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ReactTable,
  type RowData,
  type SortingState,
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
  type UnderlyingExecution,
} from '@/lib/financial-api';
import { useFinancialAnalysis } from '@/hooks/use-financial-analysis';
import { useColumnLayout } from '@/hooks/use-column-layout';
import { sizeBullCallByMaxLoss } from '@/lib/bull-call-risk-sizing';
import { sizeConversionByInvestment } from '@/lib/conversion-sizing';
import { positionExerciseCosts, positionLegEntry, type PositionLeg } from '@/lib/positions';
import { fetchDeduped } from '@/lib/api-client';
import { formatJalaliMaturity } from '@/lib/strike-reach';
import { formatNumber, formatPercent, formatSignedPercent, formatYtm as formatSharedYtm, normalizePersian, percentDistance } from '@/lib/format';
import {
  StrategyPayoffChart,
  type StrategyChartConfig,
} from '@/components/strategy-payoff-chart';

type View =
  | 'positions'
  | 'chain'
  | 'strategies'
  | 'covered-call'
  | 'bull-call-spread'
  | 'hedged-bull-call-spread'
  | 'conversion'
  | 'protective-put';

const OnlyActiveContext = createContext(false);

function isStrategyView(view: unknown): view is FinancialStrategy {
  return view === 'covered-call' || view === 'bull-call-spread' || view === 'conversion';
}

const LIVE_REFRESH_INTERVAL_MS = 1_000;

type MarkedOpportunity = {
  id: string;
  strategy: FinancialStrategy | 'hedged-bull-call-spread';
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
  hasExistingUnderlying?: boolean;
  hedgeSettings?: { capital: number } & ({ dailyRate: number } | { annualRate: number });
  capturedAt: string;
};

type CollateralColumns = {
  collateralCapital: number;
  collateralInterest: number;
  capitalRequired: number;
};

type CoveredCallItem = CollateralColumns & {
  id: string;
  activeTrading: boolean;
  inactiveReasons: string[];
  ticker: string;
  moneyness: Moneyness;
  strikePrice: number;
  underlyingMarketAsk?: number;
  bid: number;
  bidVolume: number;
  executableVolume: number;
  contractSize: OptionRow['contractSize'];
  breakEven: number;
  maxReturnPercent: number;
  ytmPercent: number;
  hedgePercent: number;
  distanceToMaxProfitPercent: number;
  marked: boolean;
  toggleMarked: () => void;
  showChart: () => void;
};

type BullCallSpreadItem = CollateralColumns & {
  collateral?: StrategyCollateralQuote;
  id: string;
  longOption?: OptionRow;
  shortOption?: OptionRow;
  activeTrading: boolean;
  inactiveReasons: string[];
  longTicker: string;
  longMoneyness: Moneyness;
  shortTicker: string;
  shortMoneyness: Moneyness;
  longStrike: number;
  shortStrike: number;
  longAsk: number;
  shortBid: number;
  daysToMaturity: number;
  executableVolume: number;
  breakEven: number;
  maxReturnPercent: number;
  maxLoss: number;
  sizedContracts?: number | null;
  sizedMaxLoss?: number | null;
  sizedMaxProfit?: number | null;
  ytmPercent: number;
  hedgePercent: number;
  distanceToMaxProfitPercent: number;
  riskReward: number;
  marked: boolean;
  toggleMarked: () => void;
  showChart: () => void;
};

type ConversionItem = CollateralColumns & {
  id: string;
  activeTrading: boolean;
  inactiveReasons: string[];
  callTicker: string;
  putTicker: string;
  strikePrice: number;
  underlyingMarketAsk?: number;
  underlyingAsk: number;
  callBid: number;
  callBidVolume: number;
  putAsk: number;
  putAskVolume: number;
  netInvestment: number;
  maturityProceeds: number;
  profit: number;
  returnPercent: number;
  initialMargin: number;
  marginCashTopUp: number;
  profitPerContract: number;
  returnOnCommittedCapitalPercent: number;
  callContracts: number;
  putContracts: number;
  coveredUnderlyingUnits: number;
  extraPutContracts: number;
  extraPutEntryCost: number;
  minimumProfit: number;
  maximumExtraPutProfit: number;
  maximumProfit: number;
  cashMarginRequired: boolean;
  ytmPercent: number;
  executableVolume: number;
  callOption?: OptionRow;
  putOption?: OptionRow;
  budgetContracts?: number | null;
  budgetCallContracts?: number | null;
  budgetPutContracts?: number | null;
  budgetTotalInvestment?: number | null;
  budgetRemaining?: number | null;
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
const HEDGED_BULL_CALL_MARKS_KEY = 'option-finder:hedged-bull-call-spread-marks';
const CONVERSION_MARKS_KEY = 'option-finder:conversion-marks';
const MARKS_CHANGED_EVENT = 'option-finder:marks-changed';

function formatYtm(value: number) {
  return formatSharedYtm(value, false);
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
    return Array.isArray(values)
      ? values.filter((item): item is MarkedOpportunity =>
          item != null &&
          (isStrategyView(item.strategy) || item.strategy === 'hedged-bull-call-spread'),
        )
      : [];
  } catch {
    return [];
  }
}

function writeMarkedOpportunities(values: MarkedOpportunity[]) {
  window.localStorage.setItem(MARKED_OPPORTUNITIES_KEY, JSON.stringify(values));
  window.dispatchEvent(new Event(MARKS_CHANGED_EVENT));
}

function usePersistedMarks(storageKey: string) {
  const [markedIds, setMarkedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const refresh = () => setMarkedIds(new Set(readStringArray(storageKey)));
    refresh();
    window.addEventListener(MARKS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(MARKS_CHANGED_EVENT, refresh);
  }, [storageKey]);

  const toggleMarked = useCallback(
    (id: string, opportunity: MarkedOpportunity) => {
      try {
        const next = new Set(readStringArray(storageKey));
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
      } catch {
        // Ignore unavailable browser storage.
      }
    },
    [storageKey],
  );

  return { markedIds, toggleMarked };
}

function MarkableHedgedBullCallSpread(
  props: Omit<ComponentProps<typeof HedgedBullCallSpread>, 'markedIds' | 'onToggleMark'>,
) {
  const { markedIds, toggleMarked } = usePersistedMarks(HEDGED_BULL_CALL_MARKS_KEY);
  return (
    <HedgedBullCallSpread
      {...props}
      markedIds={markedIds}
      onToggleMark={(item, capital, dailyRate, spot) => {
        const { id, long, short } = item;
        toggleMarked(id, {
          id,
          strategy: 'hedged-bull-call-spread',
          strategyLabel: 'Hedged Bull Call Spread',
          underlying: long.underlying,
          maturity: long.maturityJalali || long.maturity,
          maturityGregorian: long.maturity,
          daysToMaturity: long.daysToMaturity,
          primaryTicker: long.ticker,
          secondaryTicker: short.ticker,
          primaryStrike: long.strikePrice,
          secondaryStrike: short.strikePrice,
          activeTrading: item.active,
          executableVolume: item.marketCapacity,
          breakEven: Number.NaN,
          maxReturnPercent: (item.maxProfit / capital) * 100,
          ytmPercent: item.maxReturnYtm,
          hedgePercent: Number.NaN,
          distanceToMaxProfitPercent: percentDistance(short.strikePrice, spot),
          hedgeSettings: { capital, dailyRate },
          capturedAt: new Date().toISOString(),
        });
      }}
    />
  );
}

const coveredCallFeatures = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
});

const coveredCallColumn = createColumnHelper<
  typeof coveredCallFeatures,
  CoveredCallItem
>();
const coveredCallCapitalColumn = coveredCallColumn.accessor('capitalRequired', {
  header: 'کل سرمایه درگیر',
  cell: (context) => formatNumber(context.getValue()),
});
const coveredCallColumns = coveredCallColumn.columns([
  coveredCallColumn.accessor('collateralCapital', { header: 'تضمین اضافه (ریال)', cell: (context) => formatNumber(context.getValue()) }),
  coveredCallColumn.accessor('collateralInterest', { header: 'سود روزشمار تضمین', cell: (context) => formatNumber(context.getValue()) }),
  coveredCallCapitalColumn,
  coveredCallColumn.accessor('executableVolume', { header: 'حجم قابل اجرا', cell: (context) => formatNumber(context.getValue()) }),
  coveredCallColumn.accessor(({ executableVolume, bid, contractSize }) =>
    contractSize && contractSize > 0 ? executableVolume * bid * contractSize : undefined, {
    id: 'callSaleProceeds',
    header: 'سرمایه دریافتی فروش کال',
    cell: (context) => formatNumber(context.getValue()),
  }),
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
        disabled={!Number.isFinite(context.row.original.breakEven)}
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
    header: 'YTM مؤثر سالانه',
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
  coveredCallColumn.accessor('strikePrice', {
    header: 'قیمت اعمال',
    cell: (context) => formatNumber(context.getValue()),
  }),
  coveredCallColumn.accessor('bid', {
    header: 'قیمت Bid کال',
    cell: (context) => (
      <span className="quote-bid">{formatNumber(context.getValue())}</span>
    ),
  }),
  coveredCallColumn.accessor('bidVolume', {
    header: 'حجم Bid کال',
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
const bullCallDaysColumns = bullCallColumn.columns([bullCallColumn.accessor('daysToMaturity', {
  header: 'تعداد روز تا سررسید',
  cell: (context) => formatNumber(context.getValue()),
})]);
const bullCallColumns = bullCallColumn.columns([
  bullCallColumn.accessor('capitalRequired', { header: 'سرمایه درگیر هر جفت قرارداد', cell: (context) => formatNumber(context.getValue()) }),
  bullCallColumn.accessor('marked', {
    header: 'نشان',
    enableSorting: false,
    cell: (context) => (
      <button
        type="button"
        className={`mark-button ${context.getValue() ? 'mark-button-active' : ''}`}
        onClick={context.row.original.toggleMarked}
        aria-pressed={context.getValue()}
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
    enableSorting: false,
    cell: (context) => (
      <button
        type="button"
        className="chart-button chart-button-blue"
        onClick={context.getValue()}
        aria-label={`نمایش نمودار سود و زیان ${normalizePersian(context.row.original.longTicker)} و ${normalizePersian(context.row.original.shortTicker)}`}
        title="نمودار سود و زیان"
      >
        <Activity className="size-4" aria-hidden="true" />
        <span>چارت</span>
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
        activeLabel="ورود قابل انجام"
        inactiveLabel="ورود غیرفعال"
      />
    ),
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
  bullCallColumn.accessor('executableVolume', {
    header: 'حجم قابل انجام',
    cell: (context) => formatNumber(context.getValue()),
  }),
]);

const bullCallSizingColumns = bullCallColumn.columns([
  bullCallColumn.accessor('sizedContracts', {
    header: 'حجم سفارش موردنظر',
    cell: (context) => context.getValue() === null || context.getValue() === undefined ? '—' : <strong>{formatNumber(context.getValue()!)}</strong>,
  }),
  bullCallColumn.accessor('sizedMaxLoss', {
    header: 'حداکثر زیان این تعداد',
    cell: (context) => context.getValue() === null || context.getValue() === undefined ? '—' : <strong className="text-rose-700">{formatNumber(context.getValue()!)}</strong>,
  }),
  bullCallColumn.accessor('sizedMaxProfit', {
    header: 'حداکثر سود این تعداد',
    cell: (context) => context.getValue() === null || context.getValue() === undefined ? '—' : <strong className={context.getValue()! >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{formatNumber(context.getValue()!)}</strong>,
  }),
]);

const conversionColumn = createColumnHelper<
  typeof coveredCallFeatures,
  ConversionItem
>();
const conversionColumns = conversionColumn.columns([
  conversionColumn.accessor('collateralCapital', { header: 'تضمین اضافه (ریال)', cell: (context) => formatNumber(context.getValue()) }),
  conversionColumn.accessor('collateralInterest', { header: 'سود روزشمار تضمین', cell: (context) => formatNumber(context.getValue()) }),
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
        disabled={!Number.isFinite(context.row.original.profit)}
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
    header: 'YTM سرمایه درگیر',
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
    header: 'بازده کف سود بدون تضمین',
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
  conversionColumn.accessor('returnOnCommittedCapitalPercent', {
    header: 'بازده سرمایه درگیر',
    cell: (context) => (
      <strong className={context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
        {formatPercent(context.getValue())}
      </strong>
    ),
  }),
  conversionColumn.accessor('initialMargin', {
    header: 'وجه تضمین نقدی کل',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  conversionColumn.accessor('marginCashTopUp', {
    header: 'وجه نقد تکمیلی تضمین',
    cell: (context) => formatNumber(Math.round(context.getValue())),
  }),
  conversionColumn.accessor('capitalRequired', {
    header: 'کل سرمایه درگیر',
    cell: (context) => <strong>{formatNumber(Math.round(context.getValue()))}</strong>,
  }),
  conversionColumn.accessor('profitPerContract', {
    header: 'حداقل سود هر Call',
    cell: (context) => (
      <strong className={context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
        {formatNumber(Math.round(context.getValue()))}
      </strong>
    ),
  }),
  conversionColumn.accessor('profit', {
    header: 'حداقل سود کل',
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
  conversionColumn.accessor('maximumExtraPutProfit', {
    header: 'حداکثر سود اضافه Put',
    cell: (context) => <strong className="text-violet-700">{formatNumber(Math.round(context.getValue()))}</strong>,
  }),
  conversionColumn.accessor('maximumProfit', {
    header: 'حداکثر سود کل',
    cell: (context) => <strong className={context.getValue() >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{formatNumber(Math.round(context.getValue()))}</strong>,
  }),
  conversionColumn.accessor('callContracts', {
    header: 'تعداد Call',
    cell: (context) => formatNumber(context.getValue()),
  }),
  conversionColumn.accessor('putContracts', {
    header: 'تعداد Put',
    cell: (context) => formatNumber(context.getValue()),
  }),
  conversionColumn.accessor('coveredUnderlyingUnits', {
    header: 'سهم لازم برای پوشش',
    cell: (context) => formatNumber(context.getValue()),
  }),
  conversionColumn.accessor('extraPutEntryCost', {
    header: 'هزینه ورود Put مازاد',
    cell: (context) => formatNumber(Math.round(context.getValue())),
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

const conversionBudgetColumns = conversionColumn.columns([
  conversionColumn.accessor('budgetContracts', {
    header: 'تعداد بسته با نسبت فعلی',
    cell: (context) => context.getValue() == null ? '—' : <strong>{formatNumber(context.getValue()!)}</strong>,
  }),
  conversionColumn.accessor('budgetCallContracts', {
    header: 'Call با بودجه',
    cell: (context) => context.getValue() == null ? '—' : <strong>{formatNumber(context.getValue()!)}</strong>,
  }),
  conversionColumn.accessor('budgetPutContracts', {
    header: 'Put با بودجه',
    cell: (context) => context.getValue() == null ? '—' : <strong>{formatNumber(context.getValue()!)}</strong>,
  }),
  conversionColumn.accessor('budgetTotalInvestment', {
    header: 'کل مبلغ سرمایه‌گذاری',
    cell: (context) => context.getValue() == null ? '—' : <strong>{formatNumber(context.getValue()!)} ریال</strong>,
  }),
  conversionColumn.accessor('budgetRemaining', {
    header: 'مانده مبلغ',
    cell: (context) => context.getValue() == null ? '—' : formatNumber(context.getValue()!),
  }),
]);

const allCoveredCallColumns = coveredCallColumn.columns([
  ...coveredCallColumns,
  coveredCallColumn.accessor('underlyingMarketAsk', {
    header: 'قیمت Ask دارایی پایه',
    cell: (context) => formatNumber(context.getValue()),
  }),
]);
const coveredCallOwnedColumns = coveredCallColumns.filter((column) => column !== coveredCallCapitalColumn);
const allCoveredCallOwnedColumns = allCoveredCallColumns.filter((column) => column !== coveredCallCapitalColumn);
const keepStockHiddenColumns = new Set(['breakEven', 'maxReturnPercent', 'ytmPercent', 'collateralCapital', 'collateralInterest']);

function coveredCallDisplayColumns(ownsStock: boolean, keepStock: boolean, allSymbols = false) {
  const columns = allSymbols
    ? ownsStock ? allCoveredCallOwnedColumns : allCoveredCallColumns
    : ownsStock ? coveredCallOwnedColumns : coveredCallColumns;
  return keepStock
    ? columns.filter((column) => !('accessorKey' in column && keepStockHiddenColumns.has(String(column.accessorKey))))
    : columns;
}

const allConversionColumns = conversionColumn.columns([
  ...conversionColumns,
  conversionColumn.accessor('underlyingMarketAsk', {
    header: 'قیمت Ask دارایی پایه',
    cell: (context) => formatNumber(context.getValue()),
  }),
]);

export default function Home() {
  const [onlyActive, setOnlyActive] = useState(false);
  const [allSymbols, setAllSymbols] = useState(false);
  const [keepCoveredCallStock, setKeepCoveredCallStock] = useState(false);
  const [bullCallRiskBudget, setBullCallRiskBudget] = useState('');
  const [conversionInvestmentBudget, setConversionInvestmentBudget] = useState('');
  const [view, setView] = useState<View>('chain');
  const [chainChartId, setChainChartId] = useState<string | null>(null);
  const [optionsHealthy, setOptionsHealthy] = useState(false);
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
        setOptionsHealthy(false);
        setWarnings([
          ...(payload.meta.warnings ?? []),
          `داده ${selectedSymbol} در این نوبت ناقص بود؛ آخرین داده سالم حفظ شد.`,
        ]);
        return;
      }

      hasOptionsData.current = true;
      setOptionsHealthy((payload.meta.warnings ?? []).length === 0);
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
      setOptionsHealthy(false);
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
    void loadData(false, hasOptionsData.current);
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
      const response = await fetchDeduped(
        `/api/underlying-quote?insCode=${underlyingInsCode}`,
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
    if (!underlyingInsCode || view === 'strategies' || view === 'positions')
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
  const chainFilters = useTableColumnFilters(chainFilterColumns(liveUnderlyingPrice));
  const filteredPairs = pairs.filter(chainFilters.matches);
  const chartOption = activeRows.find((row) => row.id === chainChartId);
  const closestStrike = pairs.reduce<number | null>((closest, pair) => {
    if (!liveUnderlyingPrice) return null;
    if (closest === null) return pair.strikePrice;
    return Math.abs(pair.strikePrice - liveUnderlyingPrice) <
      Math.abs(closest - liveUnderlyingPrice)
      ? pair.strikePrice
      : closest;
  }, null);

  function chooseUnderlying(symbol: string) {
    selectedUnderlyingRef.current = symbol;
    setSelectedUnderlying(symbol);
    setSelectedMaturity(firstMaturity(rows, symbol));
  }

  return (
    <OnlyActiveContext.Provider value={onlyActive}>
    <StrategyCollateralProvider>
    <main className="min-h-screen bg-background text-foreground" dir="rtl">
      <header className="app-header">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="brand-mark" aria-hidden="true">
              <TrendingUp className="size-5" />
            </div>
            <h1 className="text-base font-black tracking-tight sm:text-lg">
              دیده‌بان آپشن
            </h1>
          </div>

          <nav
            className="order-3 flex w-full items-center overflow-x-auto rounded-xl bg-slate-100 p-1 sm:order-none sm:w-auto"
            aria-label="بخش‌های برنامه"
          >
            <button
              type="button"
              className={`nav-item ${view === 'positions' ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('positions')}
            >
              <BriefcaseBusiness className="size-4" /> موقعیت‌های من
            </button>
            <button
              type="button"
              className={`nav-item ${view === 'chain' ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('chain')}
            >
              <Layers3 className="size-4" /> زنجیره آپشن
            </button>
            <button
              type="button"
              className={`nav-item ${view === 'strategies' || view === 'hedged-bull-call-spread' || view === 'protective-put' || isStrategyView(view) ? 'nav-item-active' : 'text-muted-foreground'}`}
              onClick={() => setView('strategies')}
            >
              <Puzzle className="size-4" /> استراتژی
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
                if (view !== 'strategies')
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

      {(isStrategyView(view) || view === 'hedged-bull-call-spread' || view === 'protective-put') && (
        <fieldset className="flex flex-wrap gap-2 border-0 px-3 pt-5 sm:px-5" aria-label="فیلترهای نمایش استراتژی">
          <StrategyToggle label="نمایش فقط فعال‌ها" checked={onlyActive} onChange={setOnlyActive} />
          {view !== 'protective-put' && <StrategyToggle label="همه نمادها در یک لیست" checked={allSymbols} onChange={setAllSymbols} />}
          {view === 'covered-call' && <StrategyToggle label="سهمو دارم و میخوام نگه دارم" checked={keepCoveredCallStock} onChange={setKeepCoveredCallStock} />}
        </fieldset>
      )}
      {view === 'positions' ? (
        <PositionsMonitor rows={rows} fetchedAt={updatedAt} sourceHealthy={optionsHealthy} />
      ) : view === 'chain' ? (
        <section className="mx-auto w-full px-3 py-5 sm:px-4 sm:py-7 xl:px-5">
          {chartOption && (
            <ChainOptionChart
              key={chartOption.id}
              option={chartOption}
              spot={liveUnderlyingPrice}
              assetKind={activeBook?.assetKind}
              onClose={() => setChainChartId(null)}
            />
          )}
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

          <div className="mt-5 flex items-center gap-2 text-xs font-bold text-emerald-700">
            <Activity className="size-4" /> زنجیره قراردادها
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
                  {formatJalaliMaturity(item.gregorian, item.jalali)}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>

          <div className="chain-panel">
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
                className="table-scroll chain-table-scroll max-h-[76vh]"
              >
                <Table className="chain-table min-w-[2100px] text-sm" dir="ltr">
                  <TableHeader className="chain-table-head">
                    <TableRow className="chain-group-head hover:bg-transparent">
                      <TableHead
                        colSpan={9}
                        className="h-11 border-b border-amber-200 bg-amber-50/95 text-center text-amber-800"
                      >
                        اختیار فروش{' '}
                        <span className="font-normal opacity-60">PUT</span>
                      </TableHead>
                      <TableHead
                        rowSpan={2}
                        className="strike-head w-28 min-w-28 text-center"
                      >
                        <div>قیمت اعمال</div>
                        {chainFilters.input('strikePrice')}
                      </TableHead>
                      <TableHead
                        colSpan={9}
                        className="h-11 border-b border-blue-200 bg-blue-50/95 text-center text-blue-800"
                      >
                        اختیار خرید{' '}
                        <span className="font-normal opacity-60">CALL</span>
                      </TableHead>
                    </TableRow>
                    <TableRow className="chain-columns hover:bg-transparent">
                      <ChainHead>چارت</ChainHead>
                      {Object.entries(chainFilterLabels).map(([field, label]) => (
                        <ChainHead key={`put.${field}`}><div>{label}</div>{chainFilters.input(`put.${field}`)}</ChainHead>
                      ))}
                      {(['openInterest', 'volume', 'bid', 'bidRatio', 'ask', 'askRatio', 'lastPrice', 'ticker'] as const).map((field) => (
                        <ChainHead key={`call.${field}`}><div>{chainFilterLabels[field]}</div>{chainFilters.input(`call.${field}`)}</ChainHead>
                      ))}
                      <ChainHead>چارت</ChainHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPairs.length === 0 && <TableRow><TableCell colSpan={19} className="p-6 text-center">نتیجه‌ای مطابق فیلتر ستون‌ها پیدا نشد.</TableCell></TableRow>}
                    {filteredPairs.map((pair) => {
                      const isAtm = pair.strikePrice === closestStrike;
                      const callItm = liveUnderlyingPrice > pair.strikePrice;
                      const putItm = liveUnderlyingPrice < pair.strikePrice;
                      return (
                        <TableRow
                          key={pair.strikePrice}
                          className={`chain-row ${isAtm ? 'atm-row' : ''}`}
                        >
                          <ChainChartCell option={pair.put} className={putItm ? 'put-itm' : ''} onOpen={setChainChartId} />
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
                          <QuoteRatioCell value={pair.put?.bid} underlyingPrice={liveUnderlyingPrice} tone="bid" className={putItm ? 'put-itm' : ''} />
                          <QuoteCell
                            value={pair.put?.ask}
                            volume={pair.put?.askVolume}
                            tone="ask"
                            className={putItm ? 'put-itm' : ''}
                          />
                          <QuoteRatioCell value={pair.put?.ask} underlyingPrice={liveUnderlyingPrice} tone="ask" className={putItm ? 'put-itm' : ''} />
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
                          <QuoteRatioCell value={pair.call?.bid} underlyingPrice={liveUnderlyingPrice} tone="bid" className={callItm ? 'call-itm' : ''} />
                          <QuoteCell
                            value={pair.call?.ask}
                            volume={pair.call?.askVolume}
                            tone="ask"
                            className={callItm ? 'call-itm' : ''}
                          />
                          <QuoteRatioCell value={pair.call?.ask} underlyingPrice={liveUnderlyingPrice} tone="ask" className={callItm ? 'call-itm' : ''} />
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
                          <ChainChartCell option={pair.call} className={callItm ? 'call-itm' : ''} onOpen={setChainChartId} />
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
            {!error && !loading && pairs.length > 0 && (
              <div className="chain-bottom-controls">
                <TableHorizontalControls targetId="chain-table-scroll" />
              </div>
            )}
          </div>
        </section>
      ) : view === 'strategies' ? (
        <StrategiesView
          onOpenCoveredCall={() => setView('covered-call')}
          onOpenBullCallSpread={() => setView('bull-call-spread')}
          onOpenHedgedBullCallSpread={() => setView('hedged-bull-call-spread')}
          onOpenConversion={() => setView('conversion')}
          onOpenProtectivePut={() => setView('protective-put')}
        />
      ) : isStrategyView(view) && allSymbols ? (
        <AllStrategyOpportunities
          key={view}
          rows={rows}
          strategy={view}
          keepStock={view === 'covered-call' && keepCoveredCallStock}
          onlyActive={onlyActive}
          riskBudget={view === 'bull-call-spread' ? bullCallRiskBudget : undefined}
          onRiskBudgetChange={view === 'bull-call-spread' ? setBullCallRiskBudget : undefined}
          investmentBudget={view === 'conversion' ? conversionInvestmentBudget : undefined}
          onInvestmentBudgetChange={view === 'conversion' ? setConversionInvestmentBudget : undefined}
          onBack={() => setView('strategies')}
          renderResults={(results) => <AllSymbolsStrategyTable strategy={view} riskBudget={bullCallRiskBudget} investmentBudget={conversionInvestmentBudget} keepStock={keepCoveredCallStock} {...results} />}
        />
      ) : view === 'covered-call' ? (
        <CoveredCallView
          rows={rows}
          keepStock={keepCoveredCallStock}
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
      ) : view === 'protective-put' ? (
        <ProtectivePut
          rows={rows}
          selectedUnderlying={selectedUnderlying}
          underlyings={underlyings}
          onUnderlyingChange={chooseUnderlying}
          onBack={() => setView('strategies')}
          activeBook={activeBook}
          loading={loading}
          onlyActive={onlyActive}
        />
      ) : view === 'hedged-bull-call-spread' ? (
        <MarkableHedgedBullCallSpread
          allSymbols={allSymbols}
          rows={rows}
          selectedUnderlying={selectedUnderlying}
          selectedMaturity={selectedMaturity}
          underlyings={underlyings}
          onUnderlyingChange={chooseUnderlying}
          onMaturityChange={setSelectedMaturity}
          onBack={() => setView('strategies')}
          activeBook={activeBook}
          onlyActive={onlyActive}
          loading={loading}
          error={error || (!allSymbols && !activeBook ? bookError : '')}
          onRetry={() => { void loadData(true); void loadUnderlyingQuote(); }}
        />
      ) : view === 'bull-call-spread' ? (
        <BullCallSpreadView
          riskBudgetInput={bullCallRiskBudget}
          onRiskBudgetChange={setBullCallRiskBudget}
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
          investmentBudgetInput={conversionInvestmentBudget}
          onInvestmentBudgetChange={setConversionInvestmentBudget}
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
      ) : null}
    </main>
    </StrategyCollateralProvider>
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

function StrategyTableHeader<T extends RowData>({ table, layout, marked = false, onSort }: {
  table: ReactTable<typeof coveredCallFeatures, T>;
  layout: ReturnType<typeof useColumnLayout>;
  marked?: boolean;
  onSort?: () => void;
}) {
  return (
    <TableHeader className={`strategy-table-head ${marked ? 'marked-table-head' : ''}`}>
      {table.getHeaderGroups().map((group) => (
        <TableRow key={group.id} className="hover:bg-transparent">
          {layout.sort(group.headers).map((header) => {
            const { column } = header;
            const direction = column.getIsSorted();
            const canSort = column.id !== 'marked' && column.id !== 'showChart' && column.getCanSort();
            const label = typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id;
            const currentFilter = column.getFilterValue() as ColumnFilter | undefined;
            const filterKind = canSort ? columnFilterKind(table.getCoreRowModel().rows, column.id, currentFilter) : undefined;
            return (
              <TableHead
                key={header.id}
                data-column={column.id}
                {...layout.headerProps(column.id)}
                aria-sort={direction && column.getSortIndex() === 0
                  ? direction === 'asc' ? 'ascending' : 'descending'
                  : undefined}
                className={`h-11 px-2 text-center ${column.id === 'marked' ? 'mark-sticky-head' : ''}`}
              >
                {header.isPlaceholder ? null : canSort ? (
                  <StrategySortControls
                    label={label}
                    direction={direction}
                    filterKind={filterKind}
                    onSort={() => {
                      onSort?.();
                      column.toggleSorting(undefined, false);
                    }}
                    filterValue={currentFilter}
                    onFilter={filterKind ? (value) => { onSort?.(); column.setFilterValue(value); } : undefined}
                  >
                    <table.FlexRender header={header} />
                  </StrategySortControls>
                ) : <table.FlexRender header={header} />}
              </TableHead>
            );
          })}
        </TableRow>
      ))}
    </TableHeader>
  );
}

function StrategyTableSummary<T extends RowData>({ table }: { table: ReactTable<typeof coveredCallFeatures, T> }) {
  const filters = table.getAllLeafColumns().flatMap((column) => {
    const value = column.getFilterValue() as ColumnFilter | undefined;
    return value ? [{ id: column.id, label: String(column.columnDef.header ?? column.id), value, clear: () => column.setFilterValue(undefined) }] : [];
  });
  return <StrategyFilterSummary filters={filters} count={table.getRowModel().rows.length} />;
}

const defaultAllSymbolsSorting: SortingState = [{ id: 'ytmPercent', desc: true }];
const noDefaultSorting: SortingState = [];

function AllSymbolsTable<T extends { id: string; activeTrading: boolean; marked: boolean }>({
  columns, data, layoutKey, page, setPage, tableClassName = '', defaultSorting = defaultAllSymbolsSorting, onSelectRow,
}: {
  columns: ColumnDef<typeof coveredCallFeatures, T>[];
  data: T[];
  layoutKey: string;
  page: number;
  setPage: (page: number) => void;
  tableClassName?: string;
  defaultSorting?: SortingState;
  onSelectRow?: (row: T) => void;
}) {
  const [selectedSorting, setSelectedSorting] = useState<SortingState | null>(null);
  const table = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns,
    data,
    getRowId: (row) => row.id,
    state: { sorting: selectedSorting ?? defaultSorting },
    onSortingChange: (update) => setSelectedSorting((current) =>
      typeof update === 'function' ? update(current ?? defaultSorting) : update,
    ),
  });
  const layout = useColumnLayout(layoutKey, table.getAllLeafColumns().map((column) => column.id));
  const sortedRows = table.getRowModel().rows;
  const pinnedRows = sortedRows.filter((row) => row.original.marked);
  const rows = sortedRows.filter((row) => !row.original.marked);
  const pageSize = 100;
  const pageCount = Math.ceil(rows.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const pageStart = currentPage * pageSize;
  const pageRows = rows.slice(pageStart, pageStart + pageSize);
  return <>
    <StrategyTableSummary table={table} />
    <Table className={`strategy-fit-table ${tableClassName}`}>
      <StrategyTableHeader table={table} layout={layout} onSort={() => setPage(0)} />
      <TableBody>
        {[...pinnedRows, ...pageRows].map((row) => (
          <TableRow key={row.id} className={`${row.original.marked ? 'marked-table-row' : ''} ${row.original.activeTrading ? '' : 'inactive-strategy-row'} ${onSelectRow ? 'cursor-pointer' : ''}`}
            tabIndex={onSelectRow ? 0 : undefined}
            onClick={onSelectRow ? (event) => { if (!(event.target as HTMLElement).closest('button, a')) onSelectRow(row.original); } : undefined}
            onKeyDown={onSelectRow ? (event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onSelectRow(row.original); } : undefined}>
            {layout.sort(row.getAllCells()).map((cell) => (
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
    {pageCount > 1 && (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs">
        <span>ردیف {formatNumber(pageStart + 1)} تا {formatNumber(pageStart + pageRows.length)} از {formatNumber(rows.length)}</span>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>صفحه قبل</Button>
          <span>{formatNumber(currentPage + 1)} از {formatNumber(pageCount)}</span>
          <Button variant="outline" size="sm" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)}>صفحه بعد</Button>
        </div>
      </div>
    )}
  </>;
}

function AllSymbolsStrategyTable({ strategy, items, filteredItems, hasExistingPosition, ownedUnderlyingCostBasis, page, setPage, showChart, selectBullCall, riskBudget, investmentBudget, keepStock }: AllSymbolsResults & { strategy: FinancialStrategy; riskBudget: string; investmentBudget: string; keepStock: boolean }) {
  const { storageKey, layoutKey, strategyLabel } = {
    'covered-call': { storageKey: COVERED_CALL_MARKS_KEY, layoutKey: 'option-finder:columns:covered-call', strategyLabel: 'Covered Call' },
    'bull-call-spread': { storageKey: BULL_CALL_MARKS_KEY, layoutKey: 'option-finder:columns:bull-call', strategyLabel: 'Bull Call Spread' },
    conversion: { storageKey: CONVERSION_MARKS_KEY, layoutKey: 'option-finder:columns:conversion', strategyLabel: 'Conversion' },
  }[strategy];
  const { markedIds, toggleMarked } = usePersistedMarks(storageKey);
  const pagination = { layoutKey, page, setPage };
  const opportunityId = ({ primary, secondary }: StrategyOpportunity) =>
    secondary ? `${primary.id}-${secondary.id}` : primary.id;
  const visibleItems = [
    ...items.filter((item) => markedIds.has(opportunityId(item))),
    ...filteredItems.filter((item) => !markedIds.has(opportunityId(item))),
  ];

  function commonRow(item: StrategyOpportunity) {
    const { primary, secondary, result } = item;
    const id = opportunityId(item);
    const breakEven = financialNumber(strategy === 'conversion' ? result.totalNetInvestment ?? result.netInvestment : result.breakEven);
    const maxReturnPercent = financialNumber(strategy === 'conversion' ? result.returnOnCommittedCapitalPercent ?? result.returnPercent : result.maxReturnPercent);
    const ytmPercent = financialNumber(strategy === 'conversion' ? result.ytmOnCommittedCapitalPercent ?? result.ytmPercent : result.ytmPercent);
    const hedgePercent = financialNumber(result.hedgePercent);
    const distanceToMaxProfitPercent = financialNumber(result.distanceToMaxProfitPercent);
    const maxLoss = financialNumber(result.maxLoss);
    const riskReward = financialNumber(result.riskReward);
    return {
      id, breakEven, maxReturnPercent, ytmPercent, hedgePercent, distanceToMaxProfitPercent,
      capitalRequired: financialNumber(result.capitalRequired),
      collateralCapital: result.collateral?.capital ?? 0,
      collateralInterest: result.collateral?.interest ?? 0,
      maxLoss, riskReward, activeTrading: result.activeTrading, inactiveReasons: result.inactiveReasons,
      executableVolume: result.executableVolume, marked: markedIds.has(id),
      showChart: () => showChart(item),
      toggleMarked: () => toggleMarked(id, {
        id, strategy, strategyLabel, underlying: item.symbol, maturity: item.expiry,
        maturityGregorian: primary.maturity, daysToMaturity: item.days,
        primaryTicker: primary.ticker, secondaryTicker: secondary?.ticker,
        primaryStrike: primary.strikePrice, secondaryStrike: secondary?.strikePrice,
        activeTrading: result.activeTrading, executableVolume: result.executableVolume,
        breakEven, maxReturnPercent, ytmPercent, hedgePercent, distanceToMaxProfitPercent,
        maxLoss: strategy === 'bull-call-spread' ? maxLoss : undefined,
        riskReward: strategy === 'bull-call-spread' ? riskReward : undefined,
        hasExistingUnderlying: hasExistingPosition, capturedAt: new Date().toISOString(),
      }),
    };
  }

  if (strategy === 'covered-call') {
    const data: CoveredCallItem[] = visibleItems.map((item) => ({
      ...commonRow(item), ticker: item.primary.ticker,
      moneyness: getCallMoneyness(item.spot, item.primary.strikePrice),
      underlyingMarketAsk: item.underlyingMarketAsk,
      strikePrice: item.primary.strikePrice, bid: item.primary.bid, bidVolume: item.primary.bidVolume,
      contractSize: item.primary.contractSize,
    }));
    return <AllSymbolsTable
      {...pagination}
      columns={coveredCallDisplayColumns(hasExistingPosition, keepStock, true)}
      data={data}
      defaultSorting={keepStock ? noDefaultSorting : defaultAllSymbolsSorting}
    />;
  }
  if (strategy === 'bull-call-spread') {
    const budget = Number(riskBudget);
    const canSize = riskBudget !== '' && Number.isSafeInteger(budget) && budget > 0;
    const data: BullCallSpreadItem[] = visibleItems.flatMap((item) => {
      const { primary: long, secondary: short, spot } = item;
      const sizing = short && canSize && item.assetKind && item.assetKind !== 'commodity-etf' && item.result.activeTrading
        ? sizeBullCallByMaxLoss(long, short, budget, item.assetKind, item.result.collateral) : null;
      return short ? [{
        ...commonRow(item), longTicker: long.ticker, shortTicker: short.ticker,
        longMoneyness: getCallMoneyness(spot, long.strikePrice), shortMoneyness: getCallMoneyness(spot, short.strikePrice),
        longStrike: long.strikePrice, shortStrike: short.strikePrice, longAsk: long.ask, shortBid: short.bid,
        daysToMaturity: item.days,
        sizedContracts: sizing?.quantity ?? null,
        sizedMaxLoss: sizing?.quantity ? sizing.maxLoss : null,
        sizedMaxProfit: sizing?.quantity ? sizing.maxProfit : null,
      }] : [];
    });
    const columns = [...bullCallDaysColumns, ...bullCallColumns, ...(canSize ? bullCallSizingColumns : [])];
    return <AllSymbolsTable {...pagination} columns={columns} tableClassName={canSize ? 'bull-sized-table' : ''} data={data} onSelectRow={(row) => selectBullCall(row.id)} />;
  }
  const budget = Number(investmentBudget);
  const budgetActive = investmentBudget !== '' && Number.isSafeInteger(budget) && budget > 0;
  const data: ConversionItem[] = visibleItems.flatMap((item) => {
    const { primary: call, secondary: put, result } = item;
    const sizing = put && budgetActive && item.assetKind && item.assetKind !== 'commodity-etf' && result.activeTrading
      ? sizeConversionByInvestment({ call, put, underlyingPrice: financialNumber(result.underlyingReferencePrice),
        assetKind: item.assetKind, executableVolume: result.executableVolume, budget,
        initialMarginPerContract: (result.collateral?.capital ?? 0) / Math.max(1, result.callContracts ?? 1),
        underlyingCostBasis: ownedUnderlyingCostBasis ?? (hasExistingPosition ? financialNumber(result.underlyingReferencePrice) : undefined),
        callContracts: result.callContracts ?? 1, putContracts: result.putContracts ?? 1 }) : null;
    return put ? [{
      ...commonRow(item), callOption: call, putOption: put, callTicker: call.ticker, putTicker: put.ticker, strikePrice: call.strikePrice,
      underlyingMarketAsk: item.underlyingMarketAsk,
      underlyingAsk: financialNumber(result.underlyingReferencePrice), callBid: call.bid, callBidVolume: call.bidVolume,
      putAsk: put.ask, putAskVolume: put.askVolume, netInvestment: financialNumber(result.totalNetInvestment ?? result.netInvestment),
      maturityProceeds: financialNumber(result.guaranteedMaturityProceeds ?? result.maturityProceeds), profit: financialNumber(result.minimumProfit ?? result.profit),
      returnPercent: financialNumber(result.returnPercent),
      initialMargin: financialNumber(result.initialMargin),
      marginCashTopUp: financialNumber(result.marginCashTopUp),
      capitalRequired: financialNumber(result.capitalRequired),
      profitPerContract: financialNumber(result.profitPerContract),
      returnOnCommittedCapitalPercent: financialNumber(result.returnOnCommittedCapitalPercent),
      callContracts: result.callContracts ?? 1,
      putContracts: result.putContracts ?? 1,
      coveredUnderlyingUnits: financialNumber(result.coveredUnderlyingUnits),
      extraPutContracts: result.extraPutContracts ?? 0,
      extraPutEntryCost: financialNumber(result.extraPutEntryCost),
      minimumProfit: financialNumber(result.minimumProfit ?? result.profit),
      maximumExtraPutProfit: financialNumber(result.maximumExtraPutProfit),
      maximumProfit: financialNumber(result.maximumProfit ?? result.profit),
      cashMarginRequired: result.cashMarginRequired === true,
      budgetContracts: sizing?.quantity ?? null,
      budgetCallContracts: sizing?.callQuantity ?? null,
      budgetPutContracts: sizing?.putQuantity ?? null,
      budgetTotalInvestment: sizing?.totalInvestment ?? null,
      budgetRemaining: sizing?.remainingBudget ?? null,
    }] : [];
  });
  return <AllSymbolsTable {...pagination} columns={budgetActive ? [...allConversionColumns, ...conversionBudgetColumns] : allConversionColumns} tableClassName={budgetActive ? 'conversion-budget-table' : ''} data={data} />;
}

function StrategiesView({
  onOpenCoveredCall,
  onOpenBullCallSpread,
  onOpenHedgedBullCallSpread,
  onOpenConversion,
  onOpenProtectivePut,
}: {
  onOpenCoveredCall: () => void;
  onOpenBullCallSpread: () => void;
  onOpenHedgedBullCallSpread: () => void;
  onOpenConversion: () => void;
  onOpenProtectivePut: () => void;
}) {
  const strategies = [
    {
      name: 'Covered Call',
      tone: 'emerald',
      payoff: 'M 10 61 L 92 22 V 27 H 154',
      onOpen: onOpenCoveredCall,
    },
    {
      name: 'Bull Call Spread',
      tone: 'blue',
      payoff: 'M 10 56 H 48 V 59 L 105 17 V 24 H 154',
      onOpen: onOpenBullCallSpread,
    },
    {
      name: 'Hedged Bull Call Spread',
      tone: 'amber',
      payoff: 'M 10 42 H 48 V 45 L 105 10 V 16 H 154',
      onOpen: onOpenHedgedBullCallSpread,
    },
    {
      name: 'Protective Put',
      tone: 'blue',
      payoff: 'M 10 52 H 58 L 154 10',
      onOpen: onOpenProtectivePut,
    },
    {
      name: 'Conversion',
      tone: 'violet',
      payoff: 'M 10 28 H 154',
      onOpen: onOpenConversion,
    },
  ];
  return (
    <section className="mx-auto max-w-[1320px] px-4 py-7 sm:px-6 sm:py-10">
      <h2 className="mb-5 text-2xl font-black tracking-tight sm:mb-6 sm:text-3xl">
        استراتژی‌های اختیار معامله
      </h2>

      <div className="strategy-grid">
        {strategies.map(({ name, tone, payoff, onOpen }) => (
          <button key={name} type="button" className="strategy-card" data-tone={tone} onClick={onOpen}>
            <span className="strategy-card-name" dir="ltr">{name}</span>
            <svg className="strategy-card-chart" viewBox="0 0 164 72" aria-hidden="true">
              <title>نمای شماتیک سود و زیان سررسید</title>
              <defs>
                <linearGradient id={`strategy-preview-${tone}`} x2="0" y2="1" x1="0" y1="0">
                  <stop stopColor="currentColor" stopOpacity=".22" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d="M 10 14 H 154 M 10 26 H 154 M 10 52 H 154 M 10 64 H 154 M 48 8 V 64 M 105 8 V 64" fill="none" stroke="currentColor" opacity=".10" />
              <path d={`${payoff} V 64 H 10 Z`} fill={`url(#strategy-preview-${tone})`} />
              <path d="M 10 40 H 154" fill="none" stroke="currentColor" strokeDasharray="3 3" opacity=".32" />
              <path d={payoff} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ))}
      </div>
    </section>
  );
}

function CoveredCallView({
  rows,
  keepStock,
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
  keepStock: boolean;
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
  const collateral = useStrategyCollateral('covered-call', keepStock);
  const { filter: collateralFilter, holding: collateralHolding } = collateral;
  const [chartConfig, setChartConfig] = useState<StrategyChartConfig | null>(
    null,
  );
  const [ownsUnderlying, setOwnsUnderlying] = useState(false);
  const hasExistingUnderlying = keepStock || ownsUnderlying;
  const [includeOwnedCostBasis, setIncludeOwnedCostBasis] = useState(false);
  const [ownedCostBasisInput, setOwnedCostBasisInput] = useState('');
  const [ownedShares, setOwnedShares] = useState('');
  const savedStock = collateralFilter.kind === 'stock' ? collateralHolding : undefined;
  const ownedCostBasis = Number(ownedCostBasisInput.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[٬,\s]/g, '').replace('٫', '.'));
  const manualOwnedCostBasis = !keepStock && hasExistingUnderlying && includeOwnedCostBasis ? ownedCostBasis : undefined;
  const needsOwnedCostBasis = !savedStock && manualOwnedCostBasis !== undefined
    && !(manualOwnedCostBasis > 0 && Number.isFinite(manualOwnedCostBasis));
  const { markedIds, toggleMarked } = usePersistedMarks(COVERED_CALL_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const underlyingLast = activeBook?.last || selectedRows[0]?.underlyingLast || 0;
  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0 || needsOwnedCostBasis)
      return null;
    if (savedStock && !holdingMatchesUnderlying(savedStock, selectedRows[0])) return null;
    const underlying: UnderlyingExecution = {
      ask: activeBook.ask,
      askVolume: activeBook.askVolume,
      spot: underlyingLast,
      assetKind: activeBook.assetKind,
      hasExistingPosition: Boolean(savedStock || hasExistingUnderlying),
      ownedCostBasis: savedStock?.unitCost ?? manualOwnedCostBasis,
      ownedUnderlyingUnits: savedStock?.available ?? (hasExistingUnderlying ? Number(ownedShares || 0) : undefined),
      buyBlockedReason: activeBook.buyBlockedReason,
    };
    return {
      strategy: 'covered-call' as const,
      options: selectedRows,
      maturityKey: selectedMaturity,
      underlying,
    };
  }, [
    activeBook,
    hasExistingUnderlying,
    manualOwnedCostBasis,
    savedStock,
    ownedShares,
    needsOwnedCostBasis,
    selectedMaturity,
    selectedRows,
    underlyingLast,
  ]);
  const {
    items: financialItems,
    loading: financialLoading,
    error: financialError,
  } = useFinancialAnalysis(financialRequest);
  const calculationUnderlyingPrice = financialItems[0]?.underlyingReferencePrice ?? undefined;
  const strategyData = useMemo<CoveredCallItem[]>(() => {
    const optionsById = new Map(
      selectedRows.map((option) => [option.id, option]),
    );
    return financialItems
      .flatMap((raw) => {
        const option = raw.optionId
          ? optionsById.get(raw.optionId)
          : undefined;
        if (!option) return [];
        const analysis = applyStrategyCollateral('covered-call', raw, option, undefined, collateralFilter, collateralHolding, underlyingLast, activeBook?.closingPrice);
        if (!analysis) return [];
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
            ticker: option.ticker,
            moneyness: getCallMoneyness(
              activeBook?.last || option.underlyingLast,
              option.strikePrice,
            ),
            strikePrice: option.strikePrice,
            bid: option.bid,
            bidVolume: option.bidVolume,
            contractSize: option.contractSize,
            executableVolume: analysis.executableVolume,
            capitalRequired: financialNumber(analysis.capitalRequired),
            collateralCapital: analysis.collateral?.capital ?? 0,
            collateralInterest: analysis.collateral?.interest ?? 0,
            breakEven,
            maxReturnPercent,
            ytmPercent,
            hedgePercent,
            distanceToMaxProfitPercent,
            showChart: () =>
              setChartConfig({
                kind: 'covered-call',
                shortExerciseCost: analysis.shortExerciseCost,
                title: `Covered Call · ${normalizePersian(option.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${formatJalaliMaturity(option.maturity, option.maturityJalali)}`,
                spotPrice: analysis.underlyingReferencePrice ?? underlyingLast,
                capitalRequired: financialNumber(analysis.capitalRequired) / (option.contractSize ?? 1),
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
                hasExistingUnderlying: Boolean(savedStock || hasExistingUnderlying),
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
    financialItems,
    collateralFilter,
    collateralHolding,
    hasExistingUnderlying,
    markedIds,
    savedStock,
    selectedRows,
    selectedUnderlying,
    toggleMarked,
    underlyingLast,
    activeBook?.closingPrice,
  ]);

  const ownsStock = Boolean(savedStock || hasExistingUnderlying);
  // Refresh the row models when a column used for filtering or sorting is hidden.
  const { columns, markedStrategyData, filteredStrategyData } = useMemo(() => ({
    columns: coveredCallDisplayColumns(ownsStock, keepStock),
    markedStrategyData: strategyData.filter((item) => item.marked),
    filteredStrategyData: strategyData.filter((item) => !item.marked && (!onlyActive || item.activeTrading)),
  }), [strategyData, onlyActive, ownsStock, keepStock]);
  const table = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns,
    data: filteredStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns,
    data: markedStrategyData,
  });
  const columnLayout = useColumnLayout(
    'option-finder:columns:covered-call',
    table.getAllLeafColumns().map((column) => column.id),
  );
  const activeCount = strategyData.filter((item) => item.activeTrading).length;

  return (
    <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7">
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
        <h2 className="flex-1 text-2xl font-black tracking-tight">Covered Call</h2>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">
            آخرین معامله {normalizePersian(selectedUnderlying)}
          </p>
          <p className="mt-1 text-2xl font-black">
            {formatNumber(activeBook?.last)}
          </p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">
            {manualOwnedCostBasis !== undefined ? 'بهای تمام‌شدهٔ هر سهم' : 'قیمت مبنای محاسبه'}:{' '}
            {formatNumber(needsOwnedCostBasis ? calculationUnderlyingPrice : manualOwnedCostBasis ?? calculationUnderlyingPrice)} · زمان بازار{' '}
            {formatMarketTime(activeBook?.marketTime)}
          </p>
        </div>
      </div>

      {!keepStock && !savedStock && <button
        type="button"
        className={`existing-underlying-toggle ${hasExistingUnderlying ? 'existing-underlying-toggle-active' : ''}`}
        aria-pressed={hasExistingUnderlying}
        onClick={() => setOwnsUnderlying((current) => !current)}
      >
        <span className="existing-underlying-check" aria-hidden="true">
          {hasExistingUnderlying ? '✓' : ''}
        </span>
        <span>
          <strong>دارایی پایه را از قبل دارم</strong>
        </span>
      </button>}

      {!keepStock && <div className="mt-3"><StrategyCollateralControls strategy="covered-call" state={collateral} underlying={selectedUnderlying} onChange={() => setChartConfig(null)} /></div>}
      {!savedStock && hasExistingUnderlying && <div className="mt-3 w-56 max-w-full rounded-xl border border-border bg-card px-4 py-3">
        <StrategyFilterInput groupedInteger label="تعداد سهم آزاد" value={ownedShares} onChange={setOwnedShares} />
        {!keepStock && <>
          <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={includeOwnedCostBasis} onChange={(event) => setIncludeOwnedCostBasis(event.target.checked)} />افزودن بهای تمام‌شده</label>
          {includeOwnedCostBasis && <label htmlFor="covered-call-owned-cost-basis" className="mt-3 block text-xs font-bold">بهای تمام‌شدهٔ هر سهم با احتساب کارمزد خرید (ریال)
            <Input id="covered-call-owned-cost-basis" className="mt-1.5 max-w-72" dir="ltr" inputMode="decimal" value={ownedCostBasisInput} onChange={(event) => setOwnedCostBasisInput(event.target.value)} placeholder="مثلاً ۱۰٬۰۰۰" />
          </label>}
          {needsOwnedCostBasis && <p className="mt-2 text-xs text-amber-500">برای محاسبهٔ سود و زیان، بهای تمام‌شدهٔ مثبت هر سهم را وارد کن.</p>}
        </>}
      </div>}

      <div className="mt-4 grid gap-3 lg:grid-cols-[240px_1fr_170px_auto] lg:items-end">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted-foreground">
              نماد
            </p>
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
            سررسید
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
                  {formatJalaliMaturity(item.gregorian, item.jalali)}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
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

      {bookError && !hasExistingUnderlying && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {bookError}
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
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="covered-call-marked-table-scroll" />
          <StrategyTableSummary table={markedTable} />
          <div
            id="covered-call-marked-table-scroll"
            className="table-scroll max-h-[42vh]"
          >
            <Table className="strategy-fit-table">
              <StrategyTableHeader table={markedTable} layout={columnLayout} marked />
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
                    {columnLayout.sort(row.getAllCells()).map((cell) => (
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
        <StrategyTableSummary table={table} />
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          <div
            id="covered-call-table-scroll"
            className="table-scroll max-h-[66vh]"
          >
            <Table className="strategy-fit-table">
              <StrategyTableHeader table={table} layout={columnLayout} />
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className={
                      row.original.activeTrading ? '' : 'inactive-strategy-row'
                    }
                  >
                    {columnLayout.sort(row.getAllCells()).map((cell) => (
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
      </div>
    </section>
  );
}

function BullCallSpreadView({
  riskBudgetInput,
  onRiskBudgetChange,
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
  riskBudgetInput: string;
  onRiskBudgetChange: (value: string) => void;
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
  const collateral = useStrategyCollateral('bull-call-spread');
  const { filter: collateralFilter, holding: collateralHolding } = collateral;
  const strategyKey = 'bull-call-spread' as const;
  const strategyLabel = 'Bull Call Spread';
  const [chartCombinationId, setChartCombinationId] = useState<string | null>(
    null,
  );
  const [sizingId, setSizingId] = useState<string | null>(null);
  const { markedIds, toggleMarked } = usePersistedMarks(BULL_CALL_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );

  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0)
      return null;
    const spot = activeBook?.last || selectedRows[0]?.underlyingLast || 0;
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
    };
  }, [
    activeBook,
    selectedMaturity,
    selectedRows,
    strategyKey,
  ]);
  const {
    items: financialItems,
    loading: financialLoading,
    error: financialError,
  } = useFinancialAnalysis(financialRequest);
  const strategyData = useMemo<(BullCallSpreadItem & { chartConfig: StrategyChartConfig })[]>(() => {
    const optionsById = new Map(
      selectedRows.map((option) => [option.id, option]),
    );
    const spot = activeBook?.last || selectedRows[0]?.underlyingLast || 0;
    const combinations = financialItems.flatMap((raw) => {
      const longCall = raw.longOptionId
        ? optionsById.get(raw.longOptionId)
        : undefined;
      const shortCall = raw.shortOptionId
        ? optionsById.get(raw.shortOptionId)
        : undefined;
      if (!longCall || !shortCall) return [];
      const analysis = applyStrategyCollateral('bull-call-spread', raw, longCall, shortCall, collateralFilter, collateralHolding, spot, activeBook?.closingPrice);
      if (!analysis) return [];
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
          longOption: longCall,
          shortOption: shortCall,
          activeTrading: analysis.activeTrading,
          inactiveReasons: analysis.inactiveReasons,
          longTicker: longCall.ticker,
          longMoneyness: getCallMoneyness(spot, longCall.strikePrice),
          shortTicker: shortCall.ticker,
          shortMoneyness: getCallMoneyness(spot, shortCall.strikePrice),
          longStrike: longCall.strikePrice,
          shortStrike: shortCall.strikePrice,
          longAsk: longCall.ask,
          shortBid: shortCall.bid,
          daysToMaturity: longCall.daysToMaturity,
          executableVolume: analysis.executableVolume,
          capitalRequired: financialNumber(analysis.capitalRequired),
          collateralCapital: analysis.collateral?.capital ?? 0,
          collateralInterest: analysis.collateral?.interest ?? 0,
          collateral: analysis.collateral,
          breakEven,
          maxReturnPercent,
          maxLoss,
          ytmPercent,
          hedgePercent,
          distanceToMaxProfitPercent,
          riskReward,
          chartConfig: {
            kind: 'bull-call-spread' as const,
            entryCost: financialNumber(analysis.entryCost),
            longExerciseCost: analysis.longExerciseCost,
            shortExerciseCost: analysis.shortExerciseCost,
            title: `${strategyLabel} · ${normalizePersian(longCall.ticker)} / ${normalizePersian(shortCall.ticker)}`,
            subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${longCall.maturityJalali || longCall.maturity}`,
            spotPrice: spot,
            capitalRequired: financialNumber(analysis.capitalRequired) / (longCall.contractSize ?? 1),
            collateralInterest: (analysis.collateral?.interest ?? 0) / (longCall.contractSize ?? 1),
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
    collateralFilter,
    collateralHolding,
    markedIds,
    selectedRows,
    selectedUnderlying,
    strategyKey,
    strategyLabel,
    toggleMarked,
  ]);

  const riskBudget = Number(riskBudgetInput);
  const canSize = riskBudgetInput !== '' && Number.isSafeInteger(riskBudget) && riskBudget > 0;
  const sizedStrategyData = useMemo(() => strategyData.map((item) => {
    const sizing = canSize && item.activeTrading && item.longOption && item.shortOption && activeBook && activeBook.assetKind !== 'commodity-etf'
      ? sizeBullCallByMaxLoss(item.longOption, item.shortOption, riskBudget, activeBook.assetKind, item.collateral) : null;
    return {
      ...item,
      sizedContracts: sizing?.quantity ?? null,
      sizedMaxLoss: sizing?.quantity ? sizing.maxLoss : null,
      sizedMaxProfit: sizing?.quantity ? sizing.maxProfit : null,
    };
  }), [strategyData, canSize, riskBudget, activeBook]);
  const markedStrategyData = useMemo(
    () => sizedStrategyData.filter((item) => item.marked),
    [sizedStrategyData],
  );
  const filteredStrategyData = useMemo(
    () =>
      sizedStrategyData.filter(
        (item) =>
          !item.marked && (!onlyActive || item.activeTrading),
      ),
    [sizedStrategyData, onlyActive],
  );
  const visibleColumns = canSize ? [...bullCallColumns, ...bullCallSizingColumns] : bullCallColumns;
  const table = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns: visibleColumns,
    data: filteredStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns: visibleColumns,
    data: markedStrategyData,
  });
  const columnLayout = useColumnLayout(
    'option-finder:columns:bull-call',
    table.getAllLeafColumns().map((column) => column.id),
  );
  const activeCount = strategyData.filter((item) => item.activeTrading).length;
  const chartConfig = chartCombinationId
    ? (strategyData.find((item) => item.id === chartCombinationId)
        ?.chartConfig ?? null)
    : null;
  const sizingItem = sizingId ? strategyData.find((item) => item.id === sizingId) : undefined;
  const sizing = sizingItem?.longOption && sizingItem.shortOption && activeBook && activeBook.assetKind !== 'commodity-etf' && canSize
    ? sizeBullCallByMaxLoss(sizingItem.longOption, sizingItem.shortOption, riskBudget, activeBook.assetKind, sizingItem.collateral)
    : null;
  const selectSpread = (id: string) => {
    setSizingId(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7">
      {chartConfig && (
        <StrategyPayoffChart
          config={chartConfig}
          onClose={() => setChartCombinationId(null)}
        />
      )}
      {sizingItem?.longOption && sizingItem.shortOption && <BullCallOrderPanel key={sizingItem.id}
        long={sizingItem.longOption} short={sizingItem.shortOption} active={sizingItem.activeTrading}
        sizing={sizing} budgetActive={riskBudgetInput.trim() !== ''} onClose={() => setSizingId(null)} />}
      <button
        type="button"
        className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-blue-700"
        onClick={onBack}
      >
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>

      <div className="strategy-hero bull-call-hero">
        <div className="strategy-icon strategy-icon-blue">
          <TrendingUp className="size-6" />
        </div>
        <h2 className="flex-1 text-2xl font-black tracking-tight">{strategyLabel}</h2>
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
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="w-56 max-w-full">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted-foreground">
              نماد
            </p>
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
        <div className="min-w-0 flex-1 basis-64">
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            سررسید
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
                  {formatJalaliMaturity(item.gregorian, item.jalali)}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <div className="w-52 max-w-full">
          <StrategyFilterInput groupedInteger label="سقف زیان مورد قبول (ریال)" value={riskBudgetInput} onChange={onRiskBudgetChange} suffix="ریال" />
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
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

      {bookError && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {bookError}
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
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="bull-call-marked-table-scroll" />
          <StrategyTableSummary table={markedTable} />
          <div
            id="bull-call-marked-table-scroll"
            className="table-scroll max-h-[42vh]"
          >
            <Table className={`strategy-fit-table ${canSize ? 'bull-sized-table' : ''}`}>
              <StrategyTableHeader table={markedTable} layout={columnLayout} marked />
              <TableBody>
                {markedTable.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className={
                      `${row.original.activeTrading ? 'marked-table-row' : 'inactive-strategy-row'} cursor-pointer`
                    }
                    tabIndex={0}
                    aria-label={`تعیین تعداد قرارداد ${row.original.longTicker} و ${row.original.shortTicker}`}
                    onClick={(event) => { if (!(event.target as HTMLElement).closest('button')) selectSpread(row.original.id); }}
                    onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) selectSpread(row.original.id); }}
                  >
                    {columnLayout.sort(row.getAllCells()).map((cell) => (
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
        <StrategyTableSummary table={table} />
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          <div
            id="bull-call-table-scroll"
            className="table-scroll max-h-[66vh]"
          >
            <Table className={`strategy-fit-table ${canSize ? 'bull-sized-table' : ''}`}>
              <StrategyTableHeader table={table} layout={columnLayout} />
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className={
                      `${row.original.activeTrading ? '' : 'inactive-strategy-row'} cursor-pointer`
                    }
                    tabIndex={0}
                    aria-label={`تعیین تعداد قرارداد ${row.original.longTicker} و ${row.original.shortTicker}`}
                    onClick={(event) => { if (!(event.target as HTMLElement).closest('button')) selectSpread(row.original.id); }}
                    onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) selectSpread(row.original.id); }}
                  >
                    {columnLayout.sort(row.getAllCells()).map((cell) => (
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
      </div>
    </section>
  );
}

function ConversionView({
  investmentBudgetInput,
  onInvestmentBudgetChange,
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
  investmentBudgetInput: string;
  onInvestmentBudgetChange: (value: string) => void;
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
  const collateral = useStrategyCollateral('conversion');
  const { filter: collateralFilter, holding: collateralHolding } = collateral;
  const [chartConfig, setChartConfig] = useState<StrategyChartConfig | null>(
    null,
  );
  const [hasExistingUnderlying, setHasExistingUnderlying] = useState(false);
  const [conversionCallContracts, setConversionCallContracts] = useState(1);
  const [conversionPutContracts, setConversionPutContracts] = useState(1);
  const [ownedUnderlyingUnits, setOwnedUnderlyingUnits] = useState('');
  const [conversionOwnedCostBasis, setConversionOwnedCostBasis] = useState('');
  const savedStock = collateralFilter.kind === 'stock' ? collateralHolding : undefined;
  const { markedIds, toggleMarked } = usePersistedMarks(CONVERSION_MARKS_KEY);
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const underlyingLast =
    activeBook?.last || selectedRows[0]?.underlyingLast || 0;
  const usesLastPrice = Boolean(activeBook && activeBook.ask <= 0 &&
    hasExistingUnderlying && underlyingLast > 0);
  const calculationUnderlyingPrice = usesLastPrice
    ? underlyingLast
    : activeBook?.ask || Number.NaN;

  const financialRequest = useMemo(() => {
    if (!activeBook || !selectedMaturity || selectedRows.length === 0)
      return null;
    if (savedStock && !holdingMatchesUnderlying(savedStock, selectedRows[0])) return null;
    const underlying: UnderlyingExecution = {
      ask: activeBook.ask,
      askVolume: activeBook.askVolume,
      spot: underlyingLast,
      assetKind: activeBook.assetKind,
      hasExistingPosition: Boolean(savedStock || hasExistingUnderlying),
      cashMarginRequired: false,
      marginReferencePrice: activeBook.closingPrice || activeBook.last || underlyingLast,
      ownedUnderlyingUnits: savedStock?.available ?? (hasExistingUnderlying ? Number(ownedUnderlyingUnits || 0) : undefined),
      ownedCostBasis: savedStock?.unitCost ?? (hasExistingUnderlying && Number(conversionOwnedCostBasis) > 0 ? Number(conversionOwnedCostBasis) : undefined),
      buyBlockedReason: activeBook.buyBlockedReason,
    };
    return {
      strategy: 'conversion' as const,
      options: selectedRows,
      maturityKey: selectedMaturity,
      underlying,
      conversionCallContracts,
      conversionPutContracts,
    };
  }, [
    activeBook,
    hasExistingUnderlying,
    selectedMaturity,
    selectedRows,
    underlyingLast,
    conversionCallContracts,
    conversionPutContracts,
    ownedUnderlyingUnits,
    conversionOwnedCostBasis,
    savedStock,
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
      .flatMap((raw) => {
        const call = raw.callOptionId
          ? optionsById.get(raw.callOptionId)
          : undefined;
        const put = raw.putOptionId
          ? optionsById.get(raw.putOptionId)
          : undefined;
        if (!call || !put) return [];
        const analysis = applyStrategyCollateral('conversion', raw, call, put, collateralFilter, collateralHolding, underlyingLast, activeBook?.closingPrice);
        if (!analysis) return [];
        const id = `${call.id}-${put.id}`;
        const netInvestment = financialNumber(analysis.totalNetInvestment ?? analysis.netInvestment);
        const underlyingReferencePrice = financialNumber(analysis.underlyingReferencePrice);
        const maturityProceeds = financialNumber(analysis.guaranteedMaturityProceeds ?? analysis.maturityProceeds);
        const profit = financialNumber(analysis.minimumProfit ?? analysis.profit);
        const returnPercent = financialNumber(analysis.returnPercent);
        const ytmPercent = financialNumber(analysis.ytmOnCommittedCapitalPercent ?? analysis.ytmPercent);
        const initialMargin = financialNumber(analysis.initialMargin);
        const marginCashTopUp = financialNumber(analysis.marginCashTopUp);
        const capitalRequired = financialNumber(analysis.capitalRequired);
        const profitPerContract = financialNumber(analysis.profitPerContract);
        const returnOnCommittedCapitalPercent = financialNumber(analysis.returnOnCommittedCapitalPercent);
        const minimumProfit = financialNumber(analysis.minimumProfit ?? analysis.profit);
        const maximumExtraPutProfit = financialNumber(analysis.maximumExtraPutProfit);
        const maximumProfit = financialNumber(analysis.maximumProfit ?? analysis.profit);
        return [
          {
            id,
            callOption: call,
            putOption: put,
            activeTrading: analysis.activeTrading,
            inactiveReasons: analysis.inactiveReasons,
            callTicker: call.ticker,
            putTicker: put.ticker,
            strikePrice: call.strikePrice,
            underlyingAsk: underlyingReferencePrice,
            callBid: call.bid,
            callBidVolume: call.bidVolume,
            putAsk: put.ask,
            putAskVolume: put.askVolume,
            netInvestment,
            maturityProceeds,
            profit,
            returnPercent,
            ytmPercent,
            initialMargin,
            marginCashTopUp,
            capitalRequired,
            collateralCapital: analysis.collateral?.capital ?? 0,
            collateralInterest: analysis.collateral?.interest ?? 0,
            profitPerContract,
            returnOnCommittedCapitalPercent,
            callContracts: analysis.callContracts ?? conversionCallContracts,
            putContracts: analysis.putContracts ?? conversionPutContracts,
            coveredUnderlyingUnits: financialNumber(analysis.coveredUnderlyingUnits),
            extraPutContracts: analysis.extraPutContracts ?? 0,
            extraPutEntryCost: financialNumber(analysis.extraPutEntryCost),
            minimumProfit,
            maximumExtraPutProfit,
            maximumProfit,
            cashMarginRequired: analysis.cashMarginRequired === true,
            executableVolume: analysis.executableVolume,
            showChart: () =>
              setChartConfig({
                kind: 'conversion',
                title: `Conversion · ${normalizePersian(call.ticker)} / ${normalizePersian(put.ticker)}`,
                subtitle: `${normalizePersian(selectedUnderlying)} · سررسید ${call.maturityJalali || call.maturity}`,
                spotPrice: underlyingReferencePrice,
                capitalRequired: Number.isFinite(capitalRequired) ? capitalRequired : netInvestment,
                daysToMaturity: call.daysToMaturity,
                strike: call.strikePrice,
                minimumProfit,
                maximumExtraPutProfit,
                totalEntryCost: netInvestment,
                coveredUnits: financialNumber(analysis.coveredUnderlyingUnits),
                extraPutUnits: financialNumber(analysis.extraPutUnits),
                underlyingBuyFeeRate: financialNumber(analysis.underlyingBuyFeeRate),
                settlementFeeRate: financialNumber(analysis.settlementFeeRate),
                initialMargin: Number.isFinite(initialMargin) ? initialMargin : 0,
                collateralInterest: analysis.collateral?.interest,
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
                maxReturnPercent: returnOnCommittedCapitalPercent,
                ytmPercent,
                hedgePercent: Number.NaN,
                distanceToMaxProfitPercent: Number.NaN,
                hasExistingUnderlying: Boolean(savedStock || hasExistingUnderlying),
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
    collateralFilter,
    collateralHolding,
    underlyingLast,
    activeBook?.closingPrice,
    hasExistingUnderlying,
    savedStock,
    markedIds,
    selectedRows,
    selectedUnderlying,
    toggleMarked,
    conversionCallContracts,
    conversionPutContracts,
  ]);

  const investmentBudget = Number(investmentBudgetInput);
  const budgetActive = investmentBudgetInput !== '' && Number.isSafeInteger(investmentBudget) && investmentBudget > 0;
  const sizedStrategyData = useMemo(() => strategyData.map((item) => {
    const sizing = budgetActive && item.activeTrading && item.callOption && item.putOption && activeBook && activeBook.assetKind !== 'commodity-etf'
      ? sizeConversionByInvestment({ call: item.callOption, put: item.putOption,
        underlyingPrice: item.underlyingAsk, assetKind: activeBook.assetKind,
        executableVolume: item.executableVolume, budget: investmentBudget,
        initialMarginPerContract: item.collateralCapital / Math.max(1, item.callContracts),
        underlyingCostBasis: savedStock?.unitCost ?? (hasExistingUnderlying ? Number(conversionOwnedCostBasis) || item.underlyingAsk : undefined),
        callContracts: item.callContracts, putContracts: item.putContracts }) : null;
    return { ...item, budgetContracts: sizing?.quantity ?? null,
      budgetCallContracts: sizing?.callQuantity ?? null,
      budgetPutContracts: sizing?.putQuantity ?? null,
      budgetTotalInvestment: sizing?.totalInvestment ?? null,
      budgetRemaining: sizing?.remainingBudget ?? null };
  }), [strategyData, budgetActive, activeBook, investmentBudget, hasExistingUnderlying, conversionOwnedCostBasis, savedStock]);
  const markedStrategyData = useMemo(
    () => sizedStrategyData.filter((item) => item.marked),
    [sizedStrategyData],
  );
  const filteredStrategyData = useMemo(
    () =>
      sizedStrategyData.filter(
        (item) =>
          !item.marked && (!onlyActive || item.activeTrading),
      ),
    [sizedStrategyData, onlyActive],
  );
  const visibleColumns = budgetActive ? [...conversionColumns, ...conversionBudgetColumns] : conversionColumns;
  const table = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns: visibleColumns,
    data: filteredStrategyData,
  });
  const markedTable = useTable({
    features: coveredCallFeatures,
    defaultColumn: { filterFn: filterColumnRow },
    columns: visibleColumns,
    data: markedStrategyData,
  });
  const columnLayout = useColumnLayout(
    'option-finder:columns:conversion',
    table.getAllLeafColumns().map((column) => column.id),
  );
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
      <Table className={`strategy-fit-table ${budgetActive ? 'conversion-budget-table' : ''}`}>
        <StrategyTableHeader table={currentTable} layout={columnLayout} marked={marked} />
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
              {columnLayout.sort(row.getAllCells()).map((cell) => (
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
    <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7">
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
        <h2 className="flex-1 text-2xl font-black tracking-tight">Conversion</h2>
        <div className="text-left tabular-nums" dir="ltr">
          <p className="text-[10px] text-muted-foreground">
            {usesLastPrice ? 'آخرین معامله (برآورد)' : 'Ask خرید'}{' '}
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

      {!savedStock && <button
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
        </span>
      </button>}

      <div className="mt-3"><StrategyCollateralControls strategy="conversion" state={collateral} underlying={selectedUnderlying} onChange={() => setChartConfig(null)} /></div>
      {!savedStock && hasExistingUnderlying && (
        <div className="mt-3 flex flex-wrap gap-3">
          <label htmlFor="conversion-owned-units" className="grid w-56 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground">
            تعداد سهم آزاد برای پوشش Call
            <Input id="conversion-owned-units" type="number" min={0} step={1} value={ownedUnderlyingUnits} onChange={(event) => setOwnedUnderlyingUnits(event.target.value)} />
          </label>
          <label htmlFor="conversion-owned-cost-basis" className="grid w-56 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground">
            بهای تمام‌شده هر سهم (اختیاری)
            <Input id="conversion-owned-cost-basis" type="number" min={0} step="any" value={conversionOwnedCostBasis} onChange={(event) => setConversionOwnedCostBasis(event.target.value)} />
          </label>
        </div>
      )}

      <div className="mt-4 grid gap-3 lg:grid-cols-[220px_1fr_170px_130px_130px_auto] lg:items-end">
        <div>
          <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
            نماد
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
            سررسید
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
                  {formatJalaliMaturity(item.gregorian, item.jalali)}
                </span>
                <span className="tab-days">{number.format(item.days)} روز</span>
              </button>
            ))}
          </div>
        </div>
        <div className="w-56 max-w-full">
          <StrategyFilterInput groupedInteger label="مبلغ مورد نظر سرمایه‌گذاری (ریال)" value={investmentBudgetInput} onChange={onInvestmentBudgetChange} suffix="ریال" />
        </div>
        <label htmlFor="conversion-call-contracts" className="grid gap-1.5 text-[11px] font-bold text-muted-foreground">
          تعداد Call فروشی
          <Input id="conversion-call-contracts" type="number" min={1} step={1} value={conversionCallContracts} onChange={(event) => {
            const value = Math.max(1, Math.trunc(Number(event.target.value) || 1));
            setConversionCallContracts(value);
            setConversionPutContracts((current) => Math.max(current, value));
          }} />
        </label>
        <label htmlFor="conversion-put-contracts" className="grid gap-1.5 text-[11px] font-bold text-muted-foreground">
          تعداد Put خریداری
          <Input id="conversion-put-contracts" type="number" min={conversionCallContracts} step={1} value={conversionPutContracts} onChange={(event) => {
            setConversionPutContracts(Math.max(conversionCallContracts, Math.trunc(Number(event.target.value) || conversionCallContracts)));
          }} />
        </label>
        <div className="flex min-w-0 flex-wrap gap-2">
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

      <p className="mt-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">کف سود هزینهٔ پوت‌های مازاد را هم در نظر می‌گیرد. سود این پوت‌ها فقط در قیمت‌های پایین‌تر به نمودار اضافه می‌شود.{budgetActive && ' بودجه، نسبت فعلی Call/Put را به‌صورت یک بسته مقیاس می‌کند.'}</p>

      {bookError && !hasExistingUnderlying && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {bookError}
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
            </div>
            <Badge className="bg-amber-100 text-amber-900">
              {number.format(markedStrategyData.length)} مورد
            </Badge>
          </div>
          <TableHorizontalControls targetId="conversion-marked-table-scroll" />
          <StrategyTableSummary table={markedTable} />
          {renderTable(markedTable, 'conversion-marked-table-scroll', true)}
        </section>
      )}

      <div className="strategy-table-panel mt-4">
        <TableHorizontalControls targetId="conversion-table-scroll" />
        <StrategyTableSummary table={table} />
        {error || financialError ? (
          <ErrorState message={error || financialError} onRetry={onRetry} />
        ) : loading || financialLoading ? (
          <LoadingChain />
        ) : (
          renderTable(table, 'conversion-table-scroll')
        )}
      </div>
    </section>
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

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-black">{value}</p>
    </div>
  );
}

function ChainOptionChart({ option, spot, assetKind, onClose }: {
  option: OptionRow;
  spot: number;
  assetKind?: UnderlyingOrderBook['assetKind'];
  onClose: () => void;
}) {
  const [side, setSide] = useState<PositionLeg['side']>(option.ask > 0 || !(option.bid > 0) ? 'buy' : 'sell');
  const premium = side === 'buy' ? option.ask : option.bid;
  const size = option.contractSize ?? 0;
  const hasFeeProfile = assetKind !== undefined && assetKind !== 'commodity-etf';
  const leg: PositionLeg = {
    id: option.id, kind: option.type, side, ticker: option.ticker, quantity: 1,
    contractSize: size, strike: option.strikePrice, entryPrice: premium,
    entryMode: 'auto', market: option.market, entryFee: 0, exerciseFee: 0, manualMark: null,
  };
  const entryCashflow = positionLegEntry({}, leg).cashflow / size;
  const exerciseCost = hasFeeProfile ? positionExerciseCosts({ assetKind }, leg).total / size : 0;
  const direction = side === 'buy' ? 1 : -1;
  const intrinsicAtBreakEven = (exerciseCost - entryCashflow) * direction;
  const strike = option.strikePrice;
  const breakEven = option.type === 'call' ? strike + intrinsicAtBreakEven : strike - intrinsicAtBreakEven;
  const controls = (
    <fieldset className="flex flex-wrap items-center gap-2 border-0 px-4 pb-3" aria-label="سمت معامله">
      <Button type="button" variant={side === 'buy' ? 'default' : 'outline'} aria-pressed={side === 'buy'} onClick={() => setSide('buy')}>خرید با Ask</Button>
      <Button type="button" variant={side === 'sell' ? 'default' : 'outline'} aria-pressed={side === 'sell'} onClick={() => setSide('sell')}>فروش با Bid</Button>
      <span className="text-xs text-muted-foreground">
        سود و زیان به ازای هر واحد{hasFeeProfile ? '، با هزینه‌های ورود و اعمال' : '، پیش از هزینه‌های اعمال'}
      </span>
    </fieldset>
  );
  return (
    <StrategyPayoffChart
      config={{
        kind: 'single-option',
        title: `${side === 'buy' ? 'خرید' : 'فروش'} ${option.type === 'call' ? 'کال' : 'پوت'} · ${normalizePersian(option.ticker)}`,
        subtitle: `${normalizePersian(option.underlying)} · سررسید ${formatJalaliMaturity(option.maturity, option.maturityJalali)}`,
        spotPrice: spot,
        capitalRequired: -entryCashflow,
        daysToMaturity: option.daysToMaturity,
        optionType: option.type,
        side,
        strike,
        premium,
        entryCashflow,
        exerciseCost,
        breakEven: intrinsicAtBreakEven > 0 && breakEven >= 0 ? breakEven : null,
      }}
      controls={controls}
      unavailable={!(premium > 0 && size > 0 && strike > 0) ? 'قیمت سرخط یا مشخصات معتبر برای این سمت قرارداد در دسترس نیست.' : undefined}
      onClose={onClose}
    />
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
