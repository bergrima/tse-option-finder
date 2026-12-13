import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moduleUrl } from './module-loader.mjs';

const fees = JSON.parse(readFileSync(new URL('../backend/financial_service/fees.json', import.meta.url), 'utf8'));
const { calculatePositionExit, cashCollateralAt, entryCashflow, expiryOutcome, currentPositionValue, expiryRisk, validateCollateralAssignments, validatePosition, isOptionPosition, restoreOptionPosition, removeManualPositionExtras, rollProtectivePut, daysUntilExpiry, positionDate, tehranToday, positionLegEntry, positionExerciseCosts, positionLegForEditing, positionCloseFee, roundPositionFee, fixedIncomeAccrualDays, fixedIncomeNetReturn, fixedIncomeValue, realizedYtmPercent, fixedIncomeOpportunityCost, hedgedOpportunityAtExpiry, positionCapitalBasis, summarizePositionHistory, positionPortfolioName, POSITION_FEES, POSITION_STRATEGIES } = await import(moduleUrl('../lib/positions.ts'));
const now = Date.parse('2026-11-02T08:00:00Z');
const leg = (kind, side, changes = {}) => ({ id: `${kind}-${side}`, kind, side, ticker: kind === 'stock' ? 'اهرم' : `${kind}-1`, quantity: kind === 'stock' ? 2000 : 2, contractSize: kind === 'stock' ? 1 : 1000, strike: kind === 'stock' ? 0 : 68000, entryPrice: kind === 'stock' ? 67850 : kind === 'call' ? 3000 : 1000, entryMode: 'auto', entryBasis: 'unit', market: 'بورس', entryFee: 0, exerciseFee: 0, manualMark: null, ...changes });
const position = (changes = {}) => ({ id: 'position-1', name: 'کانورژن اهرم', strategy: 'conversion', underlying: 'اهرم', underlyingInsCode: '123', assetKind: 'equity-etf', openedOn: '2026-11-01', expiry: '2026-12-16', legs: [leg('stock', 'buy'), leg('call', 'sell'), leg('put', 'buy')], extraEntryCosts: 200, closeCosts: 300, expiryCosts: 400, capital: 140000000, notes: '', ...changes });
const conversion = position();
const withoutExtras = removeManualPositionExtras({ ...conversion, notes: 'قدیمی', legs: conversion.legs.map((item) => ({ ...item, manualMark: 123 })) });
assert.deepEqual([withoutExtras.extraEntryCosts, withoutExtras.closeCosts, withoutExtras.expiryCosts, withoutExtras.notes], [0, 0, 0, '']);
assert.equal(withoutExtras.capital, null);
assert.ok(withoutExtras.legs.every((item) => item.manualMark === null));
assert.equal(entryCashflow(withoutExtras), entryCashflow(conversion) + conversion.extraEntryCosts);
assert.equal(conversion.extraEntryCosts, 200);
assert.equal(positionCapitalBasis(conversion), -entryCashflow(conversion));
assert.equal(positionCapitalBasis({ ...conversion, capital: 1 }), -entryCashflow(conversion));
assert.equal(POSITION_STRATEGIES['short-call'], 'Short Call');
assert.equal(POSITION_STRATEGIES['short-put'], 'Short Put');
assert.equal(POSITION_STRATEGIES.custom, 'Custom Strategy');

const namedPortfolio = position({ portfolioName: 'سبد درآمدی' });
assert.equal(isOptionPosition(namedPortfolio), true);
assert.equal(restoreOptionPosition(JSON.parse(JSON.stringify(namedPortfolio))).portfolioName, 'سبد درآمدی');
assert.equal(positionPortfolioName(position()), '');
assert.equal(positionPortfolioName(position({ portfolioName: '  سبد   يكم  ' })), 'سبد یکم');
for (const portfolioName of [null, 123, {}, 'الف'.repeat(101)]) {
  assert.equal(isOptionPosition(position({ portfolioName })), false);
}


const shortPut = position({ strategy: 'short-put', legs: [leg('put', 'sell', { manualMark: 800 })] });
const cash = { kind: 'cash', amount: 36_500_000, annualRatePercent: 10 };
const securePut = { ...shortPut, legs: [{ ...shortPut.legs[0], collateral: cash }] };
assert.deepEqual(validatePosition(shortPut), []); // legacy entry
assert.ok(validatePosition(shortPut, true).length);
assert.deepEqual(validatePosition(securePut, true), []);
assert.deepEqual(restoreOptionPosition(JSON.parse(JSON.stringify(securePut))), securePut);
assert.equal(restoreOptionPosition({ ...securePut, legs: [{ ...securePut.legs[0], collateral: { ...cash, annualRatePercent: null } }] }), null);
assert.equal(entryCashflow(securePut), entryCashflow(shortPut) - cash.amount);
assert.equal(positionCapitalBasis(securePut), cash.amount);
assert.equal(cashCollateralAt(securePut, securePut.openedOn).interest, 0);
assert.equal(cashCollateralAt(securePut, '2026-11-02').interest, 10_000);
assert.ok(Math.abs(cashCollateralAt(securePut, '2026-11-13').interest - 120_000) < 1e-8); // Includes calendar weekends.
assert.ok(Math.abs(cashCollateralAt(securePut, '2026-12-17').interest - 450_000) < 1e-8); // Stops at expiry.
assert.equal(expiryOutcome(securePut, 70_000).profit - expiryOutcome(shortPut, 70_000).profit, 450_000);
const collateralOffset = { method: 'offset', date: '2026-11-02', netAmounts: [1_000_000] };
const cashExit = calculatePositionExit(securePut, collateralOffset, collateralOffset.date);
assert.equal(cashExit.profit - calculatePositionExit(shortPut, collateralOffset, collateralOffset.date).profit, 10_000);
assert.equal(cashExit.collateralInterest, 10_000);
const history = [
  { position: conversion, exit: { date: '2026/11/02' }, result: { entry: -1_000, profit: 100 } },
  { position: conversion, exit: { date: '2026-11-03' }, result: { entry: -3_000, profit: -20 } },
  { position: shortPut, exit: { date: '2026-11-04' }, result: { entry: 500, profit: 10 } },
  { position: securePut, exit: { date: '2026-11-05' }, result: cashExit },
];
const period = summarizePositionHistory(history, '2026-11-02', '2026-11-04');
assert.deepEqual(period.rows.map(({ initialAmount }) => initialAmount), [1_000, 3_000, null]);
assert.deepEqual([period.initialAmount, period.profit, period.returnPercent], [4_000, 90, 2.25]);
const profitable = summarizePositionHistory(history, '2026-11-02', '2026-11-04', ({ result }) => result.profit > 0);
assert.deepEqual([profitable.initialAmount, profitable.profit, profitable.returnPercent], [1_000, 110, 11]);
assert.equal(summarizePositionHistory(history, '2026-11-04', '2026-11-04').returnPercent, null);
assert.equal(summarizePositionHistory(history, '2026-11-05', '').initialAmount, cash.amount);
assert.equal(summarizePositionHistory(history, '', '2026-11-02').rows.length, 1);
assert.equal(summarizePositionHistory(history, '2026-11-06', '').rows.length, 0);
const groupedHistory = history.map((item, index) => ({ ...item, position: { ...item.position,
  ...(index === 0 || index === 2 ? { portfolioName: 'سبد درآمدی' } : index === 1 ? { portfolioName: 'سبد دیگر' } : {}) } }));
