'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { getMaturityKey, type OptionRow, type UnderlyingOrderBook } from '@/domain/market';
import { requestFinancialAnalysis, type FinancialStrategy, type FinancialAnalysisItem } from '@/lib/financial-api';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Opportunity = {
  id: string;
  symbol: string;
  maturity: string;
  expiry: string;
  days: number;
  legs: string;
  strike: number;
  result: FinancialAnalysisItem;
};
type SortKey = 'ytm' | 'return' | 'profit' | 'capital' | 'volume' | 'days';
const EMPTY_ITEMS: Opportunity[] = [];
const titles: Record<FinancialStrategy, string> = {
  'covered-call': 'Covered Call',
  conversion: 'Conversion',
  'bull-call-spread': 'Bull Call Spread',
  'bear-call-spread': 'Bear Call Spread',
  'long-straddle': 'Long Straddle',
};
const number = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
const fmt = (n: number | null | undefined, percent = false) =>
  n == null || !Number.isFinite(n) ? '—' : `${number.format(n)}${percent ? '٪' : ''}`;

function value(item: Opportunity, key: SortKey): number | null {
  const r = item.result;
  switch (key) {
    case 'ytm': return r.ytmPercent;
    case 'return': return r.returnPercent ?? r.maxReturnPercent;
    case 'profit': return r.profit ?? (r.entryCost != null && r.maxReturnPercent != null
      ? (r.maxLoss ?? r.entryCost) * r.maxReturnPercent / 100 : null);
    case 'capital': return r.netInvestment ?? r.totalPremium ?? r.entryCost;
    case 'volume': return r.executableVolume;
    case 'days': return item.days;
  }
}

