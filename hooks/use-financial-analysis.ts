'use client';

import { useEffect, useState } from 'react';
import { requestFinancialAnalysis, type FinancialAnalysisItem, type FinancialAnalysisRequest } from '@/lib/financial-api';
import { marketAnalysisSignature } from '@/lib/market-analysis-cache';
import { recordTiming } from '@/lib/performance-metrics';

type Result = { scope: string; signature: string; items: FinancialAnalysisItem[]; updatedAt: string; error: string; refreshing: boolean };
const empty: Result = { scope: '', signature: '', items: [], updatedAt: '', error: '', refreshing: false };

export function useFinancialAnalysis(request: FinancialAnalysisRequest | null) {
  const [result, setResult] = useState<Result>(empty);
  const [attempt, setAttempt] = useState(0);
  // Feed timestamps are for freshness, not financial input. Identical quotes
  // must not cancel an in-progress calculation or start another one.
  const serializedRequest = request ? marketAnalysisSignature(request) : '';
  const requestScope = request ? JSON.stringify({
    strategy: request.strategy, maturityKey: request.maturityKey,
    underlying: request.options[0]?.underlying ?? '',
    optionIds: request.options.map(option => option.id).sort(),
    assetKind: request.underlying.assetKind,
    hasExistingPosition: request.underlying.hasExistingPosition ?? false,
    ownedCostBasis: request.underlying.ownedCostBasis ?? null,
    ownedUnderlyingUnits: request.underlying.ownedUnderlyingUnits ?? null,
    conversionCallContracts: request.conversionCallContracts ?? 1,
    conversionPutContracts: request.conversionPutContracts ?? 1,
  }) : '';

  useEffect(() => {
    if (!serializedRequest) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const started = performance.now();
    // oxlint-disable-next-line react/react-compiler
    setResult(previous => ({ ...(previous.scope === requestScope ? previous : empty), scope: requestScope, refreshing: true, error: '' }));
    void requestFinancialAnalysis(JSON.parse(serializedRequest) as FinancialAnalysisRequest, controller.signal)
      .then(items => {
        if (controller.signal.aborted) return;
        recordTiming('محاسبهٔ مالی', performance.now() - started);
        setResult({ scope: requestScope, signature: serializedRequest, items, updatedAt: new Date().toISOString(), error: '', refreshing: false });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setResult(previous => ({ ...previous, refreshing: false,
          error: reason instanceof Error ? reason.message : 'محاسبه مالی ناموفق بود.' }));
        retry = setTimeout(() => setAttempt(value => value + 1), 5000);
      });
    return () => { controller.abort(); clearTimeout(retry); };
  }, [requestScope, serializedRequest, attempt]);

  const current = requestScope && result.scope === requestScope ? result : empty;
  return {
    items: current.items, error: current.error, updatedAt: current.updatedAt,
    refreshing: !!request && (current.refreshing || (!current.error && current.signature !== serializedRequest)),
    loading: !!request && !current.updatedAt && !current.error,
  };
}
