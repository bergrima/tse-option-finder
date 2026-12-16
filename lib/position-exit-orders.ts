import type { OptionRow, UnderlyingOrderBook } from '../domain/market';
import type { currentPositionValue, OptionPosition } from './positions';
import type { RivasOrder } from './rivas-extension';

export type PositionExitOrder = {
  key: string;
  order: RivasOrder;
  kind: 'stock' | 'call' | 'put' | 'fund';
  option?: OptionRow;
  insCode?: string;
};

// Reuse the exact matched quotes and quantities behind the live exit calculation.
export function positionExitOrders(
  position: OptionPosition,
  current: ReturnType<typeof currentPositionValue>,
  fundBook?: UnderlyingOrderBook,
): PositionExitOrder[] {
  const drafts = new Map<string, PositionExitOrder>();
  for (const { leg, marketPrice, quote } of current.legs) {
    const side = leg.side === 'buy' ? 'sell' : 'buy';
    const option = quote && 'ticker' in quote ? quote : undefined;
    const key = JSON.stringify([leg.kind, option?.id ?? leg.ticker, side]);
    const existing = drafts.get(key);
    if (existing) existing.order.quantity += leg.quantity;
    else drafts.set(key, {
      key, kind: leg.kind, option,
      insCode: leg.kind === 'stock' ? position.underlyingInsCode : undefined,
      order: { side, ticker: leg.ticker, price: marketPrice ?? 0, quantity: leg.quantity },
    });
  }
  const holding = position.fixedIncome?.holding;
  if (holding) drafts.set('fund', {
    key: 'fund', kind: 'fund', insCode: fundBook?.insCode,
    order: { side: 'sell', ticker: holding.symbol, price: fundBook?.bid ?? 0, quantity: holding.units },
  });
  // Buy back short legs before selling the assets that may secure them.
  return [...drafts.values()].sort((a, b) => Number(a.order.side === 'sell') - Number(b.order.side === 'sell'));
}