const basketSummary = summarizePositionHistory(groupedHistory, '2026-11-02', '2026-11-04',
  ({ position }) => positionPortfolioName(position) === 'سبد درآمدی');
assert.equal(basketSummary.rows.length, 2);
assert.deepEqual([basketSummary.initialAmount, basketSummary.profit, basketSummary.returnPercent], [1000, 110, 11]);
assert.deepEqual(basketSummary.rows.map(item => item.exitDate), ['2026-11-02', '2026-11-04']);
assert.equal(summarizePositionHistory(groupedHistory, '', '', ({ position }) => positionPortfolioName(position) === '').rows.length, 1);
assert.equal(summarizePositionHistory(groupedHistory, '', '', ({ position }) => positionPortfolioName(position) === 'سبد ناموجود').rows.length, 0);

const expiry = { method: 'expiry', date: securePut.expiry, costs: 0, fundProceeds: null, price: 70000, priceSource: 'manual', settlements: [{ physical: 0, cash: 0, cashflow: 0 }] };
assert.equal(calculatePositionExit(securePut, expiry, expiry.date).profit - calculatePositionExit(shortPut, expiry, expiry.date).profit, 450_000);
const collateralMarket = { rows: [], fetchedAt: '', healthy: false, now };
const currentSecured = currentPositionValue(securePut, collateralMarket);
const currentUnsecured = currentPositionValue(shortPut, collateralMarket);
assert.equal(currentSecured.profit - currentUnsecured.profit, 10_000);
assert.equal(currentSecured.portfolioValue - currentUnsecured.portfolioValue, cash.amount + 10_000);

const putPurchase = leg('put', 'buy', { ticker: 'put-higher', strike: 70000 });
const source = position({ id: 'put-cover', strategy: 'custom', legs: [putPurchase] });
const linkedPut = { ...shortPut, legs: [{ ...shortPut.legs[0], collateral: { kind: 'option', positionId: source.id, legId: putPurchase.id } }] };
assert.deepEqual(validateCollateralAssignments([linkedPut, source]), []);
assert.ok(validateCollateralAssignments([linkedPut]).length);
assert.ok(validateCollateralAssignments([linkedPut, { ...source, expiry: '2026-12-15' }]).length);
assert.ok(validateCollateralAssignments([linkedPut, { ...source, legs: [{ ...putPurchase, strike: 67000 }] }]).length);
assert.ok(validateCollateralAssignments([linkedPut, { ...linkedPut, id: 'second-sale' }, source]).length);
assert.equal(entryCashflow(linkedPut), entryCashflow(shortPut));
const frozen = { ...conversion, legs: conversion.legs.map((item) => item.side === 'sell'
  ? { ...item, collateral: { kind: 'stock', legId: conversion.legs[0].id } } : item) };
assert.deepEqual(validatePosition(frozen, true), []);
assert.deepEqual(validateCollateralAssignments([frozen]), []);
assert.equal(expiryOutcome(frozen, 70000).profit, expiryOutcome(conversion, 70000).profit);
const callPurchase = leg('call', 'buy', { ticker: 'call-lower', strike: 66000 });
const buyAndSell = position({ strategy: 'bull-call-spread', legs: [
  callPurchase, leg('call', 'sell', { collateral: { kind: 'option', legId: callPurchase.id } }),
] });
assert.deepEqual(validatePosition(buyAndSell, true), []);
assert.deepEqual(validateCollateralAssignments([buyAndSell]), []);
const twoCashSales = { ...securePut, strategy: 'custom', legs: [
  securePut.legs[0], leg('call', 'sell', { collateral: { ...cash, annualRatePercent: 0 } }),
] };
assert.deepEqual(validatePosition(twoCashSales, true), []);
assert.deepEqual(cashCollateralAt(twoCashSales, '2026-11-02'), { principal: 73_000_000, interest: 10_000, value: 73_010_000 });
const protectedPosition = position({ strategy: 'protective-put', extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: null,
  legs: [leg('stock', 'buy'), leg('put', 'buy', { entryMode: 'inclusive', entryBasis: 'total', entryPrice: 2_000_000 })] });
