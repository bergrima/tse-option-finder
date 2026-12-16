'use client';

import type { OptionRow } from '@/domain/market';
import { EntryOrderPanel } from '@/components/entry-order-panel';
import { StrategyPayoffChart } from '@/components/strategy-payoff-chart';
import { formatJalaliMaturity } from '@/lib/strike-reach';

export function OptionSelectionDetails({ option, underlyingPrice, onClose }: { option: OptionRow; underlyingPrice: number; onClose: () => void }) {
  const breakEven = option.type === 'call' ? option.strikePrice + option.ask : option.strikePrice - option.ask;
  return <>
    <EntryOrderPanel key={option.id} option={option} active={option.ask > 0 && option.askVolume > 0 && option.daysToMaturity >= 0} onClose={onClose} />
    <StrategyPayoffChart config={{ kind: 'single-option', optionType: option.type, side: 'buy',
      title: `${option.type === 'call' ? 'Long Call' : 'Long Put'} · ${option.ticker}`,
      subtitle: `${option.underlying} · ${formatJalaliMaturity(option.maturity, option.maturityJalali)} · بدون کارمزد`,
      spotPrice: underlyingPrice, daysToMaturity: option.daysToMaturity, strike: option.strikePrice,
      premium: option.ask, capitalRequired: option.ask, entryCashflow: -option.ask, exerciseCost: 0,
      breakEven: breakEven >= 0 ? breakEven : null }}
      unavailable={option.ask <= 0 || underlyingPrice <= 0 ? 'قیمت معتبر برای نمودار در دسترس نیست.' : undefined} onClose={onClose} />
  </>;
}
