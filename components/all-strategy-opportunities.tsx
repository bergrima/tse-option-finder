'use client';

import { revealDashboardInspector } from '@/components/dashboard-inspector';
import { EntryOrderPanel } from '@/components/entry-order-panel';

import { useTerminalAppearance } from '@/components/dashboard-appearance';

import { DashboardWorkspace, DashboardInputs, DashboardSummary, DashboardResultsHeading } from '@/components/dashboard-layout';

import { TableHorizontalControls } from '@/components/table-horizontal-controls';

import { DataFreshness } from '@/components/data-freshness';
import { oldestQuoteTimestamp } from '@/lib/data-freshness';
import { recordTiming } from '@/lib/performance-metrics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { getMaturityKey, type OptionRow, type UnderlyingOrderBook } from '@/domain/market';
import { requestFinancialAnalysis, type FinancialStrategy, type FinancialAnalysisItem } from '@/lib/financial-api';
import { marketAnalysisSignature } from '@/lib/market-analysis-cache';
import { formatJalaliMaturity } from '@/lib/strike-reach';
import { MiniStatCard, StrategyFilterInput, StrategyToggle } from '@/components/strategy-table-ui';
import { StrategyPayoffChart, type StrategyChartConfig } from '@/components/strategy-payoff-chart';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ArrowLeft, Layers3, ShieldCheck, TrendingUp } from 'lucide-react';
import { StrategyCollateralControls, useStrategyCollateral } from '@/components/strategy-collateral-filter';
import { applyStrategyCollateral, holdingMatchesUnderlying } from '@/lib/strategy-collateral';
import { ConversionOrderPanel } from '@/components/conversion-order-panel';
import { sizeConversionByInvestment } from '@/lib/conversion-sizing';
import { BullCallOrderPanel } from '@/components/bull-call-order-panel';
import { sizeBullCallByMaxLoss } from '@/lib/bull-call-risk-sizing';
import { normalizePersian } from '@/lib/format';
import { fetchDeduped } from '@/lib/api-client';

export type StrategyOpportunity = {
  symbol: string;
  expiry: string;
  days: number;
  primary: OptionRow;
  secondary?: OptionRow;
  spot: number;
  assetKind?: UnderlyingOrderBook['assetKind'];
  underlyingMarketAsk?: number;
  underlyingAskVolume?: number;
  underlyingClosingPrice?: number;
  result: FinancialAnalysisItem;
};
export type AllSymbolsResults = {
  items: StrategyOpportunity[];
  filteredItems: StrategyOpportunity[];
  hasExistingPosition: boolean;
  ownedUnderlyingCostBasis?: number;
  page: number;
  setPage: (page: number) => void;
  showChart: (item: StrategyOpportunity) => void;
  selectBullCall: (id: string) => void;
  selectConversion: (id: string) => void;
};