const replacementPut = leg('put', 'buy', { id: 'put-new', ticker: 'put-new', strike: 70000, entryMode: 'inclusive', entryBasis: 'total', entryPrice: 3_000_000 });
const rolledPut = rollProtectivePut(protectedPosition, '2026-11-02', 1_200_000, replacementPut, '2027-01-20', '2026-11-02');
assert.equal(rolledPut.rollovers[0].realizedProfit, -800_000);
assert.equal(entryCashflow(rolledPut), entryCashflow(protectedPosition) + 1_200_000 - 3_000_000);
assert.equal(rolledPut.expiry, '2027-01-20');
assert.equal(expiryOutcome(rolledPut, 72000).profit, entryCashflow(rolledPut) + 2_000 * 72000);
assert.deepEqual(restoreOptionPosition(JSON.parse(JSON.stringify(rolledPut))), rolledPut);
assert.throws(() => rollProtectivePut(protectedPosition, '2026-11-02', 1_200_000, { ...replacementPut, quantity: 1 }, '2027-01-20', '2026-11-02'));
const hedged = position({
  strategy: 'hedged-bull-call-spread',
  assetKind: 'stock',
  legs: [
    leg('call', 'buy', { strike: 68000, manualMark: 3000 }),
    leg('call', 'sell', { strike: 72000, entryPrice: 1000, manualMark: 1000 }),
  ],
  extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: null,
  fixedIncome: { capital: 105_991_760, dailyRatePercent: 0.09532 },
});
assert.deepEqual(validatePosition(hedged), []);
assert.deepEqual(restoreOptionPosition(JSON.parse(JSON.stringify(hedged))), hedged);
const restoredAnnualHedge = restoreOptionPosition({
  ...hedged,
  fixedIncome: { capital: hedged.fixedIncome.capital, annualRatePercent: 40 },
});
const oldBaseRate = (1.4 ** (45 / 365) - 1) / 45;
assert.ok(Math.abs(restoredAnnualHedge.fixedIncome.dailyRatePercent / 100 - oldBaseRate) < 1e-12);
assert.equal(restoreOptionPosition(restoredAnnualHedge), restoredAnnualHedge);
const accrualDays = fixedIncomeAccrualDays(hedged.openedOn, hedged.expiry);
assert.equal(accrualDays, 33);
assert.equal(fixedIncomeAccrualDays('2026-11-11', '2026-11-11'), 0);
assert.equal(fixedIncomeAccrualDays('2026-11-11', '2026-11-12'), 0); // Wednesday to Thursday.
assert.equal(fixedIncomeAccrualDays('2026-11-11', '2026-11-13'), 0); // Wednesday to Friday.
assert.equal(fixedIncomeAccrualDays('2026-11-11', '2026-11-14'), 1); // Saturday accrues again.
assert.equal(fixedIncomeAccrualDays('2026-11-11', '2026-11-18'), 5);
assert.equal(fixedIncomeAccrualDays('2026-11-11', '', 3), 1);
assert.equal(fixedIncomeAccrualDays('2026-11-11', '1405/08/23', 3), 1);
assert.ok(validatePosition({ ...hedged, fixedIncome: undefined }).length);
assert.ok(validatePosition({ ...hedged, fixedIncome: { capital: 0, dailyRatePercent: 0.09532 } }).length);
assert.ok(validatePosition({ ...hedged, strategy: 'bull-call-spread' }).length);
assert.equal(entryCashflow(hedged), -110_000_000);
assert.equal(positionCapitalBasis(hedged), 110_000_000);
assert.equal(fixedIncomeOpportunityCost(50_000_000, 8_000_000), 42_000_000);
assert.equal(fixedIncomeOpportunityCost(50_000_000, 80_000_000), 0);
assert.equal(fixedIncomeOpportunityCost(50_000_000, -8_000_000), 58_000_000);
const incomeAtExpiry = hedged.fixedIncome.capital * (1 + fixedIncomeNetReturn(accrualDays));
const worstHedge = expiryOutcome(hedged, 67000);
assert.equal(worstHedge.fixedIncomeRedemption, incomeAtExpiry);
assert.equal(worstHedge.profit, incomeAtExpiry - 110_000_000);
assert.ok(worstHedge.profit >= 0);
assert.equal(expiryRisk(hedged).maxLoss, 0);
const bothExercise = expiryOutcome(hedged, 73000);
assert.equal(bothExercise.grossCashRequired, 136_068_000);
assert.equal(bothExercise.profit, incomeAtExpiry - 110_000_000 + 7_140_000);
assert.equal(expiryOutcome(hedged, 72000, true).profit, bothExercise.profit);
assert.ok(Math.abs(expiryOutcome(hedged, 72000).profit - bothExercise.profit - 792_000) < 1e-6);
const { benchmarkProfit, zeroCostPrice } = hedgedOpportunityAtExpiry(hedged);
assert.equal(benchmarkProfit, 110_000_000 * fixedIncomeNetReturn(accrualDays));
assert.ok(zeroCostPrice > 68000 && zeroCostPrice < 72000);
assert.ok(Math.abs(expiryOutcome(hedged, zeroCostPrice).profit - benchmarkProfit) < 1e-5);
assert.ok(expiryOutcome(hedged, zeroCostPrice - 1).profit < benchmarkProfit);
const headroomAtShortStrike = expiryOutcome(hedged, 72000).profit - benchmarkProfit;
const narrowCrossing = { ...hedged, expiryCosts: headroomAtShortStrike - 100 };
assert.ok(Math.abs(hedgedOpportunityAtExpiry(narrowCrossing).zeroCostPrice - 71999.95) < 1e-6);
assert.ok(expiryOutcome(narrowCrossing, 72001).profit < benchmarkProfit);
assert.equal(hedgedOpportunityAtExpiry({ ...hedged, expiryCosts: headroomAtShortStrike + 100 }).zeroCostPrice, null);
assert.equal(hedgedOpportunityAtExpiry(conversion), null);
const currentHedge = currentPositionValue(hedged, { rows: [], fetchedAt: '', healthy: false, now });
const incomeAfterOneDay = hedged.fixedIncome.capital * (1 + fixedIncomeNetReturn(1));
assert.equal(currentHedge.incomeValue, incomeAfterOneDay);
assert.equal(currentHedge.portfolioValue, 4_000_000 + incomeAfterOneDay);
assert.equal(currentHedge.legsMarketValue, 4_000_000);
assert.equal(currentHedge.approximateLegsMarketValue, true);
assert.equal(currentPositionValue(hedged, {
  rows: [], fetchedAt: '', healthy: false, now: Date.parse('2026-12-17T08:00:00Z'),
}).legsMarketValue, null);
assert.equal(currentHedge.profit, 4_000_000 + incomeAfterOneDay - 110_000_000 - hedged.legs.reduce((sum, item) => sum + positionCloseFee(hedged, item, item.manualMark), 0));
assert.equal(currentHedge.executable, false);
for (const [strategy, legs] of [
  ['long-straddle', [leg('call', 'buy'), leg('put', 'buy')]],
  ['bear-call-spread', [leg('call', 'sell'), leg('call', 'buy', { id: 'high-call', strike: 72000 })]],
]) {
  const saved = position({ strategy, legs });
  const restored = restoreOptionPosition(saved);
  assert.deepEqual(restored, { ...saved, strategy: 'custom' });
  assert.equal(isOptionPosition(saved), false);
  assert.equal(entryCashflow(restored), entryCashflow(saved));
  assert.deepEqual(expiryOutcome(restored, 75000), expiryOutcome(saved, 75000));
}
assert.deepEqual(validatePosition(conversion), []);
assert.equal(positionLegEntry(conversion, conversion.legs[0]).commission, 304647);
assert.equal(positionLegEntry(conversion, conversion.legs[1]).netAmount, 5993820);
assert.equal(entryCashflow(conversion), -132013087);
assert.equal(expiryOutcome(conversion, 60000).profit, 3918513);
assert.equal(expiryOutcome(conversion, 75000).profit, 3918513);
assert.equal(expiryOutcome(conversion, 68000).profit, 3986513); // ATM assumes no exercise.
assert.equal(expiryOutcome(conversion, 75000).shares, 0);
assert.equal(expiryOutcome(conversion, 75000).sharesToSource, 0);
assert.equal(expiryRisk(conversion).maxProfit, 3986513);
assert.equal(expiryRisk(conversion).maxLoss, 0);
assert.equal(expiryOutcome(conversion, 68000, true).profit, 3918513);
assert.deepEqual(expiryOutcome(conversion, 68000, true).legs.map(({ exercised }) => exercised), [false, true, false]);

