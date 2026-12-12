import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const positionsUrl = moduleUrl('../lib/positions.ts');
const { fixedIncomeAccrualDays, fixedIncomeNetReturn } = await import(positionsUrl);
const { bullCallPayoffAt, sizeHedgedBullCallSpread: sizeSpread } =
  await import(
    moduleUrl('../lib/hedged-bull-call-spread.ts', (source) =>
      source.replace("'./positions'", JSON.stringify(positionsUrl)),
    )
  );

for (const [shortExerciseCost, settlementProfit] of [[8.25, 53.99129], [0.75, 61.49129]]) {
  const spread = {
    longStrike: 1400, shortStrike: 1500, units: 1, entryCost: 37.05871,
    longExerciseCost: 0.7, shortExerciseCost,
  };
  assert.equal(bullCallPayoffAt(spread, 1500).toFixed(5), '62.24129');
  assert.equal(bullCallPayoffAt(spread, 1500, true).toFixed(5), settlementProfit.toFixed(5));
  assert.equal(bullCallPayoffAt(spread, 1501).toFixed(5), settlementProfit.toFixed(5));
}

const long = {
  id: 'long',
  market: 'بورس',
  ask: 3000,
  askVolume: 100,
  strikePrice: 68000,
  contractSize: 1000,
  daysToMaturity: 45,
};
const short = {
  ...long,
  id: 'short',
  bid: 1000,
  bidVolume: 80,
  strikePrice: 72000,
};
const capital = 100_000_000;
const largerCapital = 110_000_000;
const accrualDays = fixedIncomeAccrualDays('2026-11-01', '2026-12-16');
const sizeHedgedBullCallSpread = (long, short, kind, capital, dailyRate) =>
  sizeSpread(long, short, kind, capital, accrualDays, dailyRate);
const twoPairs = sizeHedgedBullCallSpread(long, short, 'stock', largerCapital);
const onePairLong = { ...long, askVolume: 1, bid: 2500, lastPrice: 2800 };
const onePairShort = { ...short, bidVolume: 1, ask: 1200, lastPrice: 1150 };
assert.equal(
  sizeHedgedBullCallSpread(onePairLong, onePairShort, 'stock', capital).spread
    .entryCost,
  2_004_120,
);
assert.equal(
  sizeHedgedBullCallSpread(
    { ...onePairLong, ask: 3100 },
    onePairShort,
    'stock',
    capital,
  ).spread.entryCost,
  2_104_223,
);
assert.equal(
  sizeHedgedBullCallSpread(
    onePairLong,
    { ...onePairShort, bid: 1100 },
    'stock',
    capital,
  ).spread.entryCost,
  1_904_223,
);

assert.equal(twoPairs.quantity, 2);
assert.equal(twoPairs.coveredQuantity, 2);
assert.equal(twoPairs.marketCapacity, 80);
assert.equal(twoPairs.entryFees, 8240);
assert.equal(twoPairs.spread.entryCost, 4_008_240);
assert.equal(twoPairs.longOrderPayment, 6_006_180);
assert.equal(twoPairs.shortOrderProceeds, 1_997_940);
assert.equal(
  twoPairs.longOrderPayment - twoPairs.shortOrderProceeds,
  twoPairs.spread.entryCost,
);
assert.equal(twoPairs.spread.longExerciseCost, 68_000);
assert.equal(twoPairs.spread.shortExerciseCost, 792_000);
assert.equal(twoPairs.fixedIncomeCapital, 105_991_760);
assert.ok(
  twoPairs.fixedIncomeOrderValue +
    Math.ceil(twoPairs.fixedIncomeOrderValue * 0.00036875) <=
    twoPairs.fixedIncomeCapital,
);
assert.ok(
  twoPairs.fixedIncomeOrderValue +
    1 +
    Math.ceil((twoPairs.fixedIncomeOrderValue + 1) * 0.00036875) >
    twoPairs.fixedIncomeCapital,
);
assert.equal(
  twoPairs.fixedIncomeProfit,
  twoPairs.fixedIncomeCapital * fixedIncomeNetReturn(accrualDays),
);
assert.equal(
  twoPairs.fixedIncomeBenchmarkProfit,
  largerCapital * fixedIncomeNetReturn(accrualDays),
);
assert.ok(
  Math.abs(
    twoPairs.minProfit -
      twoPairs.fixedIncomeBenchmarkProfit -
      (-4_008_240 - twoPairs.spread.entryCost * fixedIncomeNetReturn(accrualDays)),
  ) < 1e-8,
);
const navDailyRate = (32_301 / 31_403 - 1) / 30;
const fixedIncomeFee = 0.00036875;
assert.equal(accrualDays, 33);
const expectedNet45Days = (1 + navDailyRate * 7 / 5) ** 33 * (1 - fixedIncomeFee) / (1 + fixedIncomeFee) - 1;
assert.ok(Math.abs(fixedIncomeNetReturn(accrualDays) - expectedNet45Days) < 1e-8);
const dailyFactor = 1 + 0.001 * 7 / 5;
assert.ok(Math.abs((1 + fixedIncomeNetReturn(2, 0.001)) / (1 + fixedIncomeNetReturn(1, 0.001)) - dailyFactor) < 1e-12);
assert.equal(twoPairs.minProfit, twoPairs.fixedIncomeProfit - 4_008_240);
assert.equal(twoPairs.maxProfit, twoPairs.fixedIncomeProfit + 3_131_760);
assert.equal(twoPairs.chartMinProfit, twoPairs.fixedIncomeProfit - 4_076_240);
assert.equal(twoPairs.chartMaxProfit, twoPairs.fixedIncomeProfit + 3_923_760);
assert.equal(bullCallPayoffAt(twoPairs.spread, 72000, true), 3_131_760);
assert.ok(twoPairs.chartMinProfit >= 0);
assert.ok(twoPairs.minProfit < twoPairs.fixedIncomeBenchmarkProfit);

