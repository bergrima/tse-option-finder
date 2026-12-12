import type { OptionRow } from '../domain/market';
import { positionExerciseCosts, positionLegEntry, type PositionAssetKind, type PositionLeg } from './positions';
import type { StrategyCollateralQuote } from './strategy-collateral';

export function sizeBullCallByMaxLoss(long: OptionRow, short: OptionRow, budget: number, assetKind: PositionAssetKind, collateral?: StrategyCollateralQuote) {
  const size = long.contractSize ?? 0;
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isSafeInteger(size) || size <= 0 ||
    short.contractSize !== size || long.strikePrice >= short.strikePrice ||
    long.ask <= 0 || short.bid <= 0) return null;
  const depth = Math.max(0, Math.floor(Math.min(long.askVolume, short.bidVolume, collateral?.capacity ?? Infinity)));
  const leg = (option: OptionRow, side: 'buy' | 'sell', quantity: number): PositionLeg => ({
    id: option.id, kind: 'call', side, ticker: option.ticker, quantity,
    contractSize: size, strike: option.strikePrice,
    entryPrice: side === 'buy' ? option.ask : option.bid,
    entryMode: 'auto', market: option.market, entryFee: 0,
    exerciseFee: 0, manualMark: null,
  });
  const at = (quantity: number) => {
    const buy = positionLegEntry({}, leg(long, 'buy', quantity));
    const sell = positionLegEntry({}, leg(short, 'sell', quantity));
    const debit = buy.netAmount - sell.netAmount;
    const longExercise = positionExerciseCosts({ assetKind }, leg(long, 'buy', quantity)).total;
    const shortExercise = positionExerciseCosts({ assetKind }, leg(short, 'sell', quantity)).total;
    const width = (short.strikePrice - long.strikePrice) * quantity * size;
    const interest = (collateral?.interest ?? 0) * quantity;
    return {
      quantity, buyPayment: buy.netAmount, sellProceeds: sell.netAmount,
      maxLoss: Math.max(0, Math.max(debit, debit + longExercise, debit + longExercise + shortExercise - width) - interest),
      maxProfit: width - debit - longExercise - shortExercise + interest,
    };
  };
  let low = 0;
  let high = depth;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (at(middle).maxLoss <= budget) low = middle;
    else high = middle - 1;
  }
  return { ...at(low), depth, oneSpreadLoss: at(1).maxLoss, contractSize: size };
}