const covered = position({ strategy: 'covered-call', assetKind: 'stock', legs: conversion.legs.slice(0, 2) });
const protective = position({ strategy: 'protective-put', assetKind: 'stock', legs: [leg('stock', 'buy'), leg('put', 'buy')] });
assert.deepEqual(validatePosition(protective), []);
assert.ok(expiryOutcome(protective, 0).profit > -Infinity);
assert.ok(validatePosition({ ...protective, legs: [leg('stock', 'buy'), leg('put', 'sell')] }).length > 0);
assert.equal(expiryOutcome(covered, 0).profit, entryCashflow(covered) - covered.expiryCosts);
assert.equal(expiryOutcome(covered, 68000, true).profit, entryCashflow(covered) - covered.expiryCosts + 136_000_000 - 748_000);
assert.equal(expiryOutcome(covered, 68000).profit - expiryOutcome(covered, 68000, true).profit, 748_000);

const legacySynthetic = position({
  name: 'پوت مصنوعی قدیمی', strategy: 'synthetic-long-put', assetKind: 'stock',
  legs: [leg('stock', 'sell'), leg('call', 'buy')], shortSaleMargin: 50_000_000,
  extraEntryCosts: 0, closeCosts: 0, expiryCosts: 0, capital: null,
});
const migratedSynthetic = restoreOptionPosition(legacySynthetic);
assert.equal(migratedSynthetic.strategy, 'custom');
assert.deepEqual(migratedSynthetic.legs[0].collateral, { kind: 'cash', amount: 50_000_000, annualRatePercent: 0 });
assert.equal('shortSaleMargin' in migratedSynthetic, false);
assert.deepEqual(validatePosition(migratedSynthetic), []);
assert.equal(isOptionPosition(legacySynthetic), false);
// Both entry methods must produce identical final cashflows, including mixed
// modes within one position. Invoice amounts already contain entry fees.
const inclusiveTotal = position({ legs: conversion.legs.map((item) => ({ ...item, entryMode: 'inclusive', entryBasis: 'total', entryPrice: positionLegEntry(conversion, item).netAmount, entryFee: 999999 })) });
const inclusiveUnit = position({ legs: conversion.legs.map((item) => ({ ...item, entryMode: 'inclusive', entryPrice: positionLegEntry(conversion, item).unitNetPrice, entryFee: 999999 })) });
const mixed = position({ legs: [conversion.legs[0], inclusiveTotal.legs[1], inclusiveUnit.legs[2]] });
for (const value of [inclusiveTotal, inclusiveUnit, mixed]) {
  assert.equal(entryCashflow(value), entryCashflow(conversion));
  for (const price of [0, 60000, 68000, 75000, 140000]) assert.equal(expiryOutcome(value, price).profit, expiryOutcome(conversion, price).profit);
}
assert.equal(positionLegEntry(inclusiveTotal, inclusiveTotal.legs[0]).fee, 0);
assert.equal(positionLegEntry(inclusiveTotal, inclusiveTotal.legs[1]).cashflow, 5993820);
assert.equal(positionLegEntry(conversion, { ...conversion.legs[0], entryFee: 123456 }).netAmount, 136004647); // Ignore stale manual fee in auto mode too.