export function AllStrategyOpportunities({ rows, strategy, onlyActive, onBack, onOpen }: {
  rows: OptionRow[];
  strategy: FinancialStrategy;
  onlyActive: boolean;
  onBack: () => void;
  onOpen: (symbol: string, maturity: string) => void;
}) {
  const latestRows = useRef(rows);
  useEffect(() => { latestRows.current = rows; }, [rows]);
  const [snapshot, setSnapshot] = useState<{ strategy: FinancialStrategy; items: Opportunity[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [progress, setProgress] = useState('');
  const [hasExistingPosition, setHasExistingPosition] = useState(false);
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState('');
  const [minimumYtm, setMinimumYtm] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'ytm', desc: true });

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let first = true;
    async function refresh() {
      const groups = new Map<string, OptionRow[]>();
      for (const row of latestRows.current) {
        const group = groups.get(row.underlyingInsCode) ?? [];
        group.push(row);
        groups.set(row.underlyingInsCode, group);
      }
      const queue = [...groups.values()];
      const next: Opportunity[] = [];
      const errors: string[] = [];
      let cursor = 0;
      let completed = 0;
      async function worker() {
        while (!controller.signal.aborted && cursor < queue.length) {
          const symbolRows = queue[cursor++];
          const symbol = symbolRows[0].underlying;
          try {
            const response = await fetch(`/api/underlying-quote?insCode=${symbolRows[0].underlyingInsCode}`, { signal: controller.signal, cache: 'no-store' });
            const quote = await response.json() as UnderlyingOrderBook & { error?: string };
            if (!response.ok || !quote.assetKind) throw new Error(quote.error || 'نوع دارایی مشخص نیست');
            const maturities = new Map<string, OptionRow[]>();
            for (const row of symbolRows) {
              if (row.daysToMaturity <= 0) continue;
              const key = getMaturityKey(row);
              const group = maturities.get(key) ?? [];
              group.push(row);
              maturities.set(key, group);
            }
            const symbolItems: Opportunity[] = [];
            for (const [maturity, options] of maturities) {
              const results = await requestFinancialAnalysis({
                strategy, options, maturityKey: maturity,
                underlying: { ask: quote.ask, askVolume: quote.askVolume, spot: quote.last, assetKind: quote.assetKind,
                  buyBlockedReason: quote.buyBlockedReason,
                  hasExistingPosition: hasExistingPosition && (strategy === 'conversion' || strategy === 'covered-call') },
              }, controller.signal);
              const byId = new Map(options.map(row => [row.id, row]));
              for (const result of results) {
                const primary = byId.get(result.optionId ?? result.callOptionId ?? result.longOptionId ?? '');
                if (!primary) continue;
                const secondary = byId.get(result.putOptionId ?? result.shortOptionId ?? '');
                symbolItems.push({ id: `${strategy}:${primary.id}:${secondary?.id ?? ''}`, symbol, maturity,
                  expiry: primary.maturityJalali || primary.maturity, days: primary.daysToMaturity,
                  legs: `${primary.ticker}${secondary ? ` / ${secondary.ticker}` : ''}`,
                  strike: primary.strikePrice, result });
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
      setSnapshot({ strategy, items: next });
      setWarnings(errors);
      setLoading(false);
      first = false;
      // Complete each scan before scheduling another; polling never clears the table.
      timer = setTimeout(() => { void refresh(); }, 1000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [strategy, hasExistingPosition]);

  const items = snapshot?.strategy === strategy ? snapshot.items : EMPTY_ITEMS;
  const expiries = [...new Set(items.map(item => item.expiry))].sort();
  const filtered = useMemo(() => {
    const normalize = (s: string) => s.replaceAll('ي', 'ی').replaceAll('ك', 'ک').trim();
    return items.filter(item => (!onlyActive || item.result.activeTrading) &&
      (!expiry || item.expiry === expiry) &&
      normalize(`${item.symbol} ${item.legs}`).includes(normalize(search)) &&
      (!minimumYtm.trim() || (item.result.ytmPercent != null && item.result.ytmPercent >= Number(minimumYtm))))
      .sort((a, b) => {
        const av = value(a, sort.key), bv = value(b, sort.key);
        if (av == null || !Number.isFinite(av)) return bv == null ? a.id.localeCompare(b.id) : 1;
        if (bv == null || !Number.isFinite(bv)) return -1;
        return (sort.desc ? bv - av : av - bv) || a.id.localeCompare(b.id);
      });
  }, [items, onlyActive, expiry, search, minimumYtm, sort]);
  const sortable = (key: SortKey, title: string) => <button type="button" onClick={() => setSort(current => ({ key, desc: current.key === key ? !current.desc : true }))}>{title} {sort.key === key ? sort.desc ? '↓' : '↑' : '↕'}</button>;

  return <section className="mx-auto max-w-[1680px] px-4 py-5 sm:px-6" dir="rtl">
    <Button variant="ghost" onClick={onBack}>بازگشت به استراتژی‌ها</Button>
    <h1 className="my-4 text-2xl font-bold">{titles[strategy]} · همه نمادها</h1>
    <div className="mb-4 flex flex-wrap items-center gap-4">
      <label>جست‌وجو <input className="rounded border bg-background p-2" value={search} onChange={event => setSearch(event.target.value)} placeholder="نام نماد یا اختیار" /></label>
      <label>سررسید <select className="rounded border bg-background p-2" value={expiry} onChange={event => setExpiry(event.target.value)}><option value="">همه سررسیدها</option>{expiries.map(date => <option key={date}>{date}</option>)}</select></label>
      {strategy !== 'long-straddle' && <label>حداقل YTM٪ <input className="w-28 rounded border bg-background p-2" type="number" value={minimumYtm} onChange={event => setMinimumYtm(event.target.value)} /></label>}
      {(strategy === 'covered-call' || strategy === 'conversion') && <label className="flex items-center gap-2"><input type="checkbox" checked={hasExistingPosition} onChange={event => { setLoading(true); setSnapshot(null); setHasExistingPosition(event.target.checked); }} />دارایی پایه را از قبل دارم (برای همه نمادها)</label>}
      <span className="text-sm text-muted-foreground">{loading ? progress || 'در حال بررسی نمادها…' : `${number.format(filtered.length)} فرصت از ${number.format(items.length)} ترکیب`}</span>
    </div>
    {warnings.length > 0 && <details className="mb-3 rounded border border-amber-300 p-3 text-sm"><summary>{number.format(warnings.length)} نماد در این نوبت قابل محاسبه نبود</summary>{warnings.map(warning => <p key={warning}>{warning}</p>)}</details>}
    <div className="strategy-table-panel overflow-x-auto">
      <Table><TableHeader><TableRow>
        <TableHead>دارایی پایه</TableHead><TableHead>سررسید</TableHead><TableHead>{sortable('days', 'روز')}</TableHead><TableHead>اختیارها</TableHead><TableHead>اعمال پایه اول</TableHead>
        <TableHead>{sortable('ytm', 'YTM مؤثر سالانه')}</TableHead><TableHead>{sortable('return', 'بازده تا سررسید')}</TableHead><TableHead>{sortable('profit', 'سود هر واحد')}</TableHead><TableHead>{sortable('capital', 'هزینه خالص ورود')}</TableHead><TableHead>{sortable('volume', 'حجم قابل اجرا')}</TableHead><TableHead>وضعیت</TableHead><TableHead>بررسی</TableHead>
      </TableRow></TableHeader><TableBody>{filtered.map(item => <TableRow key={item.id}>
        <TableCell className="font-bold">{item.symbol}</TableCell><TableCell>{item.expiry}</TableCell><TableCell>{fmt(item.days)}</TableCell><TableCell className="whitespace-nowrap">{item.legs}</TableCell><TableCell>{fmt(item.strike)}</TableCell>
        <TableCell dir="ltr">{fmt(value(item, 'ytm'), true)}</TableCell><TableCell dir="ltr">{fmt(value(item, 'return'), true)}</TableCell><TableCell>{fmt(value(item, 'profit'))}</TableCell><TableCell>{fmt(value(item, 'capital'))}</TableCell><TableCell>{fmt(value(item, 'volume'))}</TableCell>
        <TableCell><span title={item.result.inactiveReasons.join('\n')} className={item.result.activeTrading ? 'text-emerald-700' : 'text-muted-foreground'}>{item.result.activeTrading ? 'فعال' : 'غیرفعال'}</span></TableCell><TableCell><Button variant="ghost" onClick={() => onOpen(item.symbol, item.maturity)}>جزئیات</Button></TableCell>
      </TableRow>)}</TableBody></Table>
      {!loading && filtered.length === 0 && <p className="p-8 text-center text-muted-foreground">فرصتی مطابق فیلترهای انتخابی پیدا نشد.</p>}
    </div>
    <p className="mt-3 text-xs text-muted-foreground">همه نمادها و سررسیدهای دارای داده بررسی می‌شوند. ارقام ریال به‌ازای هر واحد پایه‌اند؛ در اسپردها بازده حداکثر سناریو نمایش داده می‌شود. به‌روزرسانی خودکار پس از تکمیل هر بررسی انجام می‌شود.</p>
  </section>;
}
