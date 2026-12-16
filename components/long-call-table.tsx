'use client';

import { useTerminalAppearance } from '@/components/dashboard-appearance';
import { EntryOrderPanel } from '@/components/entry-order-panel';

import { useState } from 'react';
import { Activity, GripVertical } from 'lucide-react';
import type { OptionRow } from '@/domain/market';
import { useColumnLayout } from '@/hooks/use-column-layout';
import { longCallMetrics } from '@/lib/long-call';
import { formatNumber, formatSignedPercent, normalizePersian } from '@/lib/format';
import { formatJalaliMaturity } from '@/lib/strike-reach';
import { StrategyPayoffChart } from '@/components/strategy-payoff-chart';
import { ChainHead, OptionCell, QuoteCell, QuoteRatioCell, chainColumnLabels } from '@/components/option-chain-cells';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/components/ui/table';

const labels = { ...chainColumnLabels, chart: 'چارت', strike: 'قیمت اعمال', breakEven: 'قیمت سربه‌سر', distance: 'فاصله تا سربه‌سر' };
const columns = (['chart', 'ticker', 'strike', 'bid', 'bidRatio', 'ask', 'askRatio', 'breakEven', 'distance', 'volume', 'openInterest'] as const)
  .map(id => ({ column: { id }, label: labels[id] }));

export function LongCallTable({ rows, underlyingPrice }: { rows: OptionRow[]; underlyingPrice: number }) {
  const terminal = useTerminalAppearance();
  const [chartId, setChartId] = useState<string | null>(null);
  const layout = useColumnLayout('option-finder:columns:long-call', columns.map(item => item.column.id));
  const ordered = layout.sort(columns);
  const calls = rows.filter(row => row.type === 'call').sort((a, b) => a.strikePrice - b.strikePrice || a.ticker.localeCompare(b.ticker));
  const selected = calls.find(option => option.id === chartId);
  const selectedMetrics = selected && longCallMetrics(selected.strikePrice, selected.ask, underlyingPrice);
  return <>
    {terminal && selected && <EntryOrderPanel key={selected.id} option={selected} active={selected.ask > 0 && selected.askVolume > 0} onClose={() => setChartId(null)} />}
    {selected && selectedMetrics &&
      <StrategyPayoffChart
        config={{
          kind: 'single-option', optionType: 'call', side: 'buy',
          title: `Long Call · ${normalizePersian(selected.ticker)}`,
          subtitle: `${normalizePersian(selected.underlying)} · سررسید ${formatJalaliMaturity(selected.maturity, selected.maturityJalali)} · سود و زیان به ازای هر واحد، بدون کارمزد`,
          spotPrice: underlyingPrice, daysToMaturity: selected.daysToMaturity,
          strike: selected.strikePrice, premium: selected.ask,
          capitalRequired: selected.ask, entryCashflow: -selected.ask, exerciseCost: 0,
          breakEven: Number.isFinite(selectedMetrics.breakEven) ? selectedMetrics.breakEven : null,
        }}
        unavailable={!Number.isFinite(selectedMetrics.breakEven) || !Number.isFinite(underlyingPrice) || underlyingPrice <= 0
          ? 'قیمت Ask یا قیمت دارایی پایه معتبر برای نمایش چارت در دسترس نیست.' : undefined}
        onClose={() => setChartId(null)}
      />
    }
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground" dir="rtl">
      <span>ستون‌ها را برای جابه‌جایی بکش؛ ترتیب انتخابی ذخیره می‌شود.</span>
      <Button variant="ghost" size="sm" onClick={layout.reset}>ترتیب اولیه ستون‌ها</Button>
    </div>
    <div id="chain-table-scroll" className="table-scroll chain-table-scroll max-h-[76vh]">
      <Table className="chain-table min-w-[1150px] text-sm" dir="rtl">
        <TableHeader className="chain-table-head"><TableRow className="chain-columns hover:bg-transparent">
          {ordered.map(({ column, label }) => <ChainHead key={column.id} {...layout.headerProps(column.id)}
            className="cursor-grab select-none" title="برای جابه‌جایی بکش؛ یا Alt و کلیدهای جهت چپ و راست را بزن">
            <span className="inline-flex items-center gap-1"><GripVertical className="size-3 opacity-50" aria-hidden="true" />{label}</span>
          </ChainHead>)}
        </TableRow></TableHeader>
        <TableBody>{calls.map(option => {
          const metrics = longCallMetrics(option.strikePrice, option.ask, underlyingPrice);
          const className = underlyingPrice > option.strikePrice ? 'call-itm' : '';
          return <TableRow key={option.id} className="chain-row" tabIndex={terminal ? 0 : undefined} aria-selected={terminal ? chartId === option.id : undefined}
            onClick={terminal ? (event) => { if (!(event.target as HTMLElement).closest('button, input, select, a')) setChartId(option.id); } : undefined}
            onKeyDown={terminal ? (event) => { if (event.key === 'Enter' && event.target === event.currentTarget) setChartId(option.id); } : undefined}>{ordered.map(({ column }) => {
            const field = column.id;
            if (field === 'chart') return <TableCell key={field} className={`px-2 text-center ${className}`}>
              <button type="button" className="chart-button chart-button-blue" aria-label={`نمودار سود و زیان ${normalizePersian(option.ticker)}`}
                aria-pressed={chartId === option.id} onClick={() => setChartId(option.id)}>
                <Activity aria-hidden="true" /><span>چارت</span>
              </button>
            </TableCell>;
            if (field === 'bid' || field === 'ask') return <QuoteCell key={field} value={option[field]} volume={option[field === 'bid' ? 'bidVolume' : 'askVolume']} tone={field} className={className} />;
            if (field === 'bidRatio' || field === 'askRatio') {
              const tone = field === 'bidRatio' ? 'bid' : 'ask';
              return <QuoteRatioCell key={field} value={option[tone]} underlyingPrice={underlyingPrice} tone={tone} className={className} />;
            }
            if (field === 'strike' || field === 'breakEven' || field === 'distance') return <TableCell key={field} className={`h-11 px-2 text-center tabular-nums ${className}`}>
              <span dir="ltr">{field === 'distance' ? formatSignedPercent(metrics.distancePercent) : formatNumber(field === 'strike' ? option.strikePrice : metrics.breakEven)}</span>
            </TableCell>;
            return <OptionCell key={field} option={option} field={field} className={className} />;
          })}</TableRow>;
        })}</TableBody>
      </Table>
      {!calls.length && <p className="p-8 text-center text-sm text-muted-foreground">قرارداد کالی برای این سررسید وجود ندارد.</p>}
    </div>
  </>;
}