// Physical-delivery tax belongs to the share deliverer: short call / long put.
for (const kind of ['call', 'put']) for (const side of ['buy', 'sell']) {
  const item = leg(kind, side, { exerciseFee: 999999999 });
  const stock = position({ assetKind: 'stock' });
  const tax = (kind === 'call' && side === 'sell') || (kind === 'put' && side === 'buy') ? 680000 : 0;
  assert.deepEqual(positionExerciseCosts(stock, item), { notional: 136000000, commission: 68000, tax, total: 68000 + tax });
  for (const assetKind of ['equity-etf', 'mixed-etf', 'fixed-income-etf']) assert.equal(positionExerciseCosts(position({ assetKind }), item).total, 68000);
  const p = position({ strategy: 'custom', assetKind: 'stock', legs: [item] });
  const itm = expiryOutcome(p, kind === 'call' ? 75000 : 60000).legs[0];
  const otm = expiryOutcome(p, kind === 'call' ? 60000 : 75000).legs[0];
  assert.equal(itm.exerciseCost, 68000 + tax);
  assert.equal(otm.exerciseCost, 0);
  assert.equal(expiryOutcome(p, item.strike).legs[0].exerciseCost, 0);
}
assert.equal(positionExerciseCosts(conversion, leg('call', 'buy', { quantity: 3, contractSize: 100 })).total, 10200);
assert.equal(positionExerciseCosts(conversion, conversion.legs[0]).total, 0);

// Market- and direction-specific trade rates; tax never applies to option premium.
assert.equal(positionLegEntry(conversion, leg('put', 'buy', { market: 'فرابورس' })).commission, 2040);
assert.equal(positionLegEntry(conversion, leg('put', 'sell', { market: 'فرابورس' })).commission, 2060);
assert.equal(positionLegEntry(conversion, leg('put', 'sell')).tax, 0);
assert.equal(positionLegEntry(position({ assetKind: 'stock' }), leg('stock', 'sell')).tax, 678500);
for (const [assetKind, expected] of [['equity-etf', 304647], ['mixed-etf', 159448], ['fixed-income-etf', 50040]]) assert.equal(positionLegEntry(position({ assetKind }), conversion.legs[0]).commission, expected);
assert.equal(roundPositionFee(7725.000000000001), 7725);
assert.equal(roundPositionFee(1.01), 2);

// Legacy entry cashflows survive migration exactly. The old manual exercise
// amount is never used, even before a position is edited.
const legacy = position({ legs: conversion.legs.map((item) => ({ ...item, entryMode: undefined, entryFee: 100, exerciseFee: 777777 })) });
assert.equal(entryCashflow(legacy), -131700500);
const migrated = { ...legacy, legs: legacy.legs.map((item) => positionLegForEditing(legacy, item)) };
assert.deepEqual(validatePosition(migrated), []);
assert.equal(entryCashflow(migrated), entryCashflow(legacy));
assert.equal(expiryOutcome(legacy, 75000).legs[1].exerciseCost, 68000);
assert.equal(expiryOutcome(migrated, 75000).profit, expiryOutcome(legacy, 75000).profit);
assert.equal(migrated.legs[0].entryPrice, 135700100);
assert.equal(migrated.legs[0].entryBasis, 'total');
assert.ok(Number.isNaN(positionExerciseCosts({ ...legacy, assetKind: undefined }, legacy.legs[1]).total));

