'use client';

import { FundPurchaseCard } from '@/components/fund-purchase-card';
import { BullCallOrderPanel } from '@/components/bull-call-order-panel';

import { useTerminalAppearance } from '@/components/dashboard-appearance';
import { DashboardInspectorItem, revealDashboardInspector } from '@/components/dashboard-inspector';

import { DashboardWorkspace, DashboardInputs, DashboardSummary, DashboardMarketQuote, DashboardResultsHeading } from '@/components/dashboard-layout';

import { TableHorizontalControls } from '@/components/table-horizontal-controls';

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  Activity,
  ArrowLeft,
  CalendarDays,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import {
  StrategyPayoffChart,
} from '@/components/strategy-payoff-chart';
import {
  MiniStatCard,
  StrategyFilterInput,
  StrategyFilterSummary,
  StrategySortControls,
} from '@/components/strategy-table-ui';
import { useSymbolFilterState } from '@/hooks/use-symbol-filters';
import { matchesColumnFilter, type ColumnFilter } from '@/lib/column-filter';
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
  getMaturityKey,
  listMaturities,
  rowsForUnderlying,
  type OptionRow,
  type UnderlyingOrderBook,
} from '@/domain/market';
import {
  isHedgedSpreadActive,
  sizeHedgedBullCallSpread,
} from '@/lib/hedged-bull-call-spread';
import { LABKHAND_DAILY_RATE_PERCENT, POSITION_ASSET_KINDS, fixedIncomeAccrualDays } from '@/lib/positions';
import {
  estimateExpiryCeiling,
  estimateHedgedStrikeReach,
  formatJalaliMaturity,
  tehranMarketClock,
} from '@/lib/strike-reach';
import { useColumnLayout } from '@/hooks/use-column-layout';
import { useStrategyCollateral } from '@/components/strategy-collateral-filter';
import { quoteStrategyCollateral } from '@/lib/strategy-collateral';
import { effectiveYtm, formatSignedPercent, formatYtm, normalizePersian, percentDistance } from '@/lib/format';
import { DataFreshness } from '@/components/data-freshness';
import { oldestQuoteTimestamp } from '@/lib/data-freshness';
import { recordTiming } from '@/lib/performance-metrics';
import { fetchDeduped } from '@/lib/api-client';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 2,
});
const moneyFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const money = (value: number) => moneyFormatter.format(value);
const formatStrikeDistance = (spot: number, strike: number) =>
  formatSignedPercent(percentDistance(strike, spot));
const tone = (value: number) =>
  value < 0 ? 'text-rose-700' : 'text-emerald-700';
const title = 'Hedged Bull Call Spread';
const PAGE_SIZE = 100;
const normalize = (value: string) =>
  normalizePersian(value).trim();
const expiryLabel = (row: OptionRow) =>
  formatJalaliMaturity(row.maturity, row.maturityJalali);
const expiryKey = (row: OptionRow) => row.maturity || row.maturityJalali;
const collator = new Intl.Collator('fa-IR', { numeric: true });

type HedgeOpportunity = NonNullable<
  ReturnType<typeof sizeHedgedBullCallSpread>
> & {
  id: string;
  active: boolean;
  long: OptionRow;
  short: OptionRow;
  maxReturnYtm: number;
  sellStrikeReach: ReturnType<typeof estimateHedgedStrikeReach>;
};

function underlyingSpot(row: OptionRow, book: UnderlyingOrderBook | null) {
  return book?.insCode === row.underlyingInsCode && book.last > 0
    ? book.last
    : row.underlyingLast;
}

function limitingFactor({ marketCapacity, coveredQuantity, collateralCapacity }: HedgeOpportunity) {
  if (marketCapacity < coveredQuantity) return 'حجم سرخط';
  if (coveredQuantity === collateralCapacity) return marketCapacity === coveredQuantity
    ? 'موجودی تضمین و حجم سرخط'
    : 'موجودی تضمین';
  return coveredQuantity < marketCapacity
    ? 'پوشش زیان'
    : 'پوشش زیان و حجم سرخط';
}

type SortValueReader = (
  item: HedgeOpportunity,
  book: UnderlyingOrderBook | null,
  capital: number,
) => number | string;
const columnSortValues = {
  buyCall: (item) => normalize(item.long.ticker),
  longAsk: (item) => item.long.ask,
  buyStrikeDistance: (item, book) =>
    percentDistance(item.long.strikePrice, underlyingSpot(item.long, book)),
  sellCall: (item) => normalize(item.short.ticker),
  shortBid: (item) => item.short.bid,
  sellStrikeDistance: (item, book) =>
    percentDistance(item.short.strikePrice, underlyingSpot(item.long, book)),
  daysToMaturity: (item) => item.long.daysToMaturity,
  quantity: (item) => item.quantity,
  marketCapacity: (item) => item.marketCapacity,
  spreadCost: (item) => item.spread.entryCost,
  fixedIncomeShare: (item, _book, capital) => item.fixedIncomeCapital / capital * 100,
  minProfit: (item) => item.minProfit,
  maxProfit: (item) => item.maxProfit,
  minReturn: (item, _book, capital) => item.minProfit / capital * 100,
  maxReturn: (item, _book, capital) => item.maxProfit / capital * 100,
  maxReturnYtm: (item) => item.maxReturnYtm,
  limitingFactor,
} satisfies Record<string, SortValueReader>;
type SortKey = keyof typeof columnSortValues;
type SortOrder = { id: SortKey; desc: boolean };
const defaultSorting: SortOrder[] = [{ id: 'maxProfit', desc: true }];
function isSortableColumn(id: string): id is SortKey {
  return Object.hasOwn(columnSortValues, id);
}

