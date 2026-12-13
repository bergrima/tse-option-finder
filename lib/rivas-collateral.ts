import type { OptionRow } from '../domain/market';
import type { CollateralHolding, StrategyCollateralFilter } from './strategy-collateral';
import type { RivasCollateral } from './rivas-extension';
import { normalizeSymbol, normalizePersian } from './format';

export function conversionOrderCollateral(filter: StrategyCollateralFilter, holding: CollateralHolding | undefined,
  call: OptionRow, callQuantity: number): RivasCollateral | null {
  const size = call.contractSize ?? 0;
  const units = size * callQuantity;
  if (!Number.isSafeInteger(callQuantity) || callQuantity <= 0 || !Number.isSafeInteger(size) || size <= 0 ||
    !Number.isSafeInteger(units)) return null;
  if (filter.kind === 'cash') return { kind: 'cash' };
  if (filter.sourceId) {
    if (!holding || holding.id !== filter.sourceId || holding.leg.side !== 'buy' || !Number.isFinite(holding.available) || holding.available < units ||
      (holding.position.underlyingInsCode ? holding.position.underlyingInsCode !== call.underlyingInsCode
        : normalizeSymbol(holding.position.underlying) !== normalizeSymbol(call.underlying))) return null;
    if (filter.kind === 'stock' && (holding.leg.kind !== 'stock' || normalizeSymbol(holding.leg.ticker) !== normalizeSymbol(call.underlying))) return null;
    if (filter.kind === 'option' && (holding.leg.kind !== 'call' || holding.leg.contractSize !== size ||
      holding.position.expiry.replaceAll('/', '-') !== call.maturity.replaceAll('/', '-') || holding.leg.strike >= call.strikePrice)) return null;
    return { kind: filter.kind, ticker: normalizePersian(holding.leg.ticker), quantity: filter.kind === 'stock' ? units : callQuantity };
  }
  return filter.kind === 'stock' ? { kind: 'stock', ticker: normalizePersian(call.underlying), quantity: units } : null;
}

export function rivasCollateralLabel(collateral: RivasCollateral) {
  if (collateral.kind === 'cash') return 'وجه نقد';
  return `${collateral.kind === 'stock' ? 'سهم پایه' : 'موقعیت خرید'} ${collateral.ticker} · ${collateral.quantity} ${collateral.kind === 'stock' ? 'سهم' : 'قرارداد'}`;
}
