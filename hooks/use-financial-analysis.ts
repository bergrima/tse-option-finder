'use client';

import { useEffect, useRef, useState } from 'react';
import {
  requestFinancialAnalysis,
  type FinancialAnalysisItem,
  type FinancialAnalysisRequest,
} from '@/lib/financial-api';

export function useFinancialAnalysis(request: FinancialAnalysisRequest | null) {
  const [items, setItems] = useState<FinancialAnalysisItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const resolvedScopeRef = useRef('');
  const serializedRequest = request ? JSON.stringify(request) : '';
  const requestScope = request
    ? JSON.stringify({
        strategy: request.strategy,
        maturityKey: request.maturityKey,
        underlying: request.options[0]?.underlying ?? '',
        optionIds: request.options.map((option) => option.id).sort(),
        assetKind: request.underlying.assetKind,
        hasExistingPosition: request.underlying.hasExistingPosition ?? false,
        ownedCostBasis: request.underlying.ownedCostBasis ?? null,
        ownedUnderlyingUnits: request.underlying.ownedUnderlyingUnits ?? null,
        conversionCallContracts: request.conversionCallContracts ?? 1,
        conversionPutContracts: request.conversionPutContracts ?? 1,
      })
    : '';

  useEffect(() => {
    if (!serializedRequest) return;

    const controller = new AbortController();
    const isBackgroundRefresh = resolvedScopeRef.current === requestScope;
    if (!isBackgroundRefresh) {
      // oxlint-disable-next-line react/react-compiler
      setItems([]);
      // oxlint-disable-next-line react/react-compiler
      setLoading(true);
    }
    // oxlint-disable-next-line react/react-compiler
    setError('');
    void requestFinancialAnalysis(
      JSON.parse(serializedRequest) as FinancialAnalysisRequest,
      controller.signal,
    )
      .then((nextItems) => {
        resolvedScopeRef.current = requestScope;
        setItems(nextItems);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (!isBackgroundRefresh) {
          setItems([]);
          setError(
            reason instanceof Error
              ? reason.message
              : 'محاسبه مالی ناموفق بود.',
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [requestScope, serializedRequest]);

  return serializedRequest
    ? { items, loading, error }
    : { items: [], loading: false, error: '' };
}
