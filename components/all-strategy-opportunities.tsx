'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { getMaturityKey, type OptionRow, type UnderlyingOrderBook } from '@/domain/market';
import { requestFinancialAnalysis, type FinancialStrategy, type FinancialAnalysisItem } from '@/lib/financial-api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ArrowLeft, ArrowRight, ArrowUpDown, Check, ChevronLeft, Layers3, Search, ShieldCheck } from 'lucide-react';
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

function displayExpiry(expiry: string) {
  if (!/^20\d{2}\/\d{2}\/\d{2}$/.test(expiry)) return expiry;
  const [year, month, day] = expiry.split('/').map(Number);
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function metric(n: number | null, percent = false, isYtm = false) {
  const valid = n != null && Number.isFinite(n);
  return <span dir="ltr" className={`all-opps-number ${valid ? n > 0 ? 'all-opps-positive' : n < 0 ? 'all-opps-negative' : '' : ''}`}
    title={valid ? fmt(n, percent) : undefined}>
    {valid && isYtm && n > 1000 ? '> ۱٬۰۰۰٪' : valid ? `${n > 0 ? '+' : ''}${fmt(n, percent)}` : '—'}
  </span>;
}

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
  const scrollRef = useRef<HTMLDivElement>(null);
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
  const sortable = (key: SortKey, title: string) => <button type="button" className={sort.key === key ? 'all-opps-sort-selected' : ''} aria-label={`مرتب‌سازی بر اساس ${title}`} onClick={() => setSort(current => ({ key, desc: current.key === key ? !current.desc : true }))}>{title}<ArrowUpDown size={12} />{sort.key === key && <span>{sort.desc ? '↓' : '↑'}</span>}</button>;

  return <section className="all-opps mx-auto max-w-[1680px] px-4 py-5 sm:px-6" dir="rtl">
    <button className="all-opps-back" type="button" onClick={onBack}>بازگشت به استراتژی‌ها <ChevronLeft size={14} /></button>
    <header className="all-opps-hero">
      <div className="all-opps-heading"><span className="all-opps-icon"><Layers3 size={25} /></span><div><span className="all-opps-eyebrow">دیده‌بان فرصت‌ها · همه نمادها</span><h1 dir="ltr">{titles[strategy]}</h1><p>فرصت‌های تمام دارایی‌های پایه و سررسیدها را کنار هم مقایسه کن.</p></div></div>
      <div className="all-opps-stats"><div><span>نمادهای بررسی‌شده</span><strong>{fmt(new Set(items.map(item => item.symbol)).size)}</strong></div><div><span>ترکیب فعال</span><strong className="all-opps-positive">{fmt(items.filter(item => item.result.activeTrading).length)}</strong></div><div><span>نتیجه فیلتر</span><strong>{fmt(filtered.length)}</strong></div></div>
    </header>
    <div className="all-opps-filters">
      <label className="all-opps-field all-opps-search"><span>جست‌وجوی نماد یا اختیار</span><div><Search size={16} /><Input value={search} onChange={event => setSearch(event.target.value)} placeholder="مثلاً فملی یا ضملی…" /></div></label>
      <label className="all-opps-field"><span>انتخاب سررسید</span><NativeSelect value={expiry} onChange={event => setExpiry(event.target.value)}><NativeSelectOption value="">همه سررسیدها</NativeSelectOption>{expiries.map(date => <NativeSelectOption value={date} key={date}>{displayExpiry(date)}</NativeSelectOption>)}</NativeSelect></label>
      {strategy !== 'long-straddle' && <label className="all-opps-field all-opps-ytm"><span>حداقل YTM مؤثر</span><div><Input dir="ltr" type="number" value={minimumYtm} onChange={event => setMinimumYtm(event.target.value)} placeholder="بدون محدودیت" /><span>٪</span></div></label>}
      {(strategy === 'covered-call' || strategy === 'conversion') && <label className={`all-opps-existing ${hasExistingPosition ? 'all-opps-existing-on' : ''}`}><input type="checkbox" checked={hasExistingPosition} onChange={event => { setLoading(true); setSnapshot(null); setHasExistingPosition(event.target.checked); }} /><ShieldCheck size={19} /><span><strong>دارایی پایه را از قبل دارم</strong><small>ارزش روز، بدون کارمزد خرید مجدد · برای همه نمادها</small></span></label>}
    </div>
    {warnings.length > 0 && <details className="mb-3 rounded border border-amber-300 p-3 text-sm"><summary>{number.format(warnings.length)} نماد در این نوبت قابل محاسبه نبود</summary>{warnings.map(warning => <p key={warning}>{warning}</p>)}</details>}
    <div className="strategy-table-panel all-opps-panel">
      <div className="all-opps-table-toolbar"><span><i />{loading ? progress || 'در حال بررسی نمادها…' : `${number.format(filtered.length)} فرصت از ${number.format(items.length)} ترکیب`}</span><div><span>حرکت جدول</span><button type="button" aria-label="حرکت جدول به راست" onClick={() => scrollRef.current?.scrollBy({ left: 350, behavior: 'smooth' })}><ArrowRight size={15} /></button><button type="button" aria-label="حرکت جدول به چپ" onClick={() => scrollRef.current?.scrollBy({ left: -350, behavior: 'smooth' })}><ArrowLeft size={15} /></button></div></div>
      <div className="all-opps-scroll" ref={scrollRef}><Table className="all-opps-table"><TableHeader><TableRow>
        <TableHead>دارایی پایه</TableHead><TableHead>سررسید</TableHead><TableHead>{sortable('days', 'روز')}</TableHead><TableHead>اختیارها</TableHead><TableHead>اعمال پایه اول</TableHead>
        <TableHead>{sortable('ytm', 'YTM مؤثر سالانه')}</TableHead><TableHead>{sortable('return', 'بازده تا سررسید')}</TableHead><TableHead>{sortable('profit', 'سود هر واحد')}</TableHead><TableHead>{sortable('capital', 'هزینه خالص ورود')}</TableHead><TableHead>{sortable('volume', 'حجم قابل اجرا')}</TableHead><TableHead>وضعیت</TableHead><TableHead>بررسی</TableHead>
      </TableRow></TableHeader><TableBody>{filtered.map(item => <TableRow key={item.id} className={!item.result.activeTrading ? 'all-opps-inactive-row' : ''}>
        <TableCell className="all-opps-symbol">{item.symbol}</TableCell><TableCell><span className="all-opps-date">{displayExpiry(item.expiry)}</span></TableCell><TableCell><span className="all-opps-days">{fmt(item.days)} روز</span></TableCell><TableCell><div className="all-opps-legs">{item.legs.split(' / ').map((leg, index) => <span className={index ? 'all-opps-leg-secondary' : 'all-opps-leg-primary'} key={leg}>{leg}</span>)}</div></TableCell><TableCell className="all-opps-money">{fmt(item.strike)}</TableCell>
        <TableCell>{metric(value(item, 'ytm'), true, true)}</TableCell><TableCell>{metric(value(item, 'return'), true)}</TableCell><TableCell>{metric(value(item, 'profit'))}</TableCell><TableCell className="all-opps-money">{fmt(value(item, 'capital'))}</TableCell><TableCell className="all-opps-money">{fmt(value(item, 'volume'))}</TableCell>
        <TableCell><span title={item.result.inactiveReasons.join('\n')} className={`all-opps-status ${item.result.activeTrading ? 'all-opps-status-active' : ''}`}>{item.result.activeTrading ? <Check size={12} /> : <span>•</span>}{item.result.activeTrading ? 'فعال' : 'غیرفعال'}</span></TableCell><TableCell><Button className="all-opps-detail" variant="ghost" onClick={() => onOpen(item.symbol, item.maturity)}>جزئیات <ChevronLeft size={12} /></Button></TableCell>
      </TableRow>)}</TableBody></Table></div>
      {!loading && filtered.length === 0 && <p className="p-8 text-center text-muted-foreground">فرصتی مطابق فیلترهای انتخابی پیدا نشد.</p>}
    </div>
    <p className="all-opps-footnote">ارقام به ریال و به‌ازای هر واحد پایه‌اند. برای YTM بالاتر از ۱۰۰۰٪، مقدار دقیق با نگه‌داشتن نشانگر روی عدد نمایش داده می‌شود؛ مرتب‌سازی با مقدار واقعی انجام می‌شود. در اسپردها بازده حداکثر سناریو نمایش داده می‌شود.</p>
  </section>;
}