function compareSortValues(
  a: number | string,
  b: number | string,
  desc: boolean,
) {
  const validA = typeof a === 'string' || Number.isFinite(a);
  const validB = typeof b === 'string' || Number.isFinite(b);
  if (!validA || !validB) return Number(validB) - Number(validA);
  const difference =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : collator.compare(String(a), String(b));
  return desc ? -difference : difference;
}

function useUnderlyingBooks(ids: string) {
  const cached = useRef(new Map<string, UnderlyingOrderBook>());
  const [books, setBooks] = useState<
    Record<string, UnderlyingOrderBook | null>
  >({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ids) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    function poll() {
      if (document.visibilityState === 'visible') void refresh();
      else timer = setTimeout(poll, 60_000);
    }

    async function refresh() {
      const queue = ids.split(',').filter((id) => {
        const book = cached.current.get(id);
        return !book || Date.now() - Date.parse(book.fetchedAt) >= 60_000;
      });
      const updates: Record<string, UnderlyingOrderBook | null> = {};
      let cursor = 0;
      async function scan() {
        while (!controller.signal.aborted && cursor < queue.length) {
          const id = queue[cursor++];
          try {
            const response = await fetchDeduped(
              `/api/underlying-quote?insCode=${encodeURIComponent(id)}`,
              {
                signal: controller.signal,
              },
            );
            const book = (await response.json()) as UnderlyingOrderBook;
            const { assetKind } = book;
            if (
              !response.ok ||
              !assetKind ||
              (assetKind !== 'commodity-etf' &&
                !Object.hasOwn(POSITION_ASSET_KINDS, assetKind))
            ) {
              updates[id] = cached.current.get(id) ?? null;
            } else {
              updates[id] = book;
            }
          } catch {
            updates[id] = cached.current.get(id) ?? null;
          }
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, scan),
      );
      if (controller.signal.aborted) return;
      for (const [id, book] of Object.entries(updates)) {
        if (book) cached.current.set(id, book);
      }
      if (queue.length) setBooks((previous) => ({ ...previous, ...updates }));
      timer = setTimeout(poll, 60_000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [ids, attempt]);

  return { books, retry: () => setAttempt((value) => value + 1) };
}

export function HedgedBullCallSpread({
  allSymbols,
  rows,
  selectedUnderlying,
  selectedMaturity,
  underlyings,
  onUnderlyingChange,
  onMaturityChange,
  onBack,
  activeBook,
  loading,
  error,
  onRetry,
  onlyActive,
  markedIds,
  onToggleMark,
}: {
  allSymbols: boolean;
  rows: OptionRow[];
  selectedUnderlying: string;
  selectedMaturity: string;
  underlyings: [string, { market: string }][];
  onUnderlyingChange: (symbol: string) => void;
  onMaturityChange: (maturity: string) => void;
  onBack: () => void;
  activeBook: UnderlyingOrderBook | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onlyActive: boolean;
  markedIds: ReadonlySet<string>;
  onToggleMark: (item: HedgeOpportunity) => void;
}) {
  const [capitalInput, setCapitalInput] = useState('');
  const collateral = useStrategyCollateral('hedged-bull-call-spread', true);
  const { filter: collateralFilter, holding: collateralHolding } = collateral;
  const [rateInput, setRateInput] = useState(
    String(LABKHAND_DAILY_RATE_PERCENT),
  );
  const [now, setNow] = useState(Date.now);
  const clock = useMemo(() => tehranMarketClock(now), [now]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const [chartId, setChartId] = useState<string | null>(null);
  const terminal = useTerminalAppearance();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const orderPanelRef = useRef<HTMLElement>(null);
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState('');
  const [page, setPage] = useState(0);
  const [priorities, setPriorities] = useState<SortOrder[]>([]);
  const filterScope = allSymbols ? 'all-symbols' : selectedUnderlying;
  const [onlyReachable, setOnlyReachable] = useSymbolFilterState(filterScope, false);
  const [columnFilters, setColumnFilters] = useSymbolFilterState<Partial<Record<SortKey, ColumnFilter>>>(filterScope, {});
  const visiblePriorities = priorities.filter(({ id }) => isSortableColumn(id));
  const sorting = visiblePriorities.length ? visiblePriorities : defaultSorting;
  const scrollRef = useRef<HTMLDivElement>(null);
  const capital = Number(capitalInput);
  const dailyRate = Number(rateInput) / 100;
  const validRate =
    rateInput.trim() !== '' && Number.isFinite(dailyRate) && dailyRate > -1;
  const validCapital = Number.isSafeInteger(capital) && capital > 0;
  const selectedRows = useMemo(
    () => rowsForUnderlying(rows, selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const maturities = useMemo(
    () => listMaturities(selectedRows),
    [selectedRows],
  );
  const assetKind = activeBook?.assetKind;
  const selectedBook = allSymbols ? null : activeBook;
  const underlyingInsCode = activeBook?.insCode;
  const callGroups = useMemo(() => {
    const groups = new Map<string, OptionRow[]>();
    for (const row of allSymbols ? rows : selectedRows) {
      const maturityKey = getMaturityKey(row);
      if (
        row.type !== 'call' ||
        !row.underlyingInsCode ||
        row.daysToMaturity < 0 ||
        (!allSymbols &&
          (row.underlyingInsCode !== underlyingInsCode ||
            maturityKey !== selectedMaturity))
      )
        continue;
      const key = `${row.underlyingInsCode}:${maturityKey}`;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    return [...groups.values()].filter((group) => group.length > 1);
  }, [allSymbols, rows, selectedRows, underlyingInsCode, selectedMaturity]);
  const symbolIds = allSymbols
    ? [...new Set(callGroups.map(([row]) => row.underlyingInsCode))].sort()
    : [];
  const { books, retry: retryKinds } = useUnderlyingBooks(symbolIds.join(','));
  const pendingKinds = symbolIds.some((id) => books[id] === undefined);
  const failedKinds = symbolIds.filter((id) => books[id] === null);
  const unsupportedKinds = symbolIds.filter(
    (id) => books[id]?.assetKind === 'commodity-etf',
  ).length;
  const expiries = [
    ...new Map(callGroups.map(([row]) => [expiryKey(row), expiryLabel(row)])),
  ].sort((a, b) => collator.compare(a[1], b[1]));

  const calculation = useMemo(() => {
    if (!validCapital || !validRate) return { items: [], durationMs: null };
    // oxlint-disable-next-line react/react-compiler -- Diagnostic timing does not affect the financial result.
    const started = performance.now();
    const today = new Date(clock.day).toISOString().slice(0, 10);
    const items = callGroups.flatMap((group) => {
      const [first] = group;
      const book = allSymbols ? books[first.underlyingInsCode] : selectedBook;
      const kind = book?.assetKind;
      if (!kind || kind === 'commodity-etf') return [];
      const ceiling = estimateExpiryCeiling(
        first.maturity,
        book,
        clock,
        first.maturityJalali,
      );
      const accrualDays = fixedIncomeAccrualDays(today, first.maturity, first.daysToMaturity);
      const calls = [...group].sort((a, b) => a.strikePrice - b.strikePrice);
      // Calendar and strike reach depend on a single call, not on its partner.
      // Compute once per call instead of once for every spread combination.
      const reaches = new Map(calls.map(call => [call.id, estimateHedgedStrikeReach(
        call.strikePrice, underlyingSpot(call, book), call.maturity, book, clock, call.maturityJalali,
      )]));
      return calls.flatMap((long, index) => {
        if ((ceiling !== null && ceiling.price < long.strikePrice) || reaches.get(long.id)?.reachable === false) return [];
        return calls.slice(index + 1).flatMap((short) => {

          const guarantee = quoteStrategyCollateral('hedged-bull-call-spread', collateralFilter, collateralHolding, long, short, 1, book.closingPrice);
          if (!guarantee) return [];
          const result = sizeHedgedBullCallSpread(
            long,
            short,
            kind,
            capital,
            accrualDays,
            dailyRate,
            guarantee,
          );
          if (!result) return [];
          const active = isHedgedSpreadActive(long, short, result.quantity);
          const maxReturnYtm =
            result.quantity > 0
              ? effectiveYtm(
                  (result.maxProfit / capital) * 100,
                  long.daysToMaturity,
                )
              : Number.NaN;
          return [
            {
              id: `${long.id}-${short.id}`,
              long,
              short,
              active,
              maxReturnYtm,
              sellStrikeReach: reaches.get(short.id) ?? null,
              ceiling,
              ...result,
            },
          ];
        });
      });
    });
    // oxlint-disable-next-line react/react-compiler -- Diagnostic timing is reported after commit.
    return { items, durationMs: performance.now() - started };
  }, [
    allSymbols,
    dailyRate,
    books,
    callGroups,
    capital,
    collateralFilter,
    collateralHolding,
    clock,
    selectedBook,
    validCapital,
    validRate,
  ]);
  const opportunities = calculation.items;
  useEffect(() => {
    if (calculation.durationMs !== null) recordTiming('محاسبهٔ هجد', calculation.durationMs);
  }, [calculation]);
  const filtered = useMemo(() => {
    const activeFilters = Object.entries(columnFilters).flatMap(([key, filter]) =>
      filter && isSortableColumn(key) ? [{ readValue: columnSortValues[key], filter }] : []
    );
    return opportunities
      .filter((item) => {
        if (onlyReachable && item.sellStrikeReach?.reachable === false) return false;
        if (!activeFilters.every(({ readValue, filter }) => matchesColumnFilter(readValue(item, activeBook, capital), filter))) return false;
        if (markedIds.has(item.id)) return true;
        const { active, long, short } = item;
        return (
          (!onlyActive || active) &&
          (!allSymbols ||
            ((!expiry || expiryKey(long) === expiry) &&
              normalize(
                `${long.underlying} ${long.ticker} ${short.ticker}`,
              ).includes(normalize(search))))
        );
      })
      .map((item) => ({
        item,
        values: sorting.map(({ id }) => (columnSortValues[id] as SortValueReader)(item, activeBook, capital)),
      }))
      .sort((a, b) => {
        if (sorting === defaultSorting) {
          const byQuantity = Number(b.item.quantity > 0) - Number(a.item.quantity > 0);
          if (byQuantity) return byQuantity;
        }
        for (const [index, { desc }] of sorting.entries()) {
          const difference = compareSortValues(a.values[index], b.values[index], desc);
          if (difference) return difference;
        }
        return b.item.maxProfit - a.item.maxProfit;
      })
      .map(({ item }) => item);
  }, [
    opportunities,
    columnFilters,
    capital,
    activeBook,
    allSymbols,
    expiry,
    markedIds,
    onlyActive,
    onlyReachable,
    search,
    sorting,
  ]);
  const pinnedItems = filtered.filter((item) => markedIds.has(item.id));
  const regularItems = filtered.filter((item) => !markedIds.has(item.id));
  const pageCount = allSymbols ? Math.ceil(regularItems.length / PAGE_SIZE) : 1;
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const pageItems = allSymbols
    ? regularItems.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
    : regularItems;
  const chart = filtered.find(
    (item) => item.id === chartId && item.quantity > 0,
  );
  const selectedOrder = filtered.find(
    (item) => item.id === selectedOrderId && item.quantity > 0,
  );
  function selectOrder(item: HedgeOpportunity) {
    if (item.quantity <= 0) return;
    setSelectedOrderId(item.id);
    if (terminal) { setChartId(item.id); revealDashboardInspector(); return; }
    requestAnimationFrame(() => {
      orderPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      orderPanelRef.current?.focus({ preventScroll: true });
    });
  }
  const spotFor = (row: OptionRow) => underlyingSpot(row, activeBook);
  const columns: {
    id: string;
    label: string;
    cell: (item: (typeof opportunities)[number]) => ReactElement;
  }[] = [
    {
      id: 'marked',
      label: 'نشان',
      cell: (item) => {
        const marked = markedIds.has(item.id);
        return (
          <TableCell>
            <button
              type="button"
              className={`mark-button ${marked ? 'mark-button-active' : ''}`}
              aria-label={marked ? 'حذف نشان' : 'نشان‌کردن فرصت'}
              aria-pressed={marked}
              title={marked ? 'حذف نشان' : 'نشان‌کردن فرصت'}
              onClick={(event) => { event.stopPropagation(); onToggleMark(item); }}
            >
              <Star className="size-4" fill={marked ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          </TableCell>
        );
      },
    },
    {
      id: 'showChart',
      label: 'چارت',
      cell: (item) => (
        <TableCell>
          <button
            type="button"
            className="chart-button chart-button-blue"
            disabled={item.quantity === 0}
            onClick={(event) => { event.stopPropagation(); setChartId(item.id); if (terminal) setSelectedOrderId(item.id); }}
            aria-label={`نمایش نمودار سود و زیان ${item.long.ticker} و ${item.short.ticker}`}
          >
            <Activity className="size-4" aria-hidden="true" />
            <span>چارت</span>
          </button>
        </TableCell>
      ),
    },
    {
      id: 'buyCall',
      label: 'کال خریداری‌شده',
      cell: (item) => (
        <TableCell className="font-bold">
          <button type="button" className="hedged-row-select" onClick={(event) => { event.stopPropagation(); selectOrder(item); }} disabled={item.quantity <= 0} aria-label={`نمایش سفارش‌های ${item.long.ticker} و ${item.short.ticker}`}>
            {item.long.ticker}
          </button>
          <small className="block font-normal text-muted-foreground">
            اعمال {number.format(item.long.strikePrice)}
          </small>
        </TableCell>
      ),
    },
    {
      id: 'longAsk',
      label: 'Ask کال خرید',
      cell: (item) => (
        <TableCell>
          <span className="quote-ask">{number.format(item.long.ask)}</span>
        </TableCell>
      ),
    },
    {
      id: 'buyStrikeDistance',
      label: 'فاصله تا اعمال خرید',
      cell: (item) => (
        <TableCell dir="ltr">
          {formatStrikeDistance(spotFor(item.long), item.long.strikePrice)}
        </TableCell>
      ),
    },
    {
      id: 'sellCall',
      label: 'کال فروخته‌شده',
      cell: (item) => (
        <TableCell className="font-bold">
          {item.short.ticker}
          <small className="block font-normal text-muted-foreground">
            اعمال {number.format(item.short.strikePrice)}
          </small>
        </TableCell>
      ),
    },
    {
      id: 'shortBid',
      label: 'Bid کال فروش',
      cell: (item) => (
        <TableCell>
          <span className="quote-bid">{number.format(item.short.bid)}</span>
        </TableCell>
      ),
    },
    {
      id: 'sellStrikeDistance',
      label: 'فاصله تا اعمال فروش',
      cell: (item) => (
        <TableCell dir="ltr">
          {formatStrikeDistance(spotFor(item.long), item.short.strikePrice)}
        </TableCell>
      ),
    },
    {
      id: 'daysToMaturity',
      label: 'روز تا سررسید',
      cell: (item) => <TableCell>{number.format(item.long.daysToMaturity)}</TableCell>,
    },
    {
      id: 'quantity',
      label: 'حداکثر قابل اجرا با پوشش کامل',
      cell: (item) => (
        <TableCell className="font-bold">
          {number.format(item.quantity)}
        </TableCell>
      ),
    },
    {
      id: 'marketCapacity',
      label: 'حجم سرخط',
      cell: (item) => (
        <TableCell
          className={
            item.marketCapacity < item.coveredQuantity
              ? 'font-bold text-amber-700'
              : ''
          }
        >
          {number.format(item.marketCapacity)}
        </TableCell>
      ),
    },
    {
      id: 'spreadCost',
      label: 'هزینهٔ اسپرد',
      cell: (item) => (
        <TableCell title={`کارمزد ورود ${money(item.entryFees)}`}>
          {money(item.spread.entryCost)}
        </TableCell>
      ),
    },
    {
      id: 'fixedIncomeShare',
      label: 'درصد مبلغ درآمد ثابت',
      cell: (item) => (
        <TableCell dir="ltr">
          {percent.format(item.fixedIncomeCapital / capital)}
        </TableCell>
      ),
    },
    {
      id: 'minProfit',
      label: 'کف سود و زیان',
      cell: (item) => (
        <TableCell dir="ltr" className={`font-bold ${tone(item.minProfit)}`}>
          {money(item.minProfit)}
        </TableCell>
      ),
    },
    {
      id: 'maxProfit',
      label: 'سقف سود و زیان',
      cell: (item) => (
        <TableCell dir="ltr" className={tone(item.maxProfit)}>
          {money(item.maxProfit)}
        </TableCell>
      ),
    },
    {
      id: 'minReturn',
      label: 'حداقل بازده سرمایه',
      cell: (item) => (
        <TableCell dir="ltr">
          {percent.format(item.minProfit / capital)}
        </TableCell>
      ),
    },
    {
      id: 'maxReturn',
      label: 'حداکثر بازده سرمایه',
      cell: (item) => (
        <TableCell dir="ltr">
          {percent.format(item.maxProfit / capital)}
        </TableCell>
      ),
    },
    {
      id: 'maxReturnYtm',
      label: 'YTM مؤثر سالانه',
      cell: (item) => (
        <TableCell dir="ltr">
          {formatYtm(item.maxReturnYtm)}
        </TableCell>
      ),
    },
    {
      id: 'limitingFactor',
      label: 'عامل محدودکننده',
      cell: (item) => (
        <TableCell className="font-bold">
          <span
            className={
              item.marketCapacity < item.coveredQuantity
                ? 'text-amber-700'
                : undefined
            }
          >
            {limitingFactor(item)}
          </span>
        </TableCell>
      ),
    },
  ];
  const columnLayout = useColumnLayout(
    'option-finder:columns:hedged-bull',
    columns.map(({ id }) => id),
  );
  const orderedColumns = columnLayout.sort(
    columns.map((column) => ({
      ...column,
      column: { id: column.id },
      sortKey: isSortableColumn(column.id) ? column.id : null,
    })),
  );

  return (
    <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7">
      {chart && (
        <StrategyPayoffChart
          config={{
            kind: 'bull-call-spread',
            title: `${title} · ${chart.long.ticker} / ${chart.short.ticker}`,
            subtitle: `${normalize(chart.long.underlying)} · سررسید ${expiryLabel(chart.long)}`,
            spotPrice: spotFor(chart.long),
            capitalRequired: capital,
            collateralInterest: chart.collateralInterest,
            daysToMaturity: chart.long.daysToMaturity,
            breakEven: Number.NaN,
            longStrike: chart.long.strikePrice,
            shortStrike: chart.short.strikePrice,
            longOptionPrice: chart.long.ask,
            shortOptionPrice: chart.short.bid,
            hedge: chart,
          }}
          onClose={() => setChartId(null)}
        />
      )}
      <button
        type="button"
        className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-blue-700"
        onClick={onBack}
      >
        بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
      </button>
      <header className="strategy-hero bull-call-hero">
        <div className="strategy-icon strategy-icon-blue">
          <ShieldCheck className="size-6" />
        </div>
        <h2 className="flex-1 text-2xl font-black tracking-tight">{title}</h2>

      </header>

      <DashboardInputs><div className="dashboard-input-grid">
        {allSymbols ? (
          <>
            <div className="w-56 max-w-full" data-dashboard-field="symbol">
              <label
                htmlFor="hedged-search"
                className="mb-1.5 block text-[11px] font-bold text-muted-foreground"
              >
                نماد یا اختیار
              </label>
              <Input
                id="hedged-search"
                className="h-10 bg-white"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(0);
                }}
              />
            </div>
            <label className="grid w-44 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground" data-dashboard-field="maturity">
              سررسید
              <NativeSelect
                value={expiry}
                className="h-10 w-full bg-white"
                onChange={(event) => {
                  setExpiry(event.target.value);
                  setPage(0);
                }}
              >
                <NativeSelectOption value="">همه سررسیدها</NativeSelectOption>
                {expiries.map(([key, label]) => (
                  <NativeSelectOption key={key} value={key}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          </>
        ) : (
          <>
            <label className="grid w-56 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground" data-dashboard-field="symbol">
              نماد
              <NativeSelect
                value={selectedUnderlying}
                onChange={(event) => {
                  setChartId(null);
                  setSelectedOrderId(null);
                  onUnderlyingChange(event.target.value);
                }}
                className="w-full"
              >
                {underlyings.map(([symbol, info]) => (
                  <NativeSelectOption key={symbol} value={symbol}>
                    {normalize(symbol)} — {info.market}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <div className="min-w-0 flex-1 basis-64" data-dashboard-field="maturity">
              <p className="mb-1.5 text-[11px] font-bold text-muted-foreground">
                سررسید
              </p>
              <div
                className="maturity-tabs compact-maturity-tabs !p-0"
                role="tablist"
                aria-label="سررسید اسپرد هج‌شده"
              >
                {maturities.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={selectedMaturity === item.key}
                    className={`maturity-tab ${selectedMaturity === item.key ? 'maturity-tab-active' : ''}`}
                    onClick={() => {
                      setChartId(null);
                      setSelectedOrderId(null);
                      onMaturityChange(item.key);
                    }}
                  >
                    <CalendarDays className="size-4" />
                    <span className="font-bold">
                      {formatJalaliMaturity(item.gregorian, item.jalali)}
                    </span>
                    <span className="tab-days">
                      {number.format(item.days)} روز
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        <div className="w-40">
          <StrategyFilterInput
            groupedInteger
            label="کل سرمایهٔ قابل تخصیص"
            value={capitalInput}
            onChange={(value) => {
              setCapitalInput(value);
              setPage(0);
            }}
          />
        </div>
        <div className="w-44">
          <StrategyFilterInput
            signed
            label="نرخ پایهٔ روزشمار درآمد ثابت"
            value={rateInput}
            onChange={(value) => {
              setRateInput(value);
              setPage(0);
            }}
            suffix="٪"
          />
        </div>
      </div><div className="mt-3 flex flex-wrap items-end gap-2">
        <Button
          variant={onlyReachable ? 'default' : 'outline'}
          aria-pressed={onlyReachable}
          onClick={() => { setOnlyReachable((value) => !value); setPage(0); }}
          title="حذف ردیف‌های ناممکن طبق فرمول فاصله تا اعمال فروش / 3 یا 6؛ ردیف‌های نامشخص باقی می‌مانند."
        >
          دارای امکان رسیدن به حداکثر سود
        </Button>

      </div></DashboardInputs><DashboardWorkspace>
<DashboardSummary layout="metrics" quote={!allSymbols && <DashboardMarketQuote label={`آخرین معامله ${normalize(selectedUnderlying)}`} value={activeBook?.last ? number.format(activeBook.last) : '—'} />}>
          <MiniStatCard
            label="اسپرد فعال"
            value={opportunities.filter((item) => item.active).length}
            tone="green"
          />
          <MiniStatCard
            label={allSymbols ? 'نتیجه فیلتر' : 'کل اسپردها'}
            value={filtered.length}
            tone="slate"
          />
        </DashboardSummary>
<div className="dashboard-results">
      {allSymbols && <div className="mt-3"><DataFreshness sources={[{
        label: 'دارایی‌های پایهٔ هجد',
        fetchedAt: oldestQuoteTimestamp(Object.values(books).filter((book): book is UnderlyingOrderBook => !!book).map(book => ({ quoteFetchedAt: book.fetchedAt }))),
        healthy: !pendingKinds && failedKinds.length === 0,
      }]} /></div>}
      {allSymbols && (failedKinds.length > 0 || unsupportedKinds > 0) && (
        <details className="mb-3 rounded border border-amber-300 p-3 text-sm">
          <summary>
            {number.format(failedKinds.length + unsupportedKinds)} نماد قابل
            محاسبه نبود
          </summary>
          {failedKinds.length > 0 && (
            <p className="mt-2">
              نوع دارایی {number.format(failedKinds.length)} نماد دریافت نشد.{' '}
              <Button variant="outline" size="sm" onClick={retryKinds}>
                تلاش دوباره
              </Button>
            </p>
          )}
          {unsupportedKinds > 0 && (
            <p>
              هزینهٔ تسویهٔ {number.format(unsupportedKinds)} ETF کالایی در دسترس
              نیست.
            </p>
          )}
        </details>
      )}

      {terminal && selectedOrder && <BullCallOrderPanel key={`orders:${selectedOrder.id}`} long={selectedOrder.long} short={selectedOrder.short}
        active={selectedOrder.active} sizing={null} budgetActive={false} fixedQuantity={selectedOrder.quantity}
        onClose={() => { setSelectedOrderId(null); setChartId(null); }} />}
      {terminal && selectedOrder && <FundPurchaseCard key={`fund:${selectedOrder.id}`} orderValue={selectedOrder.fixedIncomeOrderValue} />}
      {selectedOrder && (
        <DashboardInspectorItem kind="orders"><details className="inspector-calculation-details" open={!terminal}><summary>جزئیات محاسبهٔ این ردیف</summary><section className="hedged-order-summary mt-4" ref={orderPanelRef} tabIndex={-1} aria-label="برنامهٔ سفارش ردیف انتخاب‌شده">
          <div className="hedged-order-summary-head">
            <div>
              <span className="hedged-order-summary-kicker">ردیف انتخاب‌شده · {normalize(selectedOrder.long.underlying)} · سررسید {expiryLabel(selectedOrder.long)}</span>
              <h3>برنامهٔ سه سفارش برای {number.format(selectedOrder.quantity)} قرارداد</h3>
              <p>قیمت‌های سرخط و مبالغ با کارمزدهای محاسبه‌شدهٔ همین ردیف به‌روز می‌شوند.</p>
            </div>
            <Button variant="ghost" size="icon" aria-label="بستن برنامهٔ سفارش" onClick={() => setSelectedOrderId(null)}><X className="size-4" /></Button>
          </div>
          <div className="hedged-order-steps">
            <article className="hedged-order-step hedged-order-step-buy">
              <span className="hedged-order-step-tag">1 · خرید کال</span>
              <strong>{selectedOrder.long.ticker}</strong>
              <p>{number.format(selectedOrder.quantity)} قرارداد</p>
              <dl>
                <div><dt>Ask هر واحد</dt><dd>{number.format(selectedOrder.long.ask)} ریال</dd></div>
                <div><dt>پرداخت کل با کارمزد</dt><dd>{money(selectedOrder.longOrderPayment)} ریال</dd></div>
              </dl>
            </article>
            <article className="hedged-order-step hedged-order-step-sell">
              <span className="hedged-order-step-tag">2 · فروش کال</span>
              <strong>{selectedOrder.short.ticker}</strong>
              <p>{number.format(selectedOrder.quantity)} قرارداد</p>
              <dl>
                <div><dt>Bid هر واحد</dt><dd>{number.format(selectedOrder.short.bid)} ریال</dd></div>
                <div><dt>دریافتی خالص پس از کارمزد</dt><dd>{money(selectedOrder.shortOrderProceeds)} ریال</dd></div>
              </dl>
            </article>
            <article className="hedged-order-step hedged-order-step-income">
              <span className="hedged-order-step-tag">3 · خرید صندوق درآمد ثابت</span>
              <strong>صندوق انتخابی شما</strong>
              <p>مبلغ سفارش برای بخش پوشش</p>
              <dl>
                <div><dt>مبلغ سفارش خرید</dt><dd>{money(selectedOrder.fixedIncomeOrderValue)} ریال</dd></div>
                <div><dt>بودجه با کارمزد خرید</dt><dd>{money(selectedOrder.fixedIncomeCapital)} ریال</dd></div>
              </dl>
            </article>
          </div>
          {selectedOrder.collateralCapital > 0 && <p className="text-sm">تضمین اضافه {money(selectedOrder.collateralCapital)} ریال · سود روزشمار {money(selectedOrder.collateralInterest)} ریال</p>}
          {!selectedOrder.active && <p className="hedged-order-summary-warning">این ردیف اکنون شرایط اجرای سفارش را ندارد؛ پیش از اقدام، وضعیت معاملات و حجم سرخط را دوباره بررسی کن.</p>}
        </section></details></DashboardInspectorItem>
      )}

      <div className="strategy-table-panel mt-4"><DashboardResultsHeading />
        <StrategyFilterSummary label={allSymbols ? 'فیلترهای فعال همه نمادها' : `فیلترهای فعال ${selectedUnderlying}`} count={filtered.length} onClearAll={() => setColumnFilters({})} filters={Object.entries(columnFilters).flatMap(([id, value]) => value && isSortableColumn(id) ? [{
              id, label: orderedColumns.find((column) => column.id === id)?.label ?? id, value,
              clear: () => setColumnFilters((current) => ({ ...current, [id]: undefined })),
            }] : [])} />
        {error ? (
          <div className="p-4 text-sm text-rose-700" role="alert">
            {error}{' '}
            <Button variant="outline" size="sm" onClick={onRetry}>
              تلاش دوباره
            </Button>
          </div>
        ) : loading || (!allSymbols && !activeBook && selectedUnderlying) ? (
          <output className="block p-4 text-sm text-muted-foreground">
            در حال دریافت اطلاعات بازار و نوع دارایی پایه…
          </output>
        ) : !allSymbols && assetKind === 'commodity-etf' ? (
          <p className="p-4 text-sm text-muted-foreground">
            محاسبهٔ هزینهٔ تسویه برای ETF کالایی در دسترس نیست.
          </p>
        ) : !validCapital || !validRate ? (
          <p className="p-4 text-sm text-muted-foreground">
            {!validCapital
              ? 'برای محاسبه، کل سرمایه را وارد کن.'
              : 'نرخ روزشمار باید عددی بزرگ‌تر از منفی صد درصد باشد.'}
          </p>
        ) : pendingKinds && opportunities.length === 0 ? (
          <output className="block border-b bg-slate-50 px-3 py-2 text-xs text-muted-foreground">
            در حال دریافت نوع دارایی نمادها…
          </output>
        ) : opportunities.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            فرصتی مطابق فیلترهای انتخابی پیدا نشد.
          </p>
        ) : (
          <>
            <TableHorizontalControls targetRef={scrollRef} step={350} compact className="all-opps-pan" />

            <div
              className="table-scroll max-h-[66vh]"
              ref={scrollRef}
            >
              <Table className="strategy-fit-table hedged-opps-table">
                <TableHeader className="strategy-table-head">
                  <TableRow className="hover:bg-transparent">
                    {orderedColumns.map(({ id, label, sortKey: key }) => {
                      const sortIndex = sorting.findIndex((column) => column.id === key);
                      const desc = sorting[sortIndex]?.desc;
                      return (
                        <TableHead
                          key={`${filterScope}:${id}`}
                          data-column={id}
                          {...columnLayout.headerProps(id)}
                          className="h-11 px-2 text-center"
                          aria-sort={sortIndex === 0 ? desc ? 'descending' : 'ascending' : undefined}
                        >
                          {key ? (
                            <StrategySortControls
                              label={label}
                              filterKind={key === 'buyCall' || key === 'sellCall' || key === 'limitingFactor' ? 'text' : 'number'}
                              direction={sortIndex < 0 ? false : desc ? 'desc' : 'asc'}
                              onSort={() => {
                                setPage(0);
                                setPriorities([{ id: key, desc: sortIndex < 0 || !desc }]);
                              }}
                              filterValue={columnFilters[key]}
                              onFilter={(value) => { setPage(0); setColumnFilters((current) => ({ ...current, [key]: value })); }}
                            >
                              {label}
                            </StrategySortControls>
                          ) : label}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody className="[&_td]:h-12 [&_td]:border-x [&_td]:border-slate-100">
                  {filtered.length === 0 && <TableRow><TableCell colSpan={orderedColumns.length} className="text-center">نتیجه‌ای مطابق فیلترها پیدا نشد.</TableCell></TableRow>}
                  {[...pinnedItems, ...pageItems].map((item) => (
                    <TableRow
                      key={item.id}
                      className={`text-center tabular-nums ${markedIds.has(item.id) ? 'marked-table-row' : ''} ${item.active ? '' : 'inactive-strategy-row'} ${item.quantity > 0 ? 'hedged-selectable-row' : ''} ${selectedOrderId === item.id ? 'hedged-selected-row' : ''}`}
                      tabIndex={item.quantity > 0 ? 0 : undefined}
                      aria-selected={terminal ? selectedOrderId === item.id : undefined}
                      onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) selectOrder(item); }}
                      onClick={() => selectOrder(item)}
                    >
                      {orderedColumns.map(({ id, cell }) => (
                        <Fragment key={id}>{cell(item)}</Fragment>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {pageCount > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs">
                <span>
                  ردیف {number.format(currentPage * PAGE_SIZE + 1)} تا{' '}
                  {number.format(currentPage * PAGE_SIZE + pageItems.length)} از{' '}
                  {number.format(regularItems.length)}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage === 0}
                    onClick={() => {
                      setPage(currentPage - 1);
                      if (scrollRef.current) scrollRef.current.scrollTop = 0;
                    }}
                  >
                    صفحه قبل
                  </Button>
                  <span>
                    {number.format(currentPage + 1)} از{' '}
                    {number.format(pageCount)}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage === pageCount - 1}
                    onClick={() => {
                      setPage(currentPage + 1);
                      if (scrollRef.current) scrollRef.current.scrollTop = 0;
                    }}
                  >
                    صفحه بعد
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
</div></DashboardWorkspace>
    </section>
  );
}
