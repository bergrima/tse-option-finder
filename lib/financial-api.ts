import type { OptionRow } from '@/domain/market';

export type FinancialStrategy =
  | 'covered-call'
  | 'bull-call-spread'
  | 'bear-call-spread'
  | 'conversion'
  | 'long-straddle';

export type UnderlyingExecution = {
  buyBlockedReason?: string;
  ask: number;
  askVolume: number;
  spot: number;
  assetKind: AssetKind;
  hasExistingPosition?: boolean;
};

export type AssetKind =
  | 'stock'
  | 'equity-etf'
  | 'mixed-etf'
  | 'fixed-income-etf'
  | 'commodity-etf';

export type PricingAssumptions = {
  riskFreeRate: number;
  volatility: number;
  dividendYield: number;
};

export type FinancialAnalysisItem = {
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
  blackScholesPrice: number | null;
  netInvestment: number | null;
  maturityProceeds: number | null;
  profit: number | null;
  returnPercent: number | null;
  lowerBreakEven: number | null;
  upperBreakEven: number | null;
  totalPremium: number | null;
  downsideMaxProfit: number | null;
};

export type FinancialAnalysisRequest = {
  strategy: FinancialStrategy;
  options: OptionRow[];
  maturityKey: string;
  underlying: UnderlyingExecution;
  pricing?: PricingAssumptions;
};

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
  return payload.items;
}

export function financialNumber(value: number | null | undefined) {
  return value ?? Number.NaN;
}
