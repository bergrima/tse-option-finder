const TSETMC_BASE_URL = 'https://cdn.tsetmc.com/api';
const DEFAULT_FINANCIAL_API_URL = 'http://127.0.0.1:8000';

const REQUEST_HEADERS = {
  Accept: 'application/json',
  'Cache-Control': 'no-cache',
  'User-Agent': 'Mozilla/5.0 OptionFinder/1.0',
};

type TsetmcRequest = {
  directPath: string;
  proxyPath: string;
  signal?: AbortSignal;
};

export async function fetchTsetmcJson<T>({
  directPath,
  proxyPath,
  signal,
}: TsetmcRequest): Promise<T> {
  const financialApiUrl = (
    process.env.FINANCIAL_API_URL ?? DEFAULT_FINANCIAL_API_URL
  ).replace(/\/$/, '');
  const attempts = [
    `${financialApiUrl}/market/${proxyPath.replace(/^\//, '')}`,
    `${TSETMC_BASE_URL}/${directPath.replace(/^\//, '')}`,
  ];
  const errors: string[] = [];

  for (const url of attempts) {
    try {
      const response = await fetch(url, {
        headers: REQUEST_HEADERS,
        signal,
        cache: 'no-store',
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(payload?.detail || `پاسخ ${response.status}`);
      }
      return (await response.json()) as T;
    } catch (reason) {
      if (signal?.aborted) throw reason;
      errors.push(reason instanceof Error ? reason.message : String(reason));
    }
  }

  throw new Error(
    errors.filter(Boolean).join(' | ') || 'ارتباط با TSETMC برقرار نشد.',
  );
}
