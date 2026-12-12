import type { OptionRow } from '../domain/market';
import type { FinancialAnalysisItem, FinancialStrategy } from './financial-api';
import fees from '../backend/financial_service/fees.json';
import { POSITION_FEES, positionDate, positionLegEntry, simpleCollateralInterest, units, type OptionPosition, type PositionLeg } from './positions';
import { normalizeSymbol } from './format';

export type CollateralStrategy = FinancialStrategy | 'hedged-bull-call-spread';
export type StrategyCollateralFilter = {
  kind: 'stock' | 'option' | 'cash';
  sourceId: string;
  cashSource: 'market' | 'manual';
  cashAmount: string;
  annualRate: string;
};
export type CollateralHolding = {
  id: string;
  position: OptionPosition;
  leg: PositionLeg;
  available: number;
  unitCost: number;
};
export type StrategyCollateralQuote = { capital: number; interest: number; capacity: number };

export function usesStrategyCollateralLeg(strategy: CollateralStrategy, kind: StrategyCollateralFilter['kind']) {
  if (kind === 'stock') return strategy === 'covered-call' || strategy === 'conversion';
  return kind === 'option' && (strategy === 'bull-call-spread' || strategy === 'hedged-bull-call-spread');
}

export function defaultStrategyCollateral(strategy: CollateralStrategy): StrategyCollateralFilter {
  const kind = usesStrategyCollateralLeg(strategy, 'stock') ? 'stock'
    : usesStrategyCollateralLeg(strategy, 'option') ? 'option' : 'cash';
  return { kind, sourceId: '', cashSource: 'market', cashAmount: '', annualRate: '' };
}

const holdingId = (positionId: string, legId: string) => JSON.stringify([positionId, legId]);
export function holdingMatchesUnderlying(holding: CollateralHolding, option: OptionRow) {
  const { position } = holding;
  return position.underlyingInsCode
    ? position.underlyingInsCode === option.underlyingInsCode
    : normalizeSymbol(position.underlying) === normalizeSymbol(option.underlying);
}

export function availableCollateralHoldings(positions: OptionPosition[]): CollateralHolding[] {
  const reserved = new Map<string, number>();
  for (const position of positions) {
    for (const leg of position.legs) {
      const collateral = leg.collateral;
      if (leg.side !== 'sell' || !collateral || collateral.kind === 'cash') continue;
      const id = holdingId(collateral.positionId ?? position.id, collateral.legId);
      reserved.set(id, (reserved.get(id) ?? 0) + units(leg));
    }
  }
  return positions.flatMap((position) => position.legs.flatMap((leg) => {
    if (leg.side !== 'buy') return [];
    const id = holdingId(position.id, leg.id);
    const available = units(leg) - (reserved.get(id) ?? 0);
    const unitCost = positionLegEntry(position, leg).unitNetPrice;
    return available > 0 && Number.isFinite(unitCost) ? [{ id, position, leg, available, unitCost }] : [];
  }));
}

export function estimateInitialOptionMargin(option: OptionRow, bookClosingPrice?: number) {
  const spot = option.underlyingClosingPrice || bookClosingPrice || 0;
  const size = option.contractSize ?? 0;
  if (!Number.isSafeInteger(size) || size <= 0 ||
    ![spot, option.strikePrice, option.bid, option.bidVolume].every((value) => Number.isFinite(value) && value > 0)) return null;
  const call = option.type === 'call';
  const outOfMoney = Math.max(0, call ? option.strikePrice - spot : spot - option.strikePrice);
  const marginBase = Math.max(fees.option_margin_a * spot - outOfMoney,
    fees.option_margin_b * (call ? spot : option.strikePrice)) * size;
  const step = fees.option_margin_rounding;
  // The exchange adds one step even when the risk amount is already a multiple.
  const roundedRisk = (Math.floor(marginBase / step) + 1) * step;
  const initialMargin = roundedRisk + option.bid * size;
  return Number.isSafeInteger(initialMargin) ? initialMargin : null;
}

export function quoteStrategyCollateral(
  strategy: CollateralStrategy, filter: StrategyCollateralFilter, holding: CollateralHolding | undefined,
  primary: OptionRow, secondary?: OptionRow, contracts = 1, bookClosingPrice?: number,
): StrategyCollateralQuote | null {
  const size = primary.contractSize ?? 0;
  if (!Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(contracts) || contracts <= 0) return null;
  if (secondary && secondary.contractSize !== size) return null;
  const saleUnits = size * contracts;
  if (filter.kind === 'cash') {
    const sold = strategy === 'bull-call-spread' || strategy === 'hedged-bull-call-spread' ? secondary : primary;
    const amount = filter.cashSource === 'manual' ? Number(filter.cashAmount)
      : sold ? estimateInitialOptionMargin(sold, bookClosingPrice) : null;
    const rate = Number(filter.annualRate);
    if (amount === null || !filter.annualRate.trim() ||
      !Number.isSafeInteger(amount) || amount <= 0 || !Number.isFinite(rate) || rate < 0) return null;
    const capital = amount * (saleUnits / size);
    const days = Math.max(0, Math.floor(primary.daysToMaturity));
    const interest = simpleCollateralInterest(capital, rate, days);
    return Number.isSafeInteger(capital) && Number.isFinite(capital + interest) ? { capital, interest, capacity: Infinity } : null;
  }
  if (!filter.sourceId) {
    return usesStrategyCollateralLeg(strategy, filter.kind) ? { capital: 0, interest: 0, capacity: Infinity } : null;
  }
  if (!holding || holding.id !== filter.sourceId) return null;
  const { position, leg, unitCost, available } = holding;
  if (!holdingMatchesUnderlying(holding, primary)) return null;
  if (filter.kind === 'stock') {
    if (leg.kind !== 'stock') return null;
  } else {
    const short = secondary;
    if (!short || leg.kind !== 'call' ||
      positionDate(position.expiry) !== positionDate(short.maturity) ||
      leg.strike >= short.strikePrice) return null;
  }
  const capacity = Math.floor(available / saleUnits);
  if (capacity < 1) return null;
  const includedInTrade = filter.kind === 'stock' && usesStrategyCollateralLeg(strategy, filter.kind);
  return { capital: includedInTrade ? 0 : unitCost * saleUnits, interest: 0, capacity };
}

