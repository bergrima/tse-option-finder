'use client';

import { createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { StrategyFilterInput } from '@/components/strategy-table-ui';
import { POSITION_COLLATERAL_LABELS, POSITION_STORAGE_KEY, restoreOptionPosition, type OptionPosition } from '@/lib/positions';
import { availableCollateralHoldings, defaultStrategyCollateral, usesStrategyCollateralLeg, type CollateralStrategy, type StrategyCollateralFilter } from '@/lib/strategy-collateral';

const number = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
const emptyPositions: OptionPosition[] = [];
type CollateralPreferences = {
  filters: Partial<Record<CollateralStrategy, StrategyCollateralFilter>>;
  update: (strategy: CollateralStrategy, change: Partial<StrategyCollateralFilter>) => void;
};
const CollateralContext = createContext<CollateralPreferences | null>(null);

export function StrategyCollateralProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<CollateralPreferences['filters']>({});
  const value = useMemo<CollateralPreferences>(() => ({
    filters,
    update: (strategy, change) => setFilters((current) => ({
      ...current,
      [strategy]: { ...(current[strategy] ?? defaultStrategyCollateral(strategy)), ...change },
    })),
  }), [filters]);
  return <CollateralContext.Provider value={value}>{children}</CollateralContext.Provider>;
}

export function useStrategyCollateral(strategy: CollateralStrategy, useDefaultCollateral = false) {
  const preferences = useContext(CollateralContext);
  const defaultFilter = useMemo(() => defaultStrategyCollateral(strategy), [strategy]);
  const filter = useDefaultCollateral || strategy === 'bull-call-spread'
    ? defaultFilter : preferences?.filters[strategy] ?? defaultFilter;
  const [positions, setPositions] = useState(emptyPositions);
  useEffect(() => {
    function read() {
      try {
        const stored = JSON.parse(localStorage.getItem(POSITION_STORAGE_KEY) ?? 'null') as { positions?: unknown[] } | null;
        if (Array.isArray(stored?.positions)) {
          setPositions(stored.positions.map(restoreOptionPosition).filter((position) => position !== null));
          return;
        }
      } catch {
        // The position monitor reports unreadable saved records.
      }
      setPositions(emptyPositions);
    }
    read();
    const onStorage = (event: StorageEvent) => { if (!event.key || event.key === POSITION_STORAGE_KEY) read(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const holdings = useMemo(() => availableCollateralHoldings(positions), [positions]);
  return { filter, update: (change: Partial<StrategyCollateralFilter>) => preferences?.update(strategy, change),
    holdings, holding: holdings.find(({ id }) => id === filter.sourceId) };
}

export function StrategyCollateralControls({ strategy, state, onChange, underlying }: {
  strategy: CollateralStrategy;
  state: ReturnType<typeof useStrategyCollateral>;
  onChange?: () => void;
  underlying?: string;
}) {
  const { filter, update, holdings, holding } = state;
  const cashSourceId = useId();
  const builtIn = usesStrategyCollateralLeg(strategy, filter.kind);
  const builtInStock = filter.kind === 'stock' && builtIn;
  const matchingHoldings = holdings.filter(({ id, leg, position }) =>
    (!underlying || position.underlying.trim() === underlying.trim() || id === filter.sourceId) &&
    (filter.kind === 'stock' ? leg.kind === 'stock' : leg.kind === 'call'));
  const patch = (change: Partial<StrategyCollateralFilter>) => {
    update(change);
    onChange?.();
  };
  return <fieldset className="flex flex-wrap items-end gap-3">
    <legend className="sr-only">تضمین پایه‌های فروش</legend>
    <label className="grid gap-1.5 text-[11px] font-bold text-muted-foreground">
      محل تضمین
      <NativeSelect className="h-10 min-w-36 bg-white" value={filter.kind} onChange={(event) => {
        patch({ kind: event.target.value as StrategyCollateralFilter['kind'], sourceId: '' });
      }}>
        {Object.entries(POSITION_COLLATERAL_LABELS).map(([kind, label]) => <NativeSelectOption key={kind} value={kind}>{label}</NativeSelectOption>)}
      </NativeSelect>
    </label>
    {filter.kind === 'cash' ? <>
      <label htmlFor={cashSourceId} className="grid gap-1.5 text-[11px] font-bold text-muted-foreground">
        مبنای مبلغ تضمین
        <NativeSelect id={cashSourceId} className="bg-white" value={filter.cashSource} onChange={(event) => {
          patch({ cashSource: event.target.value === 'manual' ? 'manual' : 'market' });
        }}>
          <NativeSelectOption value="market">برآورد از دادهٔ بازار</NativeSelectOption>
          <NativeSelectOption value="manual">مبلغ کارگزاری (دستی)</NativeSelectOption>
        </NativeSelect>
      </label>
      {filter.cashSource === 'manual' && <StrategyFilterInput groupedInteger label="وجه تضمین هر قرارداد فروشی" value={filter.cashAmount} onChange={(cashAmount) => patch({ cashAmount })} suffix="ریال" />}
      <StrategyFilterInput signed label="نرخ بهرهٔ سالانه" value={filter.annualRate} onChange={(annualRate) => patch({ annualRate })} suffix="٪" />
      <small className="basis-full text-muted-foreground">{filter.cashSource === 'market'
        ? 'برآورد با ضرایب پیش‌فرض بورس، قیمت پایانی دارایی پایه و بهترین سفارش خرید (Bid) قراردادی که می‌فروشی.'
        : 'مبلغ اعلام‌شدهٔ کارگزاری را برای هر قرارداد وارد کن.'} برای وجه بدون بهره، نرخ صفر را وارد کن.</small>
    </> : <label className="grid max-w-full gap-1.5 text-[11px] font-bold text-muted-foreground">
          {filter.kind === 'option' ? 'پایهٔ خریدِ تضمین' : 'دارایی پایهٔ فریز شده'}
          <NativeSelect className="h-10 bg-white" value={filter.sourceId} onChange={(event) => patch({ sourceId: event.target.value })}>
            <NativeSelectOption value="">{builtInStock ? 'سهمِ همین ترکیب' : builtIn ? 'کال خریدِ همین ترکیب' : 'انتخاب از موقعیت‌های من'}</NativeSelectOption>
            {matchingHoldings.map(({ id, position, leg, available }) => <NativeSelectOption key={id} value={id}>
              {leg.ticker} · {position.name} · {number.format(available)} سهم معادل آزاد
            </NativeSelectOption>)}
          </NativeSelect>
          {holding && <small>بهای خرید هر واحد {number.format(holding.unitCost)} ریال{holding.leg.kind === 'call' && ` · اعمال ${number.format(holding.leg.strike)}`}</small>}
          {!builtIn && !matchingHoldings.length && <small>پایهٔ خرید آزاد را در «موقعیت‌های من» ثبت کن.</small>}
          {filter.kind === 'option' && holding && <small>نتیجه بر اساس کال خرید هم‌سررسید با اعمال پایین‌تر و تعداد آزاد آن محدود می‌شود.</small>}
        </label>}
  </fieldset>;
}
