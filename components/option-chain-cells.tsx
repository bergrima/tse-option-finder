import type { HTMLAttributes } from 'react';
import { Activity } from 'lucide-react';
import type { OptionRow } from '@/domain/market';
import { formatNumber, formatPercent, normalizePersian } from '@/lib/format';
import { TableCell, TableHead } from '@/components/ui/table';

export function ChainChartCell({ option, className, onOpen }: { option?: OptionRow; className: string; onOpen: (id: string) => void }) {
  return (
    <TableCell className={`border-x border-slate-100 px-2 text-center ${className}`}>
      {option ? (
        <button type="button" className="chart-button chart-button-blue" aria-label={`نمودار سود و زیان ${normalizePersian(option.ticker)}`} onClick={() => onOpen(option.id)}>
          <Activity aria-hidden="true" />
          <span>چارت</span>
        </button>
      ) : '—'}
    </TableCell>
  );
}

export function ChainHead({ children, className = '', ...props }: HTMLAttributes<HTMLTableCellElement>) {
  return (
    <TableHead {...props} className={`h-9 bg-slate-50/95 px-2 text-center text-[10px] font-bold text-slate-500 ${className}`}>
      {children}
    </TableHead>
  );
}

export const chainColumnLabels = {
  chart: 'چارت',
  ticker: 'نماد',
  lastPrice: 'آخرین',
  bid: 'قیمت تقاضا',
  bidRatio: 'Bid / قیمت پایه',
  ask: 'قیمت عرضه',
  askRatio: 'Ask / قیمت پایه',
  volume: 'حجم معاملات',
  openInterest: 'موقعیت باز',
};

export const callChainColumnLabels = { ...chainColumnLabels, bidRatio: 'Bid / قیمت پایه' };

export function OptionCell({ option, field, className = '' }: {
  option?: OptionRow;
  field: 'ticker' | 'lastPrice' | 'volume' | 'openInterest';
  className?: string;
}) {
  const value = option?.[field];
  return (
    <TableCell className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}>
      {typeof value === 'number' ? formatNumber(value) : normalizePersian(value ?? '—')}
    </TableCell>
  );
}

export function QuoteCell({ value, volume, tone, className = '' }: {
  value?: number;
  volume?: number;
  tone: 'bid' | 'ask';
  className?: string;
}) {
  return (
    <TableCell className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}>
      <span className={tone === 'bid' ? 'quote-bid' : 'quote-ask'}>{formatNumber(value)}</span>
      {volume !== undefined && <span className="quote-depth-volume">حجم سرخط: {formatNumber(volume)}</span>}
    </TableCell>
  );
}

function quoteRatio(value: number | undefined, underlyingPrice: number) {
  return value !== undefined && Number.isFinite(value) && value > 0 &&
    Number.isFinite(underlyingPrice) && underlyingPrice > 0 ? (value / underlyingPrice) * 100 : NaN;
}

export function QuoteRatioCell({ value, underlyingPrice, tone, className = '' }: {
  value?: number;
  underlyingPrice: number;
  tone: 'bid' | 'ask';
  className?: string;
}) {
  const ratio = quoteRatio(value, underlyingPrice);
  return (
    <TableCell className={`h-11 border-x border-slate-100 px-2 text-center tabular-nums ${className}`}>
      <span className={tone === 'bid' ? 'quote-bid' : 'quote-ask'}>{formatPercent(ratio)}</span>
    </TableCell>
  );
}