const EMPTY_ITEMS: StrategyOpportunity[] = [];
const strategyAppearance = {
  'covered-call': { title: 'Covered Call', icon: ShieldCheck, hero: '', color: '' },
  conversion: { title: 'Conversion', icon: Layers3, hero: 'conversion-hero', color: 'strategy-icon-violet' },
  'bull-call-spread': { title: 'Bull Call Spread', icon: TrendingUp, hero: 'bull-call-hero', color: 'strategy-icon-blue' },
};
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
function chartConfigFor(strategy: FinancialStrategy, item: StrategyOpportunity): StrategyChartConfig | null {
  const { primary, secondary, result } = item;
  const contracts = secondary ? `${primary.ticker} / ${secondary.ticker}` : primary.ticker;
  const base = {
    title: `${strategyAppearance[strategy].title} · ${contracts}`,
    subtitle: `${item.symbol} · سررسید ${formatJalaliMaturity(primary.maturity, primary.maturityJalali)}`,
    spotPrice: strategy === 'bull-call-spread' ? item.spot : result.underlyingReferencePrice || item.spot,
    daysToMaturity: item.days,
  };
  if (strategy === 'covered-call') {
    if (result.breakEven === null) return null;
    return {
      ...base, kind: strategy, strike: primary.strikePrice, capitalRequired: (result.capitalRequired ?? 0) / (primary.contractSize ?? 1),
      breakEven: result.breakEven, shortExerciseCost: result.shortExerciseCost,
    };
  }
  if (!secondary) return null;
  if (strategy === 'conversion') {
    if (result.minimumProfit === null || (result.totalNetInvestment ?? result.netInvestment) === null) return null;
    return {
      ...base, kind: strategy, strike: primary.strikePrice,
      capitalRequired: result.capitalRequired ?? result.totalNetInvestment ?? result.netInvestment!,
      minimumProfit: result.minimumProfit,
      maximumExtraPutProfit: result.maximumExtraPutProfit ?? 0,
      totalEntryCost: result.totalNetInvestment ?? result.netInvestment!,
      coveredUnits: result.coveredUnderlyingUnits ?? (primary.contractSize ?? 0),
      extraPutUnits: result.extraPutUnits ?? 0,
      underlyingBuyFeeRate: result.underlyingBuyFeeRate ?? 0,
      settlementFeeRate: result.settlementFeeRate ?? 0,
      initialMargin: result.initialMargin ?? 0,
      collateralInterest: result.collateral?.interest,
    };
  }
  if (result.entryCost === null || result.maxLoss === null) return null;
  return {
    ...base, kind: strategy, capitalRequired: (result.capitalRequired ?? 0) / (primary.contractSize ?? 1), breakEven: result.breakEven ?? Number.NaN,
    collateralInterest: (result.collateral?.interest ?? 0) / (primary.contractSize ?? 1),
    entryCost: result.entryCost, longExerciseCost: result.longExerciseCost, shortExerciseCost: result.shortExerciseCost,
    longStrike: primary.strikePrice, shortStrike: secondary.strikePrice,
    longOptionPrice: primary.ask, shortOptionPrice: secondary.bid,
  };
}