const fetchedAt = new Date(now).toISOString();
const rows = conversion.legs.filter((item) => item.kind !== 'stock').map((item) => ({ ticker: item.ticker, type: item.kind, underlying: 'اهرم', maturity: '2026/12/16', strikePrice: item.strike, contractSize: 1000, bid: item.kind === 'call' ? 3200 : 800, ask: item.kind === 'call' ? 3300 : 900, bidVolume: 2, askVolume: 2 }));
const book = { insCode: '123', bid: 70000, ask: 70100, bidVolume: 2000, askVolume: 2000, fetchedAt };
const market = { rows, book, fetchedAt, healthy: true, optionSessionOpen: true, now };
const current = currentPositionValue(conversion, market);
const conversionCloseFees = conversion.legs.reduce((sum, item, index) => sum + positionCloseFee(conversion, item, [70000, 3300, 800][index]), 0);
assert.equal(current.closeCashflow, 134999700 - conversionCloseFees);
assert.equal(current.profit, 2986613 - conversionCloseFees);
const offset = { method: 'offset', date: '2026-11-02', costs: 300, fundProceeds: null, prices: [70000, 3300, 800] };
const exitToday = '2026-12-17';
const closedOffset = calculatePositionExit(conversion, offset, exitToday);
assert.equal(closedOffset.exitCashflow, current.closeCashflow + conversionCloseFees);
assert.equal(closedOffset.profit, current.profit + conversionCloseFees);
assert.equal(closedOffset.shares, 0);
assert.throws(() => calculatePositionExit(conversion, { ...offset, prices: [70000, 3300] }, exitToday));
assert.throws(() => calculatePositionExit(conversion, { ...offset, date: exitToday }, exitToday));
const netOffset = { method: 'offset', date: offset.date, netAmounts: [140_000_000, 6_600_000, 1_600_000] };
const netClosed = calculatePositionExit(conversion, netOffset, exitToday);
assert.equal(netClosed.exitCashflow, 135_000_000);
assert.equal(netClosed.profit, entryCashflow(conversion) + 135_000_000);
assert.equal(netClosed.shares, 0);
assert.equal(netClosed.holdingDays, 1);
assert.equal(netClosed.ytmPercent, realizedYtmPercent(netClosed.returnPercent, 1));
assert.ok(Math.abs(realizedYtmPercent(10, 365) - 10) < 1e-10);
assert.equal(realizedYtmPercent(10, 0), null);
assert.equal(realizedYtmPercent(-100, 30), null);
assert.equal(calculatePositionExit(conversion, { ...netOffset, date: conversion.openedOn }, exitToday).ytmPercent, null);
for (const [strategyPosition, amounts] of [
  [covered, [140_000_000, 6_600_000]],
  [protective, [140_000_000, 1_600_000]],
  [position({ strategy: 'bull-call-spread', legs: hedged.legs, fixedIncome: undefined }), [6_000_000, 1_000_000]],
]) {
  const expectedCashflow = amounts.reduce((sum, amount, index) => sum + (strategyPosition.legs[index].side === 'buy' ? amount : -amount), 0);
  const result = calculatePositionExit(strategyPosition, { method: 'offset', date: offset.date, netAmounts: amounts }, exitToday);
  assert.equal(result.exitCashflow, expectedCashflow);
  assert.equal(result.profit, entryCashflow(strategyPosition) + expectedCashflow);
}
const hedgedNetOffset = { method: 'offset', date: offset.date, netAmounts: [6_000_000, 1_000_000] };
const hedgedNetClosed = calculatePositionExit(hedged, hedgedNetOffset, exitToday);
assert.equal(hedgedNetClosed.exitCashflow, 5_000_000 + fixedIncomeValue(hedged, offset.date));
assert.equal(hedgedNetClosed.profit, entryCashflow(hedged) + hedgedNetClosed.exitCashflow);
assert.equal(hedgedNetClosed.estimatedFundProceeds, fixedIncomeValue(hedged, offset.date));
assert.equal(netClosed.estimatedFundProceeds, null);
assert.throws(() => calculatePositionExit(conversion, { ...netOffset, netAmounts: [140_000_000] }, exitToday));
assert.throws(() => calculatePositionExit(conversion, { ...netOffset, netAmounts: [140_000_000, -1, 0] }, exitToday));
assert.throws(() => calculatePositionExit(conversion, { ...netOffset, netAmounts: [140_000_000, Number.NaN, 0] }, exitToday));
const exercise = {
  method: 'exercise', date: hedged.expiry, costs: 400, fundProceeds: 110_000_000,
  price: 72000, priceSource: 'market',
  settlements: [{ physical: 1, cash: 0, cashflow: 0 }, { physical: 0, cash: 1, cashflow: -400_000 }],
};
const closedExercise = calculatePositionExit(hedged, exercise, exitToday);
assert.equal(closedExercise.exitCashflow, 41_565_600);
assert.equal(closedExercise.shares, 1000);
assert.equal(closedExercise.shareValue, 72_000_000);
assert.equal(closedExercise.profit, 3_565_600);
assert.throws(() => calculatePositionExit(hedged, { ...exercise, fundProceeds: null }, exitToday));
assert.throws(() => calculatePositionExit(hedged, { ...exercise, settlements: [{ physical: 2, cash: 1, cashflow: 0 }, exercise.settlements[1]] }, exitToday));
assert.throws(() => calculatePositionExit(hedged, exercise, '2026-12-15'));
const actualConversion = calculatePositionExit(conversion, {
  ...exercise, date: conversion.expiry, costs: conversion.expiryCosts,
  price: 75000, fundProceeds: null,
  settlements: [{ physical: 2, cash: 0, cashflow: 0 }, { physical: 0, cash: 0, cashflow: 0 }],
}, exitToday);
assert.equal(actualConversion.profit, expiryOutcome(conversion, 75000).profit);
const expiringSpread = position({
  strategy: 'bull-call-spread',
  legs: [
    leg('call', 'buy', { id: 'lower-call', quantity: 26, strike: 90000 }),
    leg('call', 'sell', { id: 'upper-call', quantity: 26, strike: 100000 }),
  ],
});
const spreadExpiry = {
  method: 'expiry', date: expiringSpread.expiry, costs: 0, fundProceeds: null,
  price: 0, priceSource: 'manual',
  settlements: [{ physical: 0, cash: 0, cashflow: 0 }, { physical: 0, cash: 0, cashflow: 0 }],
};
const lapsedSpread = calculatePositionExit(expiringSpread, spreadExpiry, exitToday);
assert.equal(lapsedSpread.shares, 0);
assert.equal(lapsedSpread.exitCashflow, 0);
assert.equal(lapsedSpread.profit, entryCashflow(expiringSpread));
assert.throws(() => calculatePositionExit(expiringSpread, { ...spreadExpiry, date: offset.date }, exitToday), /تاریخ سررسید/);
assert.throws(() => calculatePositionExit(expiringSpread, { ...spreadExpiry, settlements: [{ physical: 27, cash: 0, cashflow: 0 }, spreadExpiry.settlements[1]] }, exitToday));
const assignedSpread = calculatePositionExit(expiringSpread, {
  ...spreadExpiry, price: 88850,
  settlements: [{ physical: 0, cash: 0, cashflow: 0 }, { physical: 3, cash: 0, cashflow: 0 }],
}, exitToday);
assert.equal(assignedSpread.shares, -3000);
assert.ok(assignedSpread.exitCashflow > 0);
const expiringCollar = position({
  legs: [
    leg('stock', 'buy', { quantity: 10000 }),
    leg('call', 'sell', { quantity: 10, strike: 100000 }),
    leg('put', 'buy', { quantity: 10, strike: 100000 }),
  ],
});
const collarExpiry = {
  ...spreadExpiry, date: expiringCollar.expiry,
  settlements: [{ physical: 0, cash: 0, cashflow: 0 }, { physical: 10, cash: 0, cashflow: 0 }],
};
const exercisedCollar = calculatePositionExit(expiringCollar, collarExpiry, exitToday);
assert.equal(exercisedCollar.shares, 0);
assert.ok(exercisedCollar.exitCashflow > 0);
const heldStock = calculatePositionExit(expiringCollar, {
  ...collarExpiry, price: 88850,
  settlements: [{ physical: 0, cash: 0, cashflow: 0 }, { physical: 0, cash: 0, cashflow: 0 }],
}, exitToday);
assert.equal(heldStock.shares, 10000);
assert.equal(heldStock.shareValue, 888_500_000);
assert.throws(() => calculatePositionExit(expiringCollar, { ...collarExpiry, settlements: spreadExpiry.settlements }, exitToday), /قیمت مبنا/);
assert.equal(current.liveExitProfit, current.profit);
assert.deepEqual(current.liveExitIssues, []);
const afterHours = currentPositionValue(conversion, { ...market, optionSessionOpen: false });
assert.equal(afterHours.liveExitProfit, null);
assert.match(afterHours.liveExitIssues[0], /بسته است/);
assert.equal(current.executable, true);
assert.equal(currentPositionValue(inclusiveTotal, market).profit, current.profit);
assert.equal(current.legs[0].profit, 3995353 - positionCloseFee(conversion, conversion.legs[0], 70000));
assert.equal(current.portfolioValue, 135300000);
assert.equal(current.approximatePortfolioValue, false);
assert.equal(currentPositionValue(position({ closeCosts: 999, legs: conversion.legs.slice(0, 2), strategy: 'covered-call' }), market).portfolioValue, 133600000);
const shallow = currentPositionValue(conversion, { ...market, book: { ...book, bidVolume: 1 } });
assert.equal(shallow.portfolioValue, current.portfolioValue);
assert.equal(shallow.approximatePortfolioValue, false);
assert.equal(shallow.closeCashflow, null);
assert.equal(shallow.liveExitProfit, null);
assert.match(shallow.liveExitIssues[0], /حجم/);
const oneSided = currentPositionValue(conversion, { ...market, rows: [{ ...rows[0], ask: 0, lastPrice: 3350 }, rows[1]] });
assert.equal(oneSided.portfolioValue, 135100000);
assert.equal(oneSided.approximatePortfolioValue, true);
const noStockBook = currentPositionValue(conversion, { ...market, book: undefined, rows: rows.map((row) => ({ ...row, underlyingLast: 69900, underlyingInsCode: '123' })) });
assert.equal(noStockBook.portfolioValue, 135000000);
assert.equal(noStockBook.approximatePortfolioValue, true);
assert.equal(currentPositionValue(conversion, { ...market, now: now + 31000 }).approximatePortfolioValue, true);
assert.equal(currentPositionValue(conversion, { ...market, rows: [] }).portfolioValue, null);
assert.equal(currentPositionValue(conversion, { ...market, healthy: false }).profit, null);
assert.equal(currentPositionValue(conversion, { ...market, now: now + 31000 }).profit, null);
assert.equal(currentPositionValue(conversion, { ...market, rows: rows.map((row) => ({ ...row, askVolume: 1 })) }).profit, null);
assert.equal(currentPositionValue(conversion, { ...market, book: { ...book, bidVolume: 1999 } }).profit, null);
assert.equal(currentPositionValue(conversion, { ...market, rows: [] }).profit, null);
assert.equal(currentPositionValue(conversion, { ...market, rows: rows.map((row) => ({ ...row, contractSize: 100 })) }).profit, null);
const manual = { ...conversion, legs: conversion.legs.map((item) => ({ ...item, manualMark: item.entryPrice })) };
assert.equal(currentPositionValue(manual, market).executable, false);
assert.equal(currentPositionValue(manual, market).liveExitProfit, current.liveExitProfit);
assert.equal(currentPositionValue(manual, { ...market, rows: [] }).liveExitProfit, null);
assert.equal(currentPositionValue(manual, market).portfolioValue, 131700000);
assert.equal(currentPositionValue(manual, market).approximatePortfolioValue, true);
assert.equal(currentPositionValue(manual, { ...market, now: Date.parse('2026-12-17T08:00:00Z') }).profit, null);
assert.equal(currentPositionValue(manual, { ...market, now: Date.parse('2026-12-17T08:00:00Z') }).portfolioValue, null);
assert.equal(currentPositionValue(conversion, { ...market, book: { ...book, marketDate: '20261101' } }).liveExitProfit, null);
const hedgeWithLiveOptions = currentPositionValue(hedged, {
  ...market,
  rows: hedged.legs.map((item) => ({ ...rows[0], strikePrice: item.strike })),
});
assert.equal(hedgeWithLiveOptions.liveExitProfit, null);
assert.match(hedgeWithLiveOptions.liveExitIssues[0], /صندوق درآمد ثابت/);
const hedgeWithFund = {
  ...hedged,
  fixedIncome: { ...hedged.fixedIncome, holding: { symbol: 'لبخند', units: 3500 } },
};
assert.deepEqual(restoreOptionPosition(JSON.parse(JSON.stringify(hedgeWithFund))), hedgeWithFund);
assert.ok(validatePosition({ ...hedgeWithFund, fixedIncome: { ...hedgeWithFund.fixedIncome, holding: { symbol: 'لبخند', units: 0 } } }).length);
const fundBook = {
  fundSymbol: 'لبخند', assetKind: 'fixed-income-etf', bid: 32_000, bidVolume: 3500,
  marketDate: '20261102', fetchedAt,
};
const hedgeMarket = { ...market, fundBook, rows: hedged.legs.map((item) => ({ ...rows[0], strikePrice: item.strike })) };
assert.equal(currentPositionValue(hedgeWithFund, hedgeMarket).liveExitProfit, 1_758_700 - hedgeWithFund.legs.reduce((sum, item) => sum + positionCloseFee(hedgeWithFund, item, item.side === 'buy' ? 3200 : 3300), 0));
assert.deepEqual(currentPositionValue(hedgeWithFund, hedgeMarket).liveExitIssues, []);
const liveHedge = currentPositionValue(hedgeWithFund, hedgeMarket);
assert.equal(liveHedge.liveExitProfit - liveHedge.liveSpreadProfit,
  32_000 * 3500 - roundPositionFee(32_000 * 3500 * POSITION_FEES['fixed-income-etf'].sell) - hedgeWithFund.fixedIncome.capital);
