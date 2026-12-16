'use client';

import { revealDashboardInspector } from '@/components/dashboard-inspector';
import { useTerminalAppearance } from '@/components/dashboard-appearance';

import { DashboardWorkspace, DashboardInputs, DashboardSummary, DashboardMarketQuote, DashboardResultsHeading } from '@/components/dashboard-layout';

import { useMemo, useState } from 'react';
import { Activity, ArrowLeft, ShieldCheck } from 'lucide-react';
import { columnFilteringFeature, createColumnHelper, createFilteredRowModel, createSortedRowModel, rowSortingFeature, tableFeatures, useTable } from '@tanstack/react-table';
import type { OptionRow, UnderlyingOrderBook } from '@/domain/market';
import { formatJalaliMaturity } from '@/lib/strike-reach';
import { analyzeProtectivePut, nearestProtectivePuts, protectivePutOrderDrafts, PROTECTIVE_PUT_CONTRACT_SIZE, type ProtectivePutResult } from '@/lib/protective-put';
import { StrategyPayoffChart, type StrategyChartConfig } from '@/components/strategy-payoff-chart';
import { ProtectivePutOrderPanel } from '@/components/protective-put-order-panel';
import { ProtectivePutAlarm } from '@/components/protective-put-alarm';
import { StrategyFilterSummary, StrategySortControls, TradingStatusBadge } from '@/components/strategy-table-ui';
import { columnFilterKind, filterColumnRow, type ColumnFilter } from '@/lib/column-filter';
import { useColumnLayout } from '@/hooks/use-column-layout';
import { useSymbolColumnFilters } from '@/hooks/use-symbol-filters';
import { parseNumericInput } from '@/lib/format';
import { TableHorizontalControls } from '@/components/table-horizontal-controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const money = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const protectivePutFeatures = tableFeatures({ rowSortingFeature, columnFilteringFeature, sortedRowModel: createSortedRowModel(), filteredRowModel: createFilteredRowModel() });
type ProtectivePutTableRow = ProtectivePutResult & { showChart: () => void; showOrders: () => void };
const protectivePutColumn = createColumnHelper<typeof protectivePutFeatures, ProtectivePutTableRow>();
const protectivePutColumns = protectivePutColumn.columns([
  protectivePutColumn.accessor('showChart', {
    header: 'چارت', enableSorting: false,
    cell: (context) => <button type="button" className="chart-button chart-button-blue" onClick={context.getValue()}><Activity className="size-4" /> چارت</button>,
  }),
  protectivePutColumn.accessor((row) => formatJalaliMaturity(row.option.maturity, row.option.maturityJalali), {
    id: 'daysToMaturity', header: 'سررسید',
    sortFn: (a, b) => a.original.option.daysToMaturity - b.original.option.daysToMaturity,
  }),
  protectivePutColumn.accessor((row) => row.option.ticker, { id: 'ticker', header: 'نام Put', cell: (context) => <button type="button" className="font-bold hover:underline" onClick={context.row.original.showOrders}>{context.getValue()}</button> }),
  protectivePutColumn.accessor((row) => row.option.strikePrice, { id: 'strikePrice', header: 'قیمت اعمال', cell: (context) => money.format(context.getValue()) }),
  protectivePutColumn.accessor('premiumPerShare', { header: 'پریمیوم با کارمزد', cell: (context) => <strong className="text-rose-700">{money.format(context.getValue())}</strong> }),
  protectivePutColumn.accessor('premiumToSpotPercent', { header: 'هزینه بیمه / قیمت سهم', cell: (context) => <strong className="text-rose-700" dir="ltr">{percent.format(context.getValue())}٪</strong> }),
  protectivePutColumn.accessor((row) => row.option.askVolume, { id: 'askVolume', header: 'حجم Ask پوت', cell: (context) => money.format(context.getValue()) }),
  protectivePutColumn.accessor('contractsRequired', { header: 'قرارداد لازم', cell: (context) => money.format(context.getValue()) }),
  protectivePutColumn.accessor('insuredVolume', { header: 'حجم بیمه‌شده', cell: (context) => money.format(context.getValue()) }),
  protectivePutColumn.accessor('totalPremium', { header: 'کل هزینه Put', cell: (context) => money.format(context.getValue()) }),
  protectivePutColumn.accessor('breakEven', { header: 'قیمت سر به سر', cell: (context) => money.format(context.getValue()) }),
  protectivePutColumn.accessor('breakEvenDistancePercent', { header: 'فاصله تا سر به سر', cell: (context) => <span className="risk-chip" dir="ltr">{percent.format(context.getValue())}٪</span> }),
  protectivePutColumn.accessor('maxLoss', { header: 'حداکثر ضرر پوشش کامل', cell: (context) => <strong className="text-rose-700">{money.format(context.getValue())}</strong> }),
  protectivePutColumn.accessor('maxLossDistancePercent', { header: 'فاصله تا حداکثر ضرر', cell: (context) => <span className="target-chip" dir="ltr">{percent.format(context.getValue())}٪</span> }),
  protectivePutColumn.accessor('activeTrading', {
    header: 'وضعیت معامله',
    cell: (context) => <TradingStatusBadge active={context.getValue()} inactiveReasons={context.row.original.inactiveReasons} activeLabel="ورود قابل انجام" inactiveLabel="ورود غیرفعال" />,
  }),
]);

