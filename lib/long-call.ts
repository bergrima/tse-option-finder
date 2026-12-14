import { percentDistance } from './format';

/** User's Ask-based expiry breakeven, without adding commissions. */
export function longCallMetrics(strike: number, ask: number, spot: number) {
  const breakEven = Number.isFinite(strike) && strike > 0 && Number.isFinite(ask) && ask > 0
    ? strike + ask : Number.NaN;
  return {
    breakEven,
    distancePercent: Number.isFinite(spot) && spot > 0 ? percentDistance(breakEven, spot) : Number.NaN,
  };
}