for (const [buyDepth, sellDepth, expected] of [
  [100, 1, 1],
  [1, 80, 1],
  [100, 0, 0],
  [NaN, 80, 0],
]) {
  const limited = sizeHedgedBullCallSpread(
    { ...long, askVolume: buyDepth },
    { ...short, bidVolume: sellDepth },
    'stock',
    largerCapital,
  );
  assert.equal(limited.coveredQuantity, 2);
  assert.equal(limited.marketCapacity, expected);
  assert.equal(limited.quantity, expected);
  if (expected === 0)
    assert.equal(limited.minProfit, limited.fixedIncomeBenchmarkProfit);
  assert.equal(limited.spread.entryCost, 2_004_120 * expected);
  assert.equal(
    limited.fixedIncomeBenchmarkProfit,
    twoPairs.fixedIncomeBenchmarkProfit,
  );
  assert.equal(limited.longOrderPayment, 3_003_090 * expected);
  assert.equal(limited.shortOrderProceeds, 998_970 * expected);
  assert.equal(
    limited.fixedIncomeCapital,
    largerCapital - limited.spread.entryCost,
  );
}

const covered = sizeHedgedBullCallSpread(long, short, 'stock', capital);
assert.equal(covered.quantity, 2);
assert.ok(covered.chartMinProfit >= 0);
const lowerRate = sizeHedgedBullCallSpread(long, short, 'stock', capital, 0.00025);
const higherRate = sizeHedgedBullCallSpread(long, short, 'stock', capital, 0.002);
assert.equal(lowerRate.quantity, 0);
assert.ok(higherRate.quantity > covered.quantity);
assert.ok(higherRate.chartMinProfit >= 0);
assert.equal(sizeHedgedBullCallSpread(long, short, 'stock', capital, -1), null);
assert.equal(
  sizeHedgedBullCallSpread(long, short, 'stock', 1_000_000).quantity,
  0,
);
assert.equal(
  sizeHedgedBullCallSpread(
    long,
    { ...short, contractSize: 500 },
    'stock',
    capital,
  ),
  null,
);

const etf = sizeHedgedBullCallSpread(long, short, 'equity-etf', largerCapital);
assert.equal(etf.spread.shortExerciseCost, 72_000);
assert.equal(etf.minProfit, etf.fixedIncomeProfit - etf.spread.entryCost);
assert.equal(etf.maxProfit, etf.fixedIncomeProfit + bullCallPayoffAt(etf.spread, 72001));
assert.equal(bullCallPayoffAt(etf.spread, 68000), -4_008_240);
assert.equal(bullCallPayoffAt(etf.spread, 68000, true), -4_076_240);

// Whole-rial commission rounding determines the minimum capital for coverage.
const smallLong = { ...long, ask: 1001, contractSize: 1 };
const smallShort = { ...short, bid: 999, contractSize: 1 };
const coverageThreshold = 6 + Math.ceil(40 / fixedIncomeNetReturn(accrualDays));
assert.equal(
  sizeHedgedBullCallSpread(
    smallLong,
    smallShort,
    'stock',
    coverageThreshold - 1,
  ).quantity,
  0,
);
assert.equal(
  sizeHedgedBullCallSpread(smallLong, smallShort, 'stock', coverageThreshold)
    .quantity,
  1,
);
console.log(
  'Hedged spread sizing, option and ETF fees, coverage threshold, and expiry scenarios passed.',
);