function numeric(value: string) {
  const result = parseNumericInput(value);
  return Number.isFinite(result) ? result : 0;
}

export function ProtectivePut({
  rows,
  selectedUnderlying,
  underlyings,
  onUnderlyingChange,
  onBack,
  activeBook,
  loading,
  onlyActive,
  sourceHealthy,
  optionsFetchedAt,
  onAlarmActiveChange,
}: {
  rows: OptionRow[];
  selectedUnderlying: string;
  underlyings: [string, { market: string; openInterest: number }][];
  onUnderlyingChange: (symbol: string) => void;
  onBack: () => void;
  activeBook: UnderlyingOrderBook | null;
  loading: boolean;
  onlyActive: boolean;
  sourceHealthy: boolean;
  optionsFetchedAt: string;
  onAlarmActiveChange: (active: boolean) => void;
}) {
  const [assetVolume, setAssetVolume] = useState('');
  const [chartId, setChartId] = useState<string | null>(null);
  const terminal = useTerminalAppearance();
  const [orderId, setOrderId] = useState<string | null>(null);
  const selectOrder = (id: string) => {
    setOrderId(id);
    if (terminal) { setChartId(id); revealDashboardInspector(); }
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const selectedRows = useMemo(
    () => rows.filter((row) => row.underlying === selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const spot = activeBook?.last ?? selectedRows[0]?.underlyingLast ?? 0;
  const assetKind = activeBook?.assetKind ?? 'stock';
  const volume = numeric(assetVolume);
  const canAnalyze = Number.isSafeInteger(volume) && volume > 0 && volume % PROTECTIVE_PUT_CONTRACT_SIZE === 0;
  const candidates = useMemo(() => nearestProtectivePuts(selectedRows, spot), [selectedRows, spot]);
  const results = candidates.map((option) => analyzeProtectivePut(option, {
    assetVolume: volume,
    spot,
    assetKind,
    underlyingBook: activeBook,
  }));
  const tableData = results.map((item) => ({ ...item, showChart: () => { if (terminal) selectOrder(item.id); else setChartId(item.id); }, showOrders: () => selectOrder(item.id) }))
    .filter((item) => !onlyActive || item.activeTrading);
  const symbolFilters = useSymbolColumnFilters(selectedUnderlying);
  const table = useTable({ ...symbolFilters, features: protectivePutFeatures, columns: protectivePutColumns, data: tableData, defaultColumn: { filterFn: filterColumnRow } });
  const columnLayout = useColumnLayout('option-finder:columns:protective-put', table.getAllLeafColumns().map((column) => column.id));
  const chartItem = canAnalyze && chartId ? results.find((item) => item.id === chartId) : undefined;
  const orderItem = canAnalyze && orderId ? results.find((item) => item.id === orderId) : undefined;
  const activeFilters = symbolFilters.state.columnFilters.flatMap(({ id, value }) => {
    const column = table.getAllLeafColumns().find(column => column.id === id);
    return value ? [{ id, label: String(column?.columnDef.header ?? id), value: value as ColumnFilter,
      clear: () => symbolFilters.onColumnFiltersChange(current => current.filter(filter => filter.id !== id)) }] : [];
  });
  const chartConfig: StrategyChartConfig | null = chartItem ? {
    kind: 'protective-put',
    title: `Protective Put · ${chartItem.option.ticker}`,
    subtitle: `${selectedUnderlying} · سررسید ${formatJalaliMaturity(chartItem.option.maturity, chartItem.option.maturityJalali)}`,
    spotPrice: spot,
    capitalRequired: chartItem.breakEven * volume,
    daysToMaturity: chartItem.option.daysToMaturity,
    strike: chartItem.option.strikePrice,
    breakEven: chartItem.breakEven,
    units: volume,
    exerciseCostTotal: (chartItem.option.strikePrice - chartItem.netExerciseProceedsPerShare) * volume,
    maxLoss: chartItem.maxLoss,
  } : null;
  const queueAlert = activeBook?.buyQueue
    ? { tone: 'emerald', text: 'دارایی پایه صف خرید است؛ می‌تواند فرصت مناسبی برای بیمه‌کردن سهم باشد.' }
    : activeBook?.sellQueue
      ? { tone: 'amber', text: 'دارایی پایه صف فروش است؛ احتمال گران‌بودن بیمه را در تصمیم خود لحاظ کنید.' }
      : null;
  const canArmAlarm = canAnalyze;
  const alarmMatches = table.getRowModel().rows.map(row => row.original)
    .filter(item => protectivePutOrderDrafts(item, volume, activeBook).ready);
  const alarmScope = JSON.stringify(['strike-insurance-v2', selectedUnderlying, volume, onlyActive,
    activeFilters.map(filter => [filter.id, filter.value.expression]).sort((a, b) => a[0].localeCompare(b[0]))]);

  return (
    <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7" dir="rtl">
      {orderItem && <ProtectivePutOrderPanel key={orderItem.id} result={orderItem} assetVolume={volume}
        book={activeBook} onClose={() => { setOrderId(null); if (terminal) setChartId(null); }} />}
      {chartConfig && <StrategyPayoffChart config={chartConfig} onClose={() => setChartId(null)} />}
      <Button variant="ghost" size="sm" onClick={onBack}>بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" /></Button>
      <header className="strategy-hero mt-3">
        <div className="strategy-icon strategy-icon-blue"><ShieldCheck /></div>
        <div><p className="text-xs font-bold text-blue-700">بیمه دارایی پایه با خرید اختیار فروش</p><h2 className="text-2xl font-black" dir="ltr">Protective Put</h2></div>
      </header>

      <DashboardInputs><div className="dashboard-input-grid">
        <label className="grid gap-1.5 text-xs font-bold text-muted-foreground" data-dashboard-field="symbol">نام دارایی پایه
          <NativeSelect value={selectedUnderlying} onChange={(event) => onUnderlyingChange(event.target.value)} className="h-10 bg-white">
            {underlyings.map(([symbol, info]) => <NativeSelectOption key={symbol} value={symbol}>{symbol} — {info.market}</NativeSelectOption>)}
          </NativeSelect>
        </label>
        <label htmlFor="protective-put-volume" className="grid gap-1.5 text-xs font-bold text-muted-foreground">حجم دارایی
          <Input id="protective-put-volume" className="h-10 bg-white" inputMode="numeric" value={assetVolume} onChange={(event) => setAssetVolume(event.target.value)} placeholder="تعداد سهم / واحد" />
        </label>
      </div></DashboardInputs><DashboardWorkspace>
<DashboardSummary layout="metrics" quote={<DashboardMarketQuote label={`آخرین معامله ${selectedUnderlying} (ریال)`} value={spot > 0 ? money.format(spot) : '—'} />} >
        <div className="mini-stat-card"><span>سهم معادل هر قرارداد</span><strong>{money.format(PROTECTIVE_PUT_CONTRACT_SIZE)}</strong></div>
        {activeBook?.tradingActive === false && <Badge variant="destructive">معاملات دارایی پایه غیرفعال است</Badge>}
      </DashboardSummary>
<div className="dashboard-results">
      {queueAlert && <div className={`mt-3 rounded-xl border px-4 py-3 text-sm ${queueAlert.tone === 'emerald' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>{queueAlert.text}</div>}

      {activeFilters.length > 0 && <div className="mt-3 rounded-xl border bg-card">
        <StrategyFilterSummary label={`فیلترهای فعال ${selectedUnderlying}`} filters={activeFilters}
          count={canAnalyze && !loading ? table.getRowModel().rows.length : 0}
          onClearAll={() => symbolFilters.onColumnFiltersChange([])} />
      </div>}

      <ProtectivePutAlarm matches={alarmMatches} scope={alarmScope} canArm={canArmAlarm}
        sourceHealthy={sourceHealthy && !loading} optionsFetchedAt={optionsFetchedAt} bookFetchedAt={activeBook?.fetchedAt}
        onActiveChange={onAlarmActiveChange} onSelect={selectOrder} />

      <div className="strategy-table-panel mt-4"><DashboardResultsHeading />
        {!canAnalyze ? (
          <div className="p-8 text-center text-sm text-muted-foreground">حجم دارایی را به‌صورت عدد صحیح و مضربی از 1,000 سهم / واحد وارد کنید.</div>
        ) : loading ? (
          <div className="p-8 text-center text-sm text-muted-foreground">در حال دریافت زنجیره…</div>
        ) : tableData.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">برای این نماد Put مناسب در دو اعمال بالا و پایین قیمت پایه پیدا نشد.</div>
        ) : (
          <>
          <TableHorizontalControls targetId="protective-put-table-scroll" step={350} compact />
          <div id="protective-put-table-scroll" className="table-scroll max-h-[66vh]">
            <Table className="strategy-fit-table">
              <TableHeader className="strategy-table-head"><TableRow className="hover:bg-transparent">
                {columnLayout.sort(table.getHeaderGroups()[0]?.headers ?? []).map((header) => {
                  const direction = header.column.getIsSorted();
                  const canSort = header.column.getCanSort() && header.column.id !== 'showChart';
                  const label = typeof header.column.columnDef.header === 'string' ? header.column.columnDef.header : header.column.id;
                  const currentFilter = header.column.getFilterValue() as ColumnFilter | undefined;
                  const filterKind = header.column.id === 'daysToMaturity' ? 'date'
                    : canSort ? columnFilterKind(table.getCoreRowModel().rows, header.column.id, currentFilter) : undefined;
                  return <TableHead key={`${selectedUnderlying}:${header.id}`} {...columnLayout.headerProps(header.column.id)} className="h-11 px-2 text-center">
                    {canSort ? <StrategySortControls label={label} direction={direction} filterKind={filterKind}
                      onSort={() => header.column.toggleSorting(undefined, false)}
                      filterValue={currentFilter}
                      onFilter={filterKind ? (value) => header.column.setFilterValue(value) : undefined}>
                      <table.FlexRender header={header} />
                    </StrategySortControls> : <table.FlexRender header={header} />}
                  </TableHead>;
                })}
              </TableRow></TableHeader>
              <TableBody>
                {table.getRowModel().rows.length === 0 && <TableRow><TableCell colSpan={table.getAllLeafColumns().length} className="p-6 text-center">نتیجه‌ای مطابق فیلترها پیدا نشد.</TableCell></TableRow>}
                {table.getRowModel().rows.map((row) => <TableRow key={row.id} aria-selected={terminal ? orderId === row.original.id : undefined} className={`cursor-pointer ${row.original.activeTrading ? '' : 'inactive-strategy-row'}`}
                  tabIndex={0} aria-label={`آماده‌سازی سفارش ${row.original.option.ticker}`}
                  onClick={(event) => { if (!(event.target as HTMLElement).closest('button, a')) row.original.showOrders(); }}
                  onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) row.original.showOrders(); }}>
                {columnLayout.sort(row.getAllCells()).map((cell) => <TableCell key={cell.id} className="h-12 border-x border-slate-100 px-2 text-center tabular-nums"><table.FlexRender cell={cell} /></TableCell>)}
              </TableRow>)}</TableBody>
            </Table>
          </div>
          </>
        )}
      </div>
      <p className="mt-3 text-[11px] leading-6 text-muted-foreground">مبنای محاسبات و نمودار، قیمت اعمال پوت است. سربه‌سر = قیمت اعمال پوت + پریمیوم با کارمزد خرید. حداکثر زیان شامل هزینهٔ بیمه، کارمزد اعمال و مالیات انتقال سهام (فقط برای سهام) است. فاصله تا حداکثر زیان، افت لازم تا قیمت اعمال است؛ اگر قیمت پایه از قبل در این محدوده باشد، صفر نمایش داده می‌شود. سود و زیان این مدل بر مبنای قیمت خرید واقعی سهم نیست.</p>
</div></DashboardWorkspace>
    </section>
  );
}

