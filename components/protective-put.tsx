'use client';

import { useMemo, useState } from 'react';
import { Activity, ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { columnFilteringFeature, createColumnHelper, createFilteredRowModel, createSortedRowModel, rowSortingFeature, tableFeatures, useTable } from '@tanstack/react-table';
import type { OptionRow, UnderlyingOrderBook } from '@/domain/market';
import { formatJalaliMaturity } from '@/lib/strike-reach';
import { analyzeProtectivePut, assetBuyFee, nearestProtectivePuts, protectivePutOrderDrafts, PROTECTIVE_PUT_CONTRACT_SIZE, type ProtectivePutResult } from '@/lib/protective-put';
import { StrategyPayoffChart, type StrategyChartConfig } from '@/components/strategy-payoff-chart';
import { ProtectivePutOrderPanel } from '@/components/protective-put-order-panel';
import { ProtectivePutAlarm } from '@/components/protective-put-alarm';
import { StrategyFilterSummary, StrategySortControls, TradingStatusBadge } from '@/components/strategy-table-ui';
import { columnFilterKind, filterColumnRow, type ColumnFilter } from '@/lib/column-filter';
import { useColumnLayout } from '@/hooks/use-column-layout';
import { useSymbolColumnFilters } from '@/hooks/use-symbol-filters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const money = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
  const result = Number(value.replaceAll(',', ''));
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
  const [ownsUnderlying, setOwnsUnderlying] = useState(true);
  const [ownedCostBasis, setOwnedCostBasis] = useState('');
  const [assetVolume, setAssetVolume] = useState('');
  const [chartId, setChartId] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const selectOrder = (id: string) => {
    setOrderId(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const selectedRows = useMemo(
    () => rows.filter((row) => row.underlying === selectedUnderlying),
    [rows, selectedUnderlying],
  );
  const spot = activeBook?.last ?? selectedRows[0]?.underlyingLast ?? 0;
  const assetKind = activeBook?.assetKind ?? 'stock';
  const volume = numeric(assetVolume);
  const basis = ownsUnderlying ? numeric(ownedCostBasis) : spot * (1 + assetBuyFee(assetKind));
  const candidates = useMemo(() => nearestProtectivePuts(selectedRows, spot), [selectedRows, spot]);
  const results = candidates.map((option) => analyzeProtectivePut(option, {
    ownsUnderlying,
    ownedCostBasis: basis,
    assetVolume: volume,
    spot,
    assetKind,
    underlyingBook: activeBook,
  }));
  const tableData = results.map((item) => ({ ...item, showChart: () => setChartId(item.id), showOrders: () => selectOrder(item.id) }))
    .filter((item) => !onlyActive || item.activeTrading);
  const symbolFilters = useSymbolColumnFilters(selectedUnderlying);
  const table = useTable({ ...symbolFilters, features: protectivePutFeatures, columns: protectivePutColumns, data: tableData, defaultColumn: { filterFn: filterColumnRow } });
  const columnLayout = useColumnLayout('option-finder:columns:protective-put', table.getAllLeafColumns().map((column) => column.id));
  const chartItem = chartId ? results.find((item) => item.id === chartId) : undefined;
  const orderItem = orderId ? results.find((item) => item.id === orderId) : undefined;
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
    capitalRequired: chartItem.costBasis * volume + chartItem.totalPremium,
    daysToMaturity: chartItem.option.daysToMaturity,
    strike: chartItem.option.strikePrice,
    breakEven: chartItem.breakEven,
    units: volume,
    totalEntryCost: chartItem.costBasis * volume + chartItem.totalPremium,
    exerciseCostTotal: (chartItem.option.strikePrice - chartItem.netExerciseProceedsPerShare) * volume,
    maxLoss: chartItem.maxLoss,
  } : null;
  const queueAlert = activeBook?.buyQueue
    ? { tone: 'emerald', text: 'دارایی پایه صف خرید است؛ می‌تواند فرصت مناسبی برای بیمه‌کردن سهم باشد.' }
    : activeBook?.sellQueue
      ? { tone: 'amber', text: 'دارایی پایه صف فروش است؛ احتمال گران‌بودن بیمه را در تصمیم خود لحاظ کنید.' }
      : null;
  const canAnalyze = volume > 0 && basis > 0;
  const canArmAlarm = canAnalyze && Number.isSafeInteger(volume) && volume % PROTECTIVE_PUT_CONTRACT_SIZE === 0;
  const alarmMatches = table.getRowModel().rows.map(row => row.original)
    .filter(item => protectivePutOrderDrafts(item, volume, ownsUnderlying, activeBook).ready);
  const alarmScope = JSON.stringify([selectedUnderlying, ownsUnderlying, ownsUnderlying ? numeric(ownedCostBasis) : null, volume, onlyActive,
    activeFilters.map(filter => [filter.id, filter.value.expression]).sort((a, b) => a[0].localeCompare(b[0]))]);

  return (
    <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7" dir="rtl">
      {orderItem && <ProtectivePutOrderPanel key={orderItem.id} result={orderItem} assetVolume={volume}
        ownsUnderlying={ownsUnderlying} book={activeBook} onClose={() => setOrderId(null)} />}
      {chartConfig && <StrategyPayoffChart config={chartConfig} onClose={() => setChartId(null)} />}
      <Button variant="ghost" size="sm" onClick={onBack}>بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" /></Button>
      <header className="strategy-hero mt-3">
        <div className="strategy-icon strategy-icon-blue"><ShieldCheck /></div>
        <div><p className="text-xs font-bold text-blue-700">بیمه دارایی پایه با خرید اختیار فروش</p><h2 className="text-2xl font-black" dir="ltr">Protective Put</h2></div>
      </header>

      <div className="mt-4 grid gap-3 rounded-xl border bg-slate-50 p-4 md:grid-cols-4">
        <label className="grid gap-1.5 text-xs font-bold text-muted-foreground">نام دارایی پایه
          <NativeSelect value={selectedUnderlying} onChange={(event) => onUnderlyingChange(event.target.value)} className="h-10 bg-white">
            {underlyings.map(([symbol, info]) => <NativeSelectOption key={symbol} value={symbol}>{symbol} — {info.market}</NativeSelectOption>)}
          </NativeSelect>
        </label>
        <fieldset className="grid gap-1.5 text-xs font-bold text-muted-foreground"><legend>وضعیت دارایی</legend>
          <div className="flex h-10 rounded-lg border bg-white p-1">
            <button type="button" className={`flex-1 rounded-md ${ownsUnderlying ? 'bg-slate-900 text-white' : ''}`} onClick={() => setOwnsUnderlying(true)}>دارم</button>
            <button type="button" className={`flex-1 rounded-md ${!ownsUnderlying ? 'bg-slate-900 text-white' : ''}`} onClick={() => setOwnsUnderlying(false)}>می‌خواهم بخرم</button>
          </div>
        </fieldset>
        <label className="grid gap-1.5 text-xs font-bold text-muted-foreground">{ownsUnderlying ? 'بهای تمام‌شده هر سهم پس از کارمزد' : 'بهای تمام‌شده خودکار هر سهم'}
          <Input className="h-10 bg-white" inputMode="decimal" value={ownsUnderlying ? ownedCostBasis : basis ? String(Math.round(basis)) : ''} onChange={(event) => setOwnedCostBasis(event.target.value)} disabled={!ownsUnderlying} placeholder="ریال" />
        </label>
        <label htmlFor="protective-put-volume" className="grid gap-1.5 text-xs font-bold text-muted-foreground">حجم دارایی
          <Input id="protective-put-volume" className="h-10 bg-white" inputMode="numeric" value={assetVolume} onChange={(event) => setAssetVolume(event.target.value)} placeholder="تعداد سهم / واحد" />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">آخرین قیمت: {spot > 0 ? money.format(spot) : '—'} ریال</Badge>
        <Badge variant="outline">هر قرارداد: {money.format(PROTECTIVE_PUT_CONTRACT_SIZE)} سهم</Badge>
        {!ownsUnderlying && <Badge variant="outline">خرید با کارمزد: {basis > 0 ? money.format(basis) : '—'} ریال</Badge>}
        {activeBook?.tradingActive === false && <Badge variant="destructive">معاملات دارایی پایه غیرفعال است</Badge>}
      </div>
      {queueAlert && <div className={`mt-3 rounded-xl border px-4 py-3 text-sm ${queueAlert.tone === 'emerald' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>{queueAlert.text}</div>}

      <div className="mt-3 rounded-xl border bg-card">
        <StrategyFilterSummary label={`فیلترهای فعال ${selectedUnderlying}`} filters={activeFilters}
          count={canAnalyze && !loading ? table.getRowModel().rows.length : 0}
          onClearAll={() => symbolFilters.onColumnFiltersChange([])} />
      </div>

      <ProtectivePutAlarm matches={alarmMatches} scope={alarmScope} canArm={canArmAlarm}
        sourceHealthy={sourceHealthy && !loading} optionsFetchedAt={optionsFetchedAt} bookFetchedAt={activeBook?.fetchedAt}
        onActiveChange={onAlarmActiveChange} onSelect={selectOrder} />

      <div className="strategy-table-panel mt-4">
        {!canAnalyze ? (
          <div className="p-8 text-center text-sm text-muted-foreground">برای شروع بررسی زنجیره، بهای تمام‌شده و حجم دارایی را وارد کنید.</div>
        ) : loading ? (
          <div className="p-8 text-center text-sm text-muted-foreground">در حال دریافت زنجیره…</div>
        ) : tableData.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">برای این نماد Put مناسب در دو اعمال بالا و پایین قیمت پایه پیدا نشد.</div>
        ) : (
          <>
          <div className="table-pan-controls" aria-label="حرکت افقی جدول">
            <button type="button" aria-label="حرکت جدول به راست" onClick={() => document.getElementById('protective-put-table-scroll')?.scrollBy({ left: 350, behavior: 'smooth' })}><ArrowRight size={15} /></button>
            <button type="button" aria-label="حرکت جدول به چپ" onClick={() => document.getElementById('protective-put-table-scroll')?.scrollBy({ left: -350, behavior: 'smooth' })}><ArrowLeft size={15} /></button>
          </div>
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
                {table.getRowModel().rows.map((row) => <TableRow key={row.id} className={`cursor-pointer ${row.original.activeTrading ? '' : 'inactive-strategy-row'}`}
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
      <p className="mt-3 text-[11px] leading-6 text-muted-foreground">حداکثر زیان با فرض اعمال فیزیکی Put محاسبه شده و کارمزد اعمال، مالیات انتقال سهام (فقط برای سهام) و کارمزد خرید Put را در بر می‌گیرد. فاصله تا حداکثر زیان، فاصله قیمت اعمال تا آخرین قیمت پایه است. تعداد قرارداد لازم رو به بالا نمایش داده می‌شود؛ برای اجرای دقیق بیمه، حجم دارایی باید مضربی از اندازه قرارداد باشد.</p>
    </section>
  );
}

