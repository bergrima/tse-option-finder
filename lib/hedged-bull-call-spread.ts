import type { OptionRow } from '../domain/market';
import type { StrategyCollateralQuote } from './strategy-collateral';
import {
  POSITION_FEES,
  LABKHAND_DAILY_RATE_PERCENT,
  fixedIncomeNetReturn,
  positionExerciseCosts,
  positionLegEntry,
  type PositionAssetKind,
  type PositionLeg,
} from './positions';

export function isHedgedSpreadActive(long: OptionRow, short: OptionRow, quantity: number) {
  return quantity > 0 &&
    long.bid > 0 && short.ask > 0 &&
    long.bidVolume > 0 && short.askVolume > 0;
}

export type BullCallPayoff = {
  longStrike: number;
  shortStrike: number;
  units: number;
  entryCost: number;
  longExerciseCost: number;
  shortExerciseCost: number;
};

export function bullCallPayoffAt(
  spread: BullCallPayoff,
  price: number,
  afterStrike = false,
) {
  const {
    longStrike,
    shortStrike,
    units,
    entryCost,
    longExerciseCost,
    shortExerciseCost,
  } = spread;
  const intrinsic = Math.max(0, Math.min(price, shortStrike) - longStrike);
  const exercised = (strike: number) =>
    price > strike || (afterStrike && price === strike);
  return (
    intrinsic * units -
    entryCost -
    (exercised(longStrike) ? longExerciseCost : 0) -
    (exercised(shortStrike) ? shortExerciseCost : 0)
  );
}

export function sizeHedgedBullCallSpread(
  long: OptionRow,
  short: OptionRow,
  assetKind: PositionAssetKind,
  capital: number,
  accrualDays: number,
  dailyRate = LABKHAND_DAILY_RATE_PERCENT / 100,
  collateral?: StrategyCollateralQuote,
) {
  const size = long.contractSize ?? 0;
  const days = long.daysToMaturity;
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size !== short.contractSize ||
    !Number.isSafeInteger(capital) ||
    capital <= 0 ||
    !Number.isFinite(days) ||
    days < 0 ||
    !Number.isSafeInteger(accrualDays) ||
    accrualDays < 0 ||
    !Number.isFinite(dailyRate) ||
    dailyRate <= -1 ||
    !Number.isFinite(long.ask) ||
    !Number.isFinite(short.bid) ||
    short.bid <= 0 ||
    long.ask < short.bid ||
    !Number.isFinite(long.strikePrice) ||
    !Number.isFinite(short.strikePrice) ||
    long.strikePrice <= 0 ||
    long.strikePrice >= short.strikePrice
  )
    return null;

  const netRate = fixedIncomeNetReturn(accrualDays, dailyRate);
  if (!Number.isFinite(netRate * capital)) return null;
  const collateralPerContract = collateral?.capital ?? 0;
  const interestPerContract = collateral?.interest ?? 0;
  const collateralCapacity = collateral?.capacity ?? Infinity;
  const entryDepth = Math.min(long.askVolume, short.bidVolume);
  const marketCapacity = Number.isFinite(entryDepth)
    ? Math.max(0, Math.floor(entryDepth))
    : 0;
  const profile = { assetKind };
  const longLeg: PositionLeg = {
    id: long.id,
    ticker: long.ticker,
    kind: 'call',
    side: 'buy',
    quantity: 0,
    contractSize: size,
    strike: long.strikePrice,
    entryPrice: long.ask,
    entryMode: 'auto',
    market: long.market,
    entryFee: 0,
    exerciseFee: 0,
    manualMark: null,
  };
  const shortLeg: PositionLeg = {
    ...longLeg,
    id: short.id,
    ticker: short.ticker,
    side: 'sell',
    strike: short.strikePrice,
    entryPrice: short.bid,
    market: short.market,
  };

  function atQuantity(quantity: number) {
    const buy = { ...longLeg, quantity };
    const sell = { ...shortLeg, quantity };
    const buyEntry = positionLegEntry(profile, buy);
    const sellEntry = positionLegEntry(profile, sell);
    const spread: BullCallPayoff = {
      longStrike: buy.strike,
      shortStrike: sell.strike,
      units: quantity * size,
      entryCost: -buyEntry.cashflow - sellEntry.cashflow,
      longExerciseCost: positionExerciseCosts(profile, buy).total,
      shortExerciseCost: positionExerciseCosts(profile, sell).total,
    };
    const unexercisedProfit = bullCallPayoffAt(spread, 0);
    const settlementProfit = bullCallPayoffAt(spread, spread.shortStrike, true);
    const chartPayoffs = [
      unexercisedProfit,
      bullCallPayoffAt(spread, spread.longStrike, true),
      bullCallPayoffAt(spread, spread.shortStrike),
      settlementProfit,
    ];
    const collateralCapital = collateralPerContract * quantity;
    const collateralInterest = interestPerContract * quantity;
    const fixedIncomeCapital = capital - spread.entryCost - collateralCapital;
    const fixedIncomeProfit = fixedIncomeCapital * netRate;
    const otherProfit = fixedIncomeProfit + collateralInterest;
    return {
      quantity,
      spread,
      fixedIncomeCapital,
      fixedIncomeProfit,
      collateralCapital,
      collateralInterest,
      longOrderPayment: buyEntry.netAmount,
      shortOrderProceeds: sellEntry.netAmount,
      entryFees: buyEntry.fee + sellEntry.fee,
      minProfit: unexercisedProfit + otherProfit,
      maxProfit: settlementProfit + otherProfit,
      chartMinProfit: Math.min(...chartPayoffs) + otherProfit,
      chartMaxProfit: Math.max(...chartPayoffs) + otherProfit,
    };
  }

  // The gross debit bounds the affordable quantity. Rounded fees increase
  // with size, so test the actual cashflows when finding the last feasible lot.
  const grossDebit = (long.ask - short.bid) * size;
  let low = 0;
  const largestNotional = Math.max(long.ask, short.strikePrice) * size;
  // An out-of-the-money spread loses its entry cost even before exercise fees.
  const costBound = netRate > 0 ? (capital / (1 + netRate)) * netRate : 0;
  const perContractCommitment = grossDebit + collateralPerContract;
  const affordableBound = interestPerContract > 0
    ? Math.floor(capital / perContractCommitment)
    : grossDebit > 0 ? Math.ceil(costBound / grossDebit) : Infinity;
  let high = Math.min(
    affordableBound,
    Math.floor(Number.MAX_SAFE_INTEGER / largestNotional),
    collateralCapacity,
  );
  if (netRate <= 0) high = 0;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    const result = atQuantity(middle);
    // Full coverage must also hold at the exercise-fee jumps shown on the chart.
    if (result.fixedIncomeCapital >= 0 && result.chartMinProfit >= 0) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const sized = atQuantity(Math.min(low, marketCapacity));
  return {
    ...sized,
    fixedIncomeBenchmarkProfit: capital * netRate,
    fixedIncomeOrderValue: Math.floor(
      sized.fixedIncomeCapital / (1 + POSITION_FEES['fixed-income-etf'].buy),
    ),
    coveredQuantity: low,
    marketCapacity,
    collateralCapacity,
  };
}
