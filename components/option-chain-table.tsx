'use client';

import { useState } from 'react';
import { useTerminalAppearance } from '@/components/dashboard-appearance';
import { OptionSelectionDetails } from '@/components/option-selection-details';

import { GripVertical } from 'lucide-react';
import type { OptionPair, OptionRow } from '@/domain/market';
import { formatNumber } from '@/lib/format';
import { useColumnLayout } from '@/hooks/use-column-layout';
import { ChainHead, OptionCell, QuoteCell, QuoteRatioCell, chainColumnLabels } from '@/components/option-chain-cells';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Field = keyof typeof chainColumnLabels;
const putColumns = (['ticker', 'lastPrice', 'bid', 'bidRatio', 'ask', 'askRatio', 'volume', 'openInterest'] as const)
  .map(id => ({ column: { id }, label: chainColumnLabels[id] }));
const callColumns = (['openInterest', 'volume', 'bid', 'bidRatio', 'ask', 'askRatio', 'lastPrice', 'ticker'] as const)
  .map(id => ({ column: { id }, label: chainColumnLabels[id] }));

function SideCell({ field, option, underlyingPrice, className }: {
  field: Field;
  option?: OptionRow;
  underlyingPrice: number;
  className: string;
}) {
  if (field === 'bid' || field === 'ask') return <QuoteCell value={option?.[field]}
    volume={option?.[field === 'bid' ? 'bidVolume' : 'askVolume']} tone={field} className={className} />;
  if (field === 'bidRatio' || field === 'askRatio') {
    const tone = field === 'bidRatio' ? 'bid' : 'ask';
    return <QuoteRatioCell value={option?.[tone]} underlyingPrice={underlyingPrice} tone={tone} className={className} />;
  }
  return <OptionCell option={option} field={field} className={`${field === 'ticker' ? 'symbol-cell' : ''} ${className}`} />;
}

export function OptionChainTable({ pairs, underlyingPrice, closestStrike }: {
  pairs: OptionPair[];
  underlyingPrice: number;
  closestStrike: number | null;
}) {
  const terminal = useTerminalAppearance();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = pairs.flatMap(pair => [pair.call, pair.put]).find(option => option?.id === selectedId);
  const putLayout = useColumnLayout('option-finder:columns:chain:put', putColumns.map(item => item.column.id));
  const callLayout = useColumnLayout('option-finder:columns:chain:call', callColumns.map(item => item.column.id));
  const orderedPuts = putLayout.sort(putColumns);
  const orderedCalls = callLayout.sort(callColumns);

  return <>
    {terminal && selected && <OptionSelectionDetails option={selected} underlyingPrice={underlyingPrice} onClose={() => setSelectedId(null)} />}
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground" dir="rtl">
      <span>برای جابه‌جایی ستون‌ها، عنوانشان را داخل بخش کال یا پوت بکش. ترتیب انتخابی ذخیره می‌شود.</span>
      <Button variant="ghost" size="sm" onClick={() => { putLayout.reset(); callLayout.reset(); }}>ترتیب اولیه ستون‌ها</Button>
    </div>
    <div id="chain-table-scroll" className="table-scroll chain-table-scroll max-h-[76vh]">
      <Table className="chain-table min-w-[1800px] text-sm" dir="ltr">
        <TableHeader className="chain-table-head">
          <TableRow className="chain-group-head hover:bg-transparent">
            <TableHead colSpan={putColumns.length} className="h-11 border-b border-amber-200 bg-amber-50/95 text-center text-amber-800">
              اختیار فروش <span className="font-normal opacity-60">PUT</span>
            </TableHead>
            <TableHead rowSpan={2} className="strike-head w-28 min-w-28 text-center">قیمت اعمال</TableHead>
            <TableHead colSpan={callColumns.length} className="h-11 border-b border-blue-200 bg-blue-50/95 text-center text-blue-800">
              اختیار خرید <span className="font-normal opacity-60">CALL</span>
            </TableHead>
          </TableRow>
          <TableRow className="chain-columns hover:bg-transparent">
            {orderedPuts.map(({ column, label }) => <ChainHead key={`put.${column.id}`} {...putLayout.headerProps(column.id)}
              className="cursor-grab select-none active:cursor-grabbing focus-visible:outline-2"
              title="برای جابه‌جایی بکش؛ یا Alt و کلیدهای جهت چپ و راست را بزن">
              <span className="inline-flex items-center gap-1"><GripVertical className="size-3 opacity-50" aria-hidden="true" />{label}</span>
            </ChainHead>)}
            {orderedCalls.map(({ column, label }) => <ChainHead key={`call.${column.id}`} {...callLayout.headerProps(column.id)}
              className="cursor-grab select-none active:cursor-grabbing focus-visible:outline-2"
              title="برای جابه‌جایی بکش؛ یا Alt و کلیدهای جهت چپ و راست را بزن">
              <span className="inline-flex items-center gap-1"><GripVertical className="size-3 opacity-50" aria-hidden="true" />{label}</span>
            </ChainHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {pairs.map(pair => {
            const isAtm = pair.strikePrice === closestStrike;
            const callClass = underlyingPrice > pair.strikePrice ? 'call-itm' : '';
            const putClass = underlyingPrice < pair.strikePrice ? 'put-itm' : '';
            return <TableRow key={pair.strikePrice} className={`chain-row ${isAtm ? 'atm-row' : ''}`} tabIndex={terminal ? 0 : undefined}
              aria-selected={terminal ? selectedId === pair.call?.id || selectedId === pair.put?.id : undefined}
              onClick={terminal ? (event) => { if ((event.target as HTMLElement).closest('button, input, select, a')) return; const index = (event.target as HTMLElement).closest('td')?.cellIndex ?? orderedPuts.length; setSelectedId((index < orderedPuts.length ? pair.put ?? pair.call : pair.call ?? pair.put)?.id ?? null); } : undefined}
              onKeyDown={terminal ? (event) => { if (event.key === 'Enter' && event.target === event.currentTarget) setSelectedId((pair.call ?? pair.put)?.id ?? null); } : undefined}>
              {orderedPuts.map(({ column }) => <SideCell key={`put.${column.id}`} field={column.id} option={pair.put}
                underlyingPrice={underlyingPrice} className={putClass} />)}
              <TableCell className="strike-cell">{isAtm && <span className="atm-badge">ATM</span>}<span>{formatNumber(pair.strikePrice)}</span></TableCell>
              {orderedCalls.map(({ column }) => <SideCell key={`call.${column.id}`} field={column.id} option={pair.call}
                underlyingPrice={underlyingPrice} className={callClass} />)}
            </TableRow>;
          })}
        </TableBody>
      </Table>
    </div>
  </>;
}