assert.equal(positionCloseFee(hedgeWithFund, { ...hedgeWithFund.legs[0], quantity: 685 }, 68), 47_978);
assert.equal(positionCloseFee(hedgeWithFund, { ...hedgeWithFund.legs[1], quantity: 685 }, 37), 26_106);
const shallowFund = currentPositionValue(hedgeWithFund, { ...hedgeMarket, fundBook: { ...fundBook, bidVolume: 3499 } });
assert.equal(shallowFund.liveExitProfit, null);
assert.match(shallowFund.liveExitIssues[0], /حجم سرخط خرید/);
assert.equal(currentPositionValue(hedgeWithFund, { ...hedgeMarket, fundBook: { ...fundBook, marketDate: '20261101' } }).liveExitProfit, null);
assert.equal(currentPositionValue(hedgeWithFund, { ...hedgeMarket, fundBook: { ...fundBook, fundSymbol: 'دیگر' } }).liveExitProfit, null);
const duplicateLong = { ...conversion.legs[2], id: 'duplicate' };
const duplicate = currentPositionValue({ ...conversion, strategy: 'custom', legs: [...conversion.legs, duplicateLong] }, market);
assert.equal(duplicate.liveExitProfit, null);
assert.match(duplicate.liveExitIssues[0], /مجموع پایه‌های هم‌جهت/);

