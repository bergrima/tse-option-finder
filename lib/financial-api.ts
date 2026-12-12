import type { OptionRow } from '@/domain/market';
import type { StrategyCollateralQuote } from './strategy-collateral';

export type FinancialStrategy =
  | 'covered-call'
  | 'bull-call-spread'
  | 'conversion';

export type UnderlyingExecution = {
  buyBlockedReason?: string;
  ask: number;
  askVolume: number;
  spot: number;
  assetKind: AssetKind;
  hasExistingPosition?: boolean;
  ownedCostBasis?: number;
  cashMarginRequired?: boolean;
  marginReferencePrice?: number;
  ownedUnderlyingUnits?: number;
};

export type AssetKind =
  | 'stock'
  | 'equity-etf'
  | 'mixed-etf'
  | 'fixed-income-etf'
  | 'commodity-etf';

export type FinancialAnalysisItem = {
  collateral?: StrategyCollateralQuote;
  entryCost: number | null;
  longExerciseCost: number;
  shortExerciseCost: number;
  optionId?: string;
  longOptionId?: string;
  shortOptionId?: string;
  callOptionId?: string;
  putOptionId?: string;
  activeTrading: boolean;
  inactiveReasons: string[];
  executableVolume: number;
  breakEven: number | null;
  maxReturnPercent: number | null;
  maxLoss: number | null;
  ytmPercent: number | null;
  hedgePercent: number | null;
  distanceToMaxProfitPercent: number | null;
  riskReward: number | null;
  underlyingReferencePrice: number | null;
  netInvestment: number | null;
  maturityProceeds: number | null;
  profit: number | null;
  returnPercent: number | null;
  initialMargin: number | null;
  marginCashTopUp: number | null;
  capitalRequired: number | null;
  profitPerContract: number | null;
  returnOnCommittedCapitalPercent: number | null;
  ytmOnCommittedCapitalPercent: number | null;
  cashMarginRequired: boolean | null;
  callContracts: number | null;
  putContracts: number | null;
  coveredUnderlyingUnits: number | null;
  extraPutContracts: number | null;
  extraPutUnits: number | null;
  extraPutEntryCost: number | null;
  minimumProfit: number | null;
  maximumExtraPutProfit: number | null;
  maximumProfit: number | null;
  minimumReturnPercent: number | null;
  minimumYtmPercent: number | null;
  callExecutableVolume: number | null;
  putExecutableVolume: number | null;
  underlyingBuyFeeRate: number | null;
  settlementFeeRate: number | null;
  totalNetInvestment: number | null;
  guaranteedMaturityProceeds: number | null;
};

export type FinancialAnalysisRequest = {
  strategy: FinancialStrategy;
  options: OptionRow[];
  maturityKey: string;
  underlying: UnderlyingExecution;
  conversionCallContracts?: number;
  conversionPutContracts?: number;
};

function reconcileBullSpreadMetrics(items: FinancialAnalysisItem[], options: OptionRow[]) {
  const optionsById = new Map(options.map((option) => [option.id, option]));
  return items.map((item) => {
    const { entryCost, longExerciseCost, shortExerciseCost } = item;
    if (entryCost === null || !Number.isFinite(entryCost)) return item;
    const maxLoss = Math.max(entryCost, 0);
    // Older services include exercise fees in maxLoss and use a different payoff scenario for return.
    if (item.maxLoss === maxLoss) return item;

    const longCall = optionsById.get(item.longOptionId ?? '');
    const shortCall = optionsById.get(item.shortOptionId ?? '');
    if (!longCall || !shortCall || !Number.isFinite(longExerciseCost) || !Number.isFinite(shortExerciseCost)) return item;

    const profit = shortCall.strikePrice - longCall.strikePrice - entryCost - longExerciseCost - shortExerciseCost;
    const riskReward = maxLoss > 0 ? profit / maxLoss : Number.NaN;
    const maxReturnPercent = riskReward * 100;
    const days = longCall.daysToMaturity;
    const ytmPercent = days > 0 && riskReward > -1
      ? Math.expm1(Math.log1p(riskReward) * 365 / days) * 100
      : Number.NaN;
    return {
      ...item,
      maxLoss,
      riskReward: Number.isFinite(riskReward) ? riskReward : null,
      maxReturnPercent: Number.isFinite(maxReturnPercent) ? maxReturnPercent : null,
      ytmPercent: Number.isFinite(ytmPercent) ? ytmPercent : null,
    };
  });
}

export async function requestFinancialAnalysis(
  request: FinancialAnalysisRequest,
  signal?: AbortSignal,
) {
  const response = await fetch('/api/financial-analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    cache: 'no-store',
    signal,
  });
  const responseText = await response.text();
  let payload: {
    items?: FinancialAnalysisItem[];
    error?: string;
    detail?: string;
  } = {};
  try {
    payload = JSON.parse(responseText) as typeof payload;
  } catch {
    throw new Error(
      response.ok
        ? 'پاسخ سرویس محاسبات مالی قابل خواندن نبود.'
        : 'سرویس محاسبات مالی هنگام محاسبه با خطا روبه‌رو شد.',
    );
  }
  if (!response.ok || !Array.isArray(payload.items)) {
    throw new Error(payload.error || payload.detail || 'محاسبه مالی ناموفق بود.');
  }
  return request.strategy === 'bull-call-spread'
    ? reconcileBullSpreadMetrics(payload.items, request.options)
    : payload.items;
}

export function financialNumber(value: number | null | undefined) {
  return value ?? Number.NaN;
}
