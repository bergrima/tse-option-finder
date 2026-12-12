import type { FinancialAnalysisRequest } from './financial-api';

// Collection timestamps change on every feed poll but do not affect the payoff.
export function marketAnalysisSignature(request: FinancialAnalysisRequest) {
  return JSON.stringify({
    ...request,
    options: request.options.map(({ quoteFetchedAt: _fetchedAt, ...option }) => option),
  });
}