export function AllStrategyOpportunities({ rows, strategy, keepStock, onlyActive, riskBudget, onRiskBudgetChange, investmentBudget, onInvestmentBudgetChange, onBack, renderResults }: {
  rows: OptionRow[];
  strategy: FinancialStrategy;
  keepStock: boolean;
  onlyActive: boolean;
  riskBudget?: string;
  onRiskBudgetChange?: (value: string) => void;
  investmentBudget?: string;
  onInvestmentBudgetChange?: (value: string) => void;
  onBack: () => void;
  renderResults: (results: AllSymbolsResults) => ReactNode;
}) {
  const latestRows = useRef(rows);
  const scrollRef = useRef<HTMLDivElement>(null);
  const analysisCache = useRef(new Map<string, { signature: string; results: FinancialAnalysisItem[] }>());
  useEffect(() => { latestRows.current = rows; }, [rows]);
  const [snapshot, setSnapshot] = useState<{ scope: string; items: StrategyOpportunity[]; fetchedAt: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [progress, setProgress] = useState('');
  const [ownsUnderlying, setOwnsUnderlying] = useState(false);
  const hasExistingPosition = keepStock || ownsUnderlying;
  const [conversionCallContracts, setConversionCallContracts] = useState(1);
  const [conversionPutContracts, setConversionPutContracts] = useState(1);
  const [ownedUnderlyingUnits, setOwnedUnderlyingUnits] = useState('');
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState('');
  const [page, setPage] = useState(0);
  const terminal = useTerminalAppearance();
  const [chartConfig, setChartConfig] = useState<StrategyChartConfig | null>(null);
  const [selectedCoveredId, setSelectedCoveredId] = useState<string | null>(null);
  const [selectedConversionId, setSelectedConversionId] = useState<string | null>(null);
  const [selectedSpreadId, setSelectedSpreadId] = useState<string | null>(null);
  const collateral = useStrategyCollateral(strategy, keepStock);
  const { filter: collateralFilter, holding: collateralHolding } = collateral;
  const usesUnderlyingPurchase = strategy === 'conversion' || strategy === 'covered-call';
  const savedStock = usesUnderlyingPurchase && collateralFilter.kind === 'stock' ? collateralHolding : undefined;
  const scope = JSON.stringify([strategy, hasExistingPosition, ownedUnderlyingUnits, conversionCallContracts, conversionPutContracts,
    savedStock?.id, savedStock?.available, savedStock?.unitCost]);
  const appearance = strategyAppearance[strategy];
  const StrategyIcon = appearance.icon;
  const isSpread = strategy === 'bull-call-spread';
  const hasRows = rows.length > 0;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let first = true;
    async function refresh() {
      if (!first && document.visibilityState === 'hidden') {
        timer = setTimeout(() => { void refresh(); }, 60_000);
        return;
      }
      const started = performance.now();
      const sourceTimes = latestRows.current.map(row => ({ quoteFetchedAt: row.quoteFetchedAt }));
      const groups = new Map<string, OptionRow[]>();
      for (const row of latestRows.current) {
        const group = groups.get(row.underlyingInsCode) ?? [];
        group.push(row);
        groups.set(row.underlyingInsCode, group);
      }
      const queue = [...groups.values()];
      const next: StrategyOpportunity[] = [];
      const errors: string[] = [];
      const seenCacheKeys = new Set<string>();
      let cursor = 0;
      let completed = 0;
      async function worker() {
        while (!controller.signal.aborted && cursor < queue.length) {
          const symbolRows = queue[cursor++];
          const symbol = symbolRows[0].underlying;
          try {
            const response = await fetchDeduped(`/api/underlying-quote?insCode=${symbolRows[0].underlyingInsCode}`, { signal: controller.signal });
            const quote = await response.json() as UnderlyingOrderBook & { error?: string };
            if (!response.ok || !quote.assetKind) throw new Error(quote.error || 'نوع دارایی مشخص نیست');
            sourceTimes.push({ quoteFetchedAt: quote.fetchedAt });
            const maturities = new Map<string, OptionRow[]>();
            for (const row of symbolRows) {
              if (row.daysToMaturity < 0) continue;
              const key = getMaturityKey(row);
              const group = maturities.get(key) ?? [];
              group.push(row);
              maturities.set(key, group);
            }
            const symbolItems: StrategyOpportunity[] = [];
            const spot = strategy === 'bull-call-spread'
              ? quote.last
              : quote.last || symbolRows[0].underlyingLast;
            const ownedStock = savedStock && holdingMatchesUnderlying(savedStock, symbolRows[0]) ? savedStock : undefined;
            const useOwnedStock = Boolean(ownedStock || hasExistingPosition && usesUnderlyingPurchase);
            for (const [maturity, options] of maturities) {
              const request = {
                strategy, options, maturityKey: maturity,
                underlying: { ask: quote.ask, askVolume: quote.askVolume, spot, assetKind: quote.assetKind,
                  buyBlockedReason: quote.buyBlockedReason,
                  cashMarginRequired: false,
                  marginReferencePrice: quote.closingPrice || quote.last || spot,
                  ownedUnderlyingUnits: ownedStock?.available ?? (useOwnedStock ? Number(ownedUnderlyingUnits || 0) : undefined),
                  ownedCostBasis: ownedStock?.unitCost,
                  hasExistingPosition: useOwnedStock },
                conversionCallContracts,
                conversionPutContracts,
              };
              const cacheKey = `${strategy}:${hasExistingPosition}:${symbolRows[0].underlyingInsCode}:${maturity}`;
              seenCacheKeys.add(cacheKey);
              const signature = marketAnalysisSignature(request);
              const cached = analysisCache.current.get(cacheKey);
              const results = cached?.signature === signature
                ? cached.results
                : await requestFinancialAnalysis(request, controller.signal);
              if (cached?.signature !== signature) analysisCache.current.set(cacheKey, { signature, results });
              const byId = new Map(options.map(row => [row.id, row]));
              for (const result of results) {
                const primary = byId.get(result.optionId ?? result.callOptionId ?? result.longOptionId ?? '');
                if (!primary) continue;
                const secondary = byId.get(result.putOptionId ?? result.shortOptionId ?? '');
                if (strategy !== 'covered-call' && !secondary) continue;
                symbolItems.push({ symbol,
                  expiry: primary.maturityJalali || primary.maturity, days: primary.daysToMaturity,
                  primary, secondary, spot: quote.last || primary.underlyingLast, assetKind: quote.assetKind,
                  underlyingMarketAsk: quote.ask > 0 ? quote.ask : undefined,
                  underlyingAskVolume: quote.askVolume,
                  underlyingClosingPrice: quote.closingPrice,
                  result });
              }
            }
            next.push(...symbolItems);
          } catch (error) {
            if (!controller.signal.aborted) errors.push(`${symbol}: ${error instanceof Error ? error.message : 'دریافت اطلاعات ناموفق بود'}`);
          }
          completed++;
          if (!controller.signal.aborted && first) setProgress(`${completed} از ${queue.length} نماد بررسی شد`);
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker));
      if (controller.signal.aborted) return;
      for (const key of analysisCache.current.keys()) {
        if (!seenCacheKeys.has(key)) analysisCache.current.delete(key);
      }
      recordTiming('پویش همهٔ نمادها', performance.now() - started);
      setSnapshot({ scope, items: next, fetchedAt: oldestQuoteTimestamp(sourceTimes) });
      setWarnings(errors);
      setLoading(false);
      first = false;
      // Complete each scan before scheduling another; polling never clears the table.
      timer = setTimeout(() => { void refresh(); }, 60_000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [strategy, hasExistingPosition, hasRows, conversionCallContracts, conversionPutContracts, ownedUnderlyingUnits, savedStock, scope, usesUnderlyingPurchase]);

  const currentSnapshot = snapshot?.scope === scope ? snapshot : null;
  const loadingCurrentScope = loading || !currentSnapshot;
  const rawItems = currentSnapshot?.items ?? EMPTY_ITEMS;
  const items = useMemo(() => rawItems.flatMap((item) => {
    const result = applyStrategyCollateral(strategy, item.result, item.primary, item.secondary, collateralFilter, collateralHolding, item.spot, item.underlyingClosingPrice);
    return result ? [{ ...item, result }] : [];
  }), [rawItems, strategy, collateralFilter, collateralHolding]);
  const expiries = [...new Set(rawItems.map(item => item.expiry))].sort();
  const filtered = useMemo(() => {
    const normalize = (value: string) => normalizePersian(value).trim();
    return items.filter(item => (!onlyActive || item.result.activeTrading) &&
      (!expiry || item.expiry === expiry) &&
      normalize(`${item.symbol} ${item.primary.ticker} ${item.secondary?.ticker ?? ''}`).includes(normalize(search)));
  }, [items, onlyActive, expiry, search]);
  const changePage = useCallback((nextPage: number) => {
    setPage(nextPage);
    document.getElementById('all-opportunities-table-scroll')?.scrollTo({ top: 0 });
  }, []);
  const selectedSpread = strategy === 'bull-call-spread' && selectedSpreadId
    ? items.find(({ primary, secondary }) => secondary && `${primary.id}-${secondary.id}` === selectedSpreadId)
    : undefined;
  const selectedBudget = Number(riskBudget);
  const selectedSizing = selectedSpread?.secondary && selectedSpread.assetKind && selectedSpread.assetKind !== 'commodity-etf' &&
    selectedSpread.result.activeTrading && Number.isSafeInteger(selectedBudget) && selectedBudget > 0
    ? sizeBullCallByMaxLoss(selectedSpread.primary, selectedSpread.secondary, selectedBudget, selectedSpread.assetKind, selectedSpread.result.collateral)
    : null;

  const selectedConversion = strategy === 'conversion' && selectedConversionId
    ? items.find(({ primary, secondary }) => secondary && `${primary.id}-${secondary.id}` === selectedConversionId)
    : undefined;
  const conversionBudgetActive = Boolean(investmentBudget?.trim());
  const selectedConversionOwnsStock = Boolean(selectedConversion && (hasExistingPosition || savedStock && holdingMatchesUnderlying(savedStock, selectedConversion.primary)));
  const conversionSizing = selectedConversion?.secondary && selectedConversion.assetKind && selectedConversion.assetKind !== 'commodity-etf' && selectedConversion.result.activeTrading && conversionBudgetActive
    ? sizeConversionByInvestment({ call: selectedConversion.primary, put: selectedConversion.secondary,
      underlyingPrice: selectedConversion.result.underlyingReferencePrice ?? 0, assetKind: selectedConversion.assetKind,
      executableVolume: selectedConversion.result.executableVolume, budget: Number(investmentBudget),
      initialMarginPerContract: (selectedConversion.result.collateral?.capital ?? 0) / Math.max(1, selectedConversion.result.callContracts ?? 1),
      underlyingCostBasis: selectedConversionOwnsStock ? savedStock?.unitCost ?? selectedConversion.result.underlyingReferencePrice ?? undefined : undefined,
      callContracts: selectedConversion.result.callContracts ?? 1, putContracts: selectedConversion.result.putContracts ?? 1 }) : null;

  const selectedCovered = strategy === 'covered-call' ? items.find(item => item.primary.id === selectedCoveredId) : undefined;
  return <section className="strategy-wide px-3 py-5 sm:px-5 sm:py-7" dir="rtl">
    {terminal && selectedCovered && <EntryOrderPanel key={selectedCovered.primary.id} option={selectedCovered.primary} active={selectedCovered.result.activeTrading} covered
      underlyingAsk={selectedCovered.underlyingMarketAsk ?? 0} underlyingAskVolume={selectedCovered.underlyingAskVolume ?? 0}
      ownsUnderlying={Boolean(savedStock || hasExistingPosition)} ownedUnits={savedStock?.available ?? Number(ownedUnderlyingUnits)}
      collateralFilter={collateralFilter} collateralHolding={collateralHolding} onClose={() => { setSelectedCoveredId(null); setChartConfig(null); }} />}
    {selectedConversion?.secondary && <ConversionOrderPanel key={selectedConversionId}
      call={selectedConversion.primary} put={selectedConversion.secondary} active={selectedConversion.result.activeTrading}
      callQuantity={conversionBudgetActive ? conversionSizing?.callQuantity ?? 0 : selectedConversion.result.callContracts ?? 1}
      putQuantity={conversionBudgetActive ? conversionSizing?.putQuantity ?? 0 : selectedConversion.result.putContracts ?? 1}
      underlyingAsk={selectedConversion.underlyingMarketAsk ?? 0} underlyingAskVolume={selectedConversion.underlyingAskVolume ?? 0}
      ownsUnderlying={selectedConversionOwnsStock} executableVolume={selectedConversion.result.executableVolume}
      collateralFilter={collateralFilter} collateralHolding={collateralHolding}
      onClose={() => { setSelectedConversionId(null); if (terminal) setChartConfig(null); }} />}
    {chartConfig && <StrategyPayoffChart config={chartConfig} onClose={() => setChartConfig(null)} />}
    {selectedSpread?.secondary && <BullCallOrderPanel key={selectedSpreadId}
      long={selectedSpread.primary} short={selectedSpread.secondary} active={selectedSpread.result.activeTrading}
      sizing={selectedSizing} budgetActive={Boolean(riskBudget?.trim())} onClose={() => { setSelectedSpreadId(null); if (terminal) setChartConfig(null); }} />}
    <button
      className="mb-4 inline-flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-blue-700"
      type="button"
      onClick={onBack}
    >
      بازگشت به استراتژی‌ها <ArrowLeft className="size-3.5 rotate-180" />
    </button>
    <header className={`strategy-hero ${appearance.hero}`}>
      <div className={`strategy-icon ${appearance.color}`}><StrategyIcon className="size-6" /></div>
      <h2 className="flex-1 text-2xl font-black tracking-tight">{appearance.title}</h2>
    </header>
    <DashboardInputs>
<div className="dashboard-input-grid">
      {!keepStock && strategy !== 'bull-call-spread' && <StrategyCollateralControls strategy={strategy} state={collateral} onChange={() => { setPage(0); setChartConfig(null); }} />}
      <div className="w-56 max-w-full" data-dashboard-field="symbol">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label htmlFor="all-symbols-search" className="text-[11px] font-bold text-muted-foreground">نماد یا اختیار</label>
        </div>
        <Input id="all-symbols-search" className="h-10 bg-white" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
      </div>
      <label className="grid w-44 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground" data-dashboard-field="maturity">
        سررسید
        <NativeSelect className="h-10 w-full bg-white" value={expiry} onChange={(event) => { setExpiry(event.target.value); setPage(0); }}>
          <NativeSelectOption value="">همه سررسیدها</NativeSelectOption>
          {expiries.map((date) => <NativeSelectOption value={date} key={date}>{formatJalaliMaturity(date, date)}</NativeSelectOption>)}
        </NativeSelect>
      </label>
      {strategy === 'bull-call-spread' && onRiskBudgetChange && <div className="w-52 max-w-full">
        <StrategyFilterInput groupedInteger label="بودجه سرمایه (ریال)" value={riskBudget ?? ''} onChange={(value) => { onRiskBudgetChange(value); setPage(0); }} suffix="ریال" />
      </div>}
      {strategy === 'conversion' && onInvestmentBudgetChange && <div className="w-56 max-w-full">
        <StrategyFilterInput groupedInteger label="مبلغ مورد نظر سرمایه‌گذاری (ریال)" value={investmentBudget ?? ''} onChange={(value) => { onInvestmentBudgetChange(value); setPage(0); }} suffix="ریال" />
      </div>}
      {strategy === 'conversion' && <>
        <label htmlFor="all-conversion-call-contracts" className="grid w-36 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground">
          تعداد Call فروشی
          <Input id="all-conversion-call-contracts" type="number" min={1} step={1} className="h-10 bg-white" value={conversionCallContracts} onChange={(event) => {
            const value = Math.max(1, Math.trunc(Number(event.target.value) || 1));
            setConversionCallContracts(value);
            setConversionPutContracts((current) => Math.max(current, value));
            setPage(0);
          }} />
        </label>
        <label htmlFor="all-conversion-put-contracts" className="grid w-36 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground">
          تعداد Put خریداری
          <Input id="all-conversion-put-contracts" type="number" min={conversionCallContracts} step={1} className="h-10 bg-white" value={conversionPutContracts} onChange={(event) => {
            setConversionPutContracts(Math.max(conversionCallContracts, Math.trunc(Number(event.target.value) || conversionCallContracts)));
            setPage(0);
          }} />
        </label>
      </>}
      {usesUnderlyingPurchase && !keepStock && !savedStock && (
        <StrategyToggle
          label="دارایی پایه را از قبل دارم"
          checked={hasExistingPosition}
          onChange={(checked) => { setPage(0); setLoading(true); setSnapshot(null); setOwnsUnderlying(checked); }}
        />
      )}
      {usesUnderlyingPurchase && !savedStock && hasExistingPosition && <label htmlFor="all-conversion-owned-units" className="grid w-44 max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground">
        تعداد سهم آزاد
        <Input id="all-conversion-owned-units" type="number" min={0} step={1} className="h-10 bg-white" value={ownedUnderlyingUnits} onChange={(event) => { setOwnedUnderlyingUnits(event.target.value); setPage(0); }} />
      </label>}

    </div>
</DashboardInputs>
<DashboardWorkspace>
<DashboardSummary layout="metrics">
        <MiniStatCard label="نمادهای بررسی‌شده" value={new Set(items.map((item) => item.symbol)).size} tone="slate" />
        <MiniStatCard label={isSpread ? 'اسپرد فعال' : 'ترکیب فعال'} value={items.filter((item) => item.result.activeTrading).length} tone="green" />
        <MiniStatCard label="نتیجه فیلتر" value={filtered.length} tone="slate" />
      </DashboardSummary>
<div className="dashboard-results">
    <div className="mt-3">
      <DataFreshness sources={[{ label: 'دادهٔ مبنای نتایج پویش', fetchedAt: currentSnapshot?.fetchedAt ?? '', healthy: warnings.length === 0 }]} />
      <p className="mt-2 text-xs text-muted-foreground">پویش همهٔ نمادها پس از پایان هر دور، با فاصلهٔ 60 ثانیه تکرار می‌شود؛ زمان دریافت بالای صفحه مستقل از زمان دادهٔ این نتایج است.</p>
    </div>
    {warnings.length > 0 && <details className="mt-3 rounded border border-amber-300 p-3 text-sm"><summary>{number.format(warnings.length)} نماد در این نوبت قابل محاسبه نبود</summary>{warnings.map(warning => <p key={warning}>{warning}</p>)}</details>}
    <div className="strategy-table-panel mt-4"><DashboardResultsHeading />
      {loadingCurrentScope && <output className="block border-b bg-slate-50 px-3 py-2 text-xs text-muted-foreground">{progress || 'در حال بررسی نمادها…'}</output>}
      <TableHorizontalControls targetRef={scrollRef} step={350} compact className="all-opps-pan" />
      <div id="all-opportunities-table-scroll" className="table-scroll max-h-[66vh]" ref={scrollRef}>
        {renderResults({
          items,
          filteredItems: filtered,
          hasExistingPosition: Boolean(savedStock || hasExistingPosition),
          ownedUnderlyingCostBasis: savedStock?.unitCost,
          page,
          setPage: changePage,
          showChart: (item) => { setChartConfig(chartConfigFor(strategy, item)); if (terminal) {
            if (strategy === 'covered-call') setSelectedCoveredId(item.primary.id);
            else if (strategy === 'bull-call-spread') setSelectedSpreadId(`${item.primary.id}-${item.secondary?.id}`);
            else setSelectedConversionId(`${item.primary.id}-${item.secondary?.id}`);
          } },
          selectConversion: (id) => { setSelectedConversionId(id); if (terminal) { const item = items.find(item => `${item.primary.id}-${item.secondary?.id}` === id); if (item) setChartConfig(chartConfigFor(strategy, item)); revealDashboardInspector(); } else window.scrollTo({ top: 0, behavior: 'smooth' }); },
          selectBullCall: (id) => { setSelectedSpreadId(id); if (terminal) { const item = items.find(item => `${item.primary.id}-${item.secondary?.id}` === id); if (item) setChartConfig(chartConfigFor(strategy, item)); revealDashboardInspector(); } else window.scrollTo({ top: 0, behavior: 'smooth' }); },
        })}
      </div>
      {!loadingCurrentScope && filtered.length === 0 && <p className="p-8 text-center text-muted-foreground">فرصتی مطابق فیلترهای انتخابی پیدا نشد.</p>}
    </div>
</div></DashboardWorkspace>
  </section>;
}
