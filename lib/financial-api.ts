import type { OptionRow } from '@/domain/market';

export type FinancialStrategy =
  | 'covered-call'
  | 'bull-call-spread'
  | 'conversion';

export type UnderlyingExecution = {
  ask: number;
  askVolume: number;
  spot: number;
  isEtf: boolean;
  hasExistingPosition?: boolean;
};

export type PricingAssumptions = {
  riskFreeRate: number;
  volatility: number;
  dividendYield: number;
};

export type FinancialAnalysisItem = {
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
  const payload = (await response.json()) as {
    items?: FinancialAnalysisItem[];
    error?: string;
  };
  if (!response.ok || !Array.isArray(payload.items)) {
    throw new Error(payload.error || 'محاسبه مالی ناموفق بود.');
  }
  return payload.items;
}

export function financialNumber(value: number | null | undefined) {
  return value ?? Number.NaN;
}
