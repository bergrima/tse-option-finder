import assert from 'node:assert/strict';
import { moduleUrl } from './module-loader.mjs';

const positionsUrl = moduleUrl('../lib/positions.ts');
const withPositions = (path) => moduleUrl(path, (source) => source.replace("'./positions'", JSON.stringify(positionsUrl)));
const { applyStrategyCollateral, availableCollateralHoldings, defaultStrategyCollateral, estimateInitialOptionMargin, quoteStrategyCollateral } =
  await import(withPositions('../lib/strategy-collateral.ts'));
const { sizeHedgedBullCallSpread } = await import(withPositions('../lib/hedged-bull-call-spread.ts'));
const { sizeBullCallByMaxLoss } = await import(withPositions('../lib/bull-call-risk-sizing.ts'));

const long = { id: 'long', ticker: 'کال خرید', type: 'call', strikePrice: 1_000, contractSize: 1_000,
  ask: 150, bid: 140, askVolume: 20, bidVolume: 20, market: 'بورس',
  underlying: 'اهرم', underlyingInsCode: '123', maturity: '2027-01-13', daysToMaturity: 36 };
const short = { ...long, id: 'short', ticker: 'کال فروش', strikePrice: 1_200, bid: 100, ask: 110 };
const base = {
  entryCost: 50, breakEven: 1051, maxLoss: 50, shortExerciseCost: 1, longExerciseCost: 1,
  executableVolume: 20, underlyingReferencePrice: 1_000,
};
const cash = { ...defaultStrategyCollateral('bull-call-spread'), kind: 'cash', cashSource: 'manual', cashAmount: '365000', annualRate: '10' };
const quote = quoteStrategyCollateral('bull-call-spread', cash, undefined, long, short);
assert.equal(quote.capital, 365_000);
assert.equal(Math.round(quote.interest), 3_600);
assert.equal(quoteStrategyCollateral('bull-call-spread', { ...cash, annualRate: '' }, undefined, long, short), null);
assert.equal(quoteStrategyCollateral('bull-call-spread', { ...cash, annualRate: '-1' }, undefined, long, short), null);
const noInterest = quoteStrategyCollateral('bull-call-spread', { ...cash, annualRate: '0' }, undefined, long, short);
assert.equal(noInterest.interest, 0);

const marketCash = { ...cash, cashSource: 'market', cashAmount: '' };
const exchangeExample = { ...short, strikePrice: 10_000, bid: 600, underlyingClosingPrice: 10_000 };
assert.equal(estimateInitialOptionMargin(exchangeExample), 2_610_000);
assert.equal(estimateInitialOptionMargin({ ...exchangeExample, bid: 700 }), 2_710_000);
assert.equal(estimateInitialOptionMargin({ ...exchangeExample, strikePrice: 11_000, underlyingClosingPrice: 9999, bid: 1500 }), 2_500_000);
assert.equal(estimateInitialOptionMargin({ ...exchangeExample, bidVolume: 0 }), null);
assert.equal(estimateInitialOptionMargin({ ...exchangeExample, underlyingClosingPrice: undefined }, 10_000), 2_610_000);
assert.equal(estimateInitialOptionMargin({ ...exchangeExample, type: 'put', strikePrice: 8000, underlyingClosingPrice: 9999, bid: 100 }), 910_000);
assert.equal(quoteStrategyCollateral('bull-call-spread', marketCash, undefined, long, exchangeExample).capital, 2_610_000);
assert.equal(quoteStrategyCollateral('bull-call-spread', marketCash, undefined, long, exchangeExample, 2).capital, 5_220_000);
assert.equal(quoteStrategyCollateral('bull-call-spread', marketCash, undefined, long, short), null);
const estimatedCover = applyStrategyCollateral('covered-call', { ...base, entryCost: 950 },
  exchangeExample, undefined, marketCash, undefined, 10_000);
assert.equal(estimatedCover.capitalRequired, 3_560_000);