const naked = position({ strategy: 'short-call', legs: [leg('call', 'sell')] });
assert.equal(expiryRisk(naked).maxLoss, Infinity);
assert.equal(expiryOutcome(naked, 75000).sharesToSource, 2000);
const long = position({ strategy: 'long-call', legs: [leg('call', 'buy')], capital: null });
assert.equal(expiryRisk(long).maxProfit, Infinity);
assert.equal(expiryOutcome(long, 75000).grossCashRequired, 136068400);
assert.equal(expiryOutcome(long, 75000).returnPercent, expiryOutcome(long, 75000).profit / -entryCashflow(long) * 100);
const spread = position({ strategy: 'bull-call-spread', legs: [leg('call', 'buy'), leg('call', 'sell', { id: 'higher', strike: 70000, entryPrice: 1000 })] });
assert.deepEqual(validatePosition(spread), []);
assert.ok(expiryOutcome(spread, 0).profit < expiryOutcome(spread, 75000).profit);
const narrow = { ...spread, assetKind: 'stock', legs: [spread.legs[0], { ...spread.legs[1], strike: 68001 }] };
assert.ok(expiryOutcome(narrow, 75000).profit < expiryOutcome(narrow, 0).profit);
assert.equal(currentPositionValue(spread, { ...market, book: undefined, rows: [rows[0], { ...rows[0], strikePrice: 70000, bid: 1100, ask: 1300 }] }).portfolioValue, 4100000);
assert.equal(expiryOutcome(spread, 75000).grossCashRequired, 136068400); // No cross-leg cash netting.
assert.equal(expiryOutcome(spread, 75000).sharesToSource, 2000);
for (const p of [long, spread]) for (const root of expiryRisk(p).breakEvens) assert.ok(Math.abs(expiryOutcome(p, root).profit) < 0.01);

// A fee jump can cross zero without an actual zero payoff.
const jump = position({ strategy: 'custom', legs: [leg('call', 'sell', { quantity: 1, contractSize: 1, strike: 100, entryMode: 'inclusive', entryPrice: 0.5 })], extraEntryCosts: 0, expiryCosts: 0 });
assert.deepEqual(expiryRisk(jump).breakEvens, []);
assert.ok(expiryOutcome(jump, 100).profit > 0);
assert.ok(expiryOutcome(jump, 100.01).profit < 0);

assert.equal(positionDate('2026/12/16'), '2026-12-16');
assert.equal(positionDate('2026-02-30'), '');
assert.equal(tehranToday(Date.parse('2026-11-01T21:00:00Z')), '2026-11-02');
assert.equal(daysUntilExpiry(conversion, now), 44);
assert.equal(isOptionPosition(conversion), true);
assert.equal(isOptionPosition({ ...legacy, assetKind: undefined }), true);
for (const value of [null, {}, { ...conversion, assetKind: 'commodity-etf' }, { ...conversion, assetKind: undefined }, { ...conversion, legs: [null] }, { ...conversion, strategy: 'toString' }, { ...conversion, expiry: '2026-02-30' }, { ...conversion, legs: conversion.legs.map((item) => ({ ...item, entryMode: 'unknown' })) }]) assert.equal(isOptionPosition(value), false);

assert.equal(POSITION_FEES.stock.buy, fees.stock_buy);
assert.equal(POSITION_FEES.stock.sell, fees.stock_sell);
assert.equal(POSITION_FEES.option.tseBuy, fees.option_buy_tse);
assert.equal(POSITION_FEES.option.ifbBuy, fees.option_buy_ifb);
assert.equal(POSITION_FEES.exercise, fees.option_exercise);
assert.equal(POSITION_FEES.transferTax, fees.stock_settlement_tax);
console.log('Position entry modes, fee/tax matrix, actual expiry outcomes, legacy migration, valuation, risk and date checks passed.');