export function applyStrategyCollateral(
  strategy: FinancialStrategy, result: FinancialAnalysisItem, primary: OptionRow, secondary: OptionRow | undefined,
  filter: StrategyCollateralFilter, holding: CollateralHolding | undefined, spot: number, bookClosingPrice?: number,
): FinancialAnalysisItem | null {
  const collateral = quoteStrategyCollateral(strategy, filter, holding, primary, secondary, result.callContracts ?? 1, bookClosingPrice);
  if (!collateral) return null;
  const { capital, interest } = collateral;
  const size = primary.contractSize!;
  const volume = Math.min(result.executableVolume, collateral.capacity);
  const adjusted = { ...result, collateral, executableVolume: volume };
  const percent = (profit: number, basis: number) => basis > 0 && Number.isFinite(profit) ? profit / basis * 100 : null;
  const ytm = (value: number | null) => {
    if (value === null || value < -100 || primary.daysToMaturity <= 0) return null;
    const result = Math.expm1(Math.log1p(value / 100) * 365 / primary.daysToMaturity) * 100;
    return Number.isFinite(result) ? result : null;
  };
  const addInterest = (value: number | null | undefined) => value == null ? null : value + interest;
  if (strategy === 'conversion') {
    const investment = result.totalNetInvestment ?? Number.NaN;
    const committed = Math.max(0, investment) + capital;
    const minimumProfit = addInterest(result.minimumProfit);
    const returnOnCommittedCapitalPercent = percent(minimumProfit ?? Number.NaN, committed);
    const initialMargin = filter.kind === 'cash' ? capital : 0;
    const coveredUnits = result.coveredUnderlyingUnits || size;
    const sellFee = primary.market === 'فرابورس' ? POSITION_FEES.option.ifbSell : POSITION_FEES.option.tseSell;
    const saleCredit = primary.bid * coveredUnits * (1 - sellFee);
    const releasedCash = initialMargin + interest;
    return { ...adjusted, minimumProfit, maximumProfit: addInterest(result.maximumProfit),
      profit: result.profit === null ? null : result.profit + interest / coveredUnits,
      guaranteedMaturityProceeds: result.guaranteedMaturityProceeds == null ? null : result.guaranteedMaturityProceeds + releasedCash,
      maturityProceeds: result.maturityProceeds == null ? null : result.maturityProceeds + releasedCash / coveredUnits,
      initialMargin, marginCashTopUp: Math.max(0, initialMargin - saleCredit), cashMarginRequired: filter.kind === 'cash',
      capitalRequired: Number.isFinite(committed) ? committed : null,
      profitPerContract: minimumProfit === null ? null : minimumProfit / (result.callContracts ?? 1),
      returnPercent: percent(minimumProfit ?? Number.NaN, investment),
      minimumReturnPercent: percent(minimumProfit ?? Number.NaN, investment),
      minimumYtmPercent: ytm(percent(minimumProfit ?? Number.NaN, investment)),
      returnOnCommittedCapitalPercent, ytmOnCommittedCapitalPercent: ytm(returnOnCommittedCapitalPercent) };
  }
  const entry = result.entryCost ?? Number.NaN;
  const capitalPerUnit = Math.max(0, entry) + capital / size;
  const interestPerUnit = interest / size;
  const profit = strategy === 'covered-call'
    ? primary.strikePrice - entry - result.shortExerciseCost + interestPerUnit
    : (secondary?.strikePrice ?? Number.NaN) - primary.strikePrice - entry -
      result.longExerciseCost - result.shortExerciseCost + interestPerUnit;
  const maxReturnPercent = percent(profit, capitalPerUnit);
  const maxLoss = result.maxLoss === null ? null : strategy === 'bull-call-spread' && interest > 0
    ? Math.max(0, entry + result.longExerciseCost - interestPerUnit, -profit)
    : result.maxLoss;
  const baseBreakEven = result.breakEven;
  let breakEven = baseBreakEven === null ? null : baseBreakEven - interestPerUnit;
  if (breakEven !== null && secondary && strategy === 'bull-call-spread' && interest > 0) {
    breakEven = maxLoss === 0 ? 0 : breakEven >= primary.strikePrice && breakEven <= secondary.strikePrice ? breakEven : null;
  }
  const reference = strategy === 'covered-call' ? result.underlyingReferencePrice ?? spot : spot;
  return { ...adjusted, maxLoss, maxReturnPercent, breakEven, ytmPercent: ytm(maxReturnPercent),
    profit: Number.isFinite(profit) ? profit : null,
    capitalRequired: Number.isFinite(capitalPerUnit) ? capitalPerUnit * size : null,
    hedgePercent: breakEven !== null && reference > 0 ? (breakEven / reference - 1) * 100 : null,
    riskReward: maxLoss !== null && maxLoss > 0 && Number.isFinite(profit) ? profit / maxLoss : null };
}