const bull = applyStrategyCollateral('bull-call-spread', base, long, short, cash, undefined, 1_000);
assert.equal(bull.entryCost, 50);
assert.equal(bull.capitalRequired, 415_000);
assert.equal(bull.profit, 151.6);
assert.equal(bull.breakEven, 1047.4);
assert.ok(Math.abs(bull.maxReturnPercent - 151_600 / 415_000 * 100) < 1e-10);
assert.equal(bull.maxLoss, 47.4);
const cover = applyStrategyCollateral('covered-call', { ...base, entryCost: 950, breakEven: 950 }, short, undefined, cash, undefined, 1_000);
assert.equal(cover.capitalRequired, 1_315_000);
assert.equal(cover.breakEven, 946.4);
assert.equal(cover.profit, 252.6);

const conversion = applyStrategyCollateral('conversion', { ...base, callContracts: 2, totalNetInvestment: 1_900_000,
  minimumProfit: 80_000, maximumProfit: 150_000, profit: 40, coveredUnderlyingUnits: 2000,
  guaranteedMaturityProceeds: 1_980_000, maturityProceeds: 990 }, short, long, cash, undefined, 1_000);
assert.equal(conversion.initialMargin, 730_000);
assert.equal(conversion.capitalRequired, 2_630_000);
assert.equal(conversion.minimumProfit, 87_200);
assert.equal(conversion.maximumProfit, 157_200);
assert.equal(conversion.profitPerContract, 43_600);
assert.equal(conversion.guaranteedMaturityProceeds - conversion.capitalRequired, conversion.minimumProfit);

const openingLeg = { id: 'held-call', kind: 'call', side: 'buy', strike: 900, contractSize: 1000, quantity: 3,
  ticker: 'کال پایین‌تر', entryPrice: 250, entryMode: 'inclusive', market: 'بورس' };
const holdingPosition = { id: 'owned', underlying: long.underlying, underlyingInsCode: long.underlyingInsCode, expiry: long.maturity,
  legs: [openingLeg, { id: 'reserved', side: 'sell', kind: 'call', contractSize: 1000, quantity: 1, collateral: { kind: 'option', legId: openingLeg.id } }] };
const [holding] = availableCollateralHoldings([holdingPosition]);
assert.equal(holding.available, 2_000);
const optionFilter = { ...defaultStrategyCollateral('bull-call-spread'), sourceId: holding.id };
const coveredBull = applyStrategyCollateral('bull-call-spread', base, long, short, optionFilter, holding, 1_000);
assert.equal(coveredBull.capitalRequired, 300_000);
assert.equal(coveredBull.executableVolume, 2);
assert.equal(quoteStrategyCollateral('bull-call-spread', optionFilter, holding, long, { ...short, strikePrice: 850 }), null);
assert.equal(quoteStrategyCollateral('bull-call-spread', optionFilter, holding, long, { ...short, maturity: '2027-01-14' }), null);
assert.equal(quoteStrategyCollateral('bull-call-spread', optionFilter, holding, { ...long, underlyingInsCode: '42' }, short), null);
assert.equal(quoteStrategyCollateral('bull-call-spread', optionFilter, holding, long, short, 2).capacity, 1);
const [stock] = availableCollateralHoldings([{ ...holdingPosition, legs: [{ ...openingLeg, kind: 'stock', quantity: 3000 }] }]);
const stockFilter = { ...optionFilter, kind: 'stock', sourceId: stock.id };
assert.equal(quoteStrategyCollateral('covered-call', stockFilter, stock, short).capital, 0); // Shares are already in the combination.
assert.equal(quoteStrategyCollateral('bull-call-spread', stockFilter, stock, long, short).capital, 250_000);
assert.equal(sizeBullCallByMaxLoss(long, short, 1e9, 'equity-etf', coveredBull.collateral).quantity, 2);

const hedged = sizeHedgedBullCallSpread(long, short, 'equity-etf', 8_000_000, 30, 0.002, quote);
assert.ok(hedged.quantity > 0 && hedged.chartMinProfit >= 0);
assert.equal(hedged.collateralCapital, quote.capital * hedged.quantity);
assert.equal(Math.round(hedged.collateralInterest), 3_600 * hedged.quantity);
assert.equal(hedged.fixedIncomeCapital + hedged.spread.entryCost + hedged.collateralCapital, 8_000_000);
