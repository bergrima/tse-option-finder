import { fetchTsetmcJson } from '@/lib/tsetmc-api';
import { oldestQuoteTimestamp } from '@/lib/data-freshness';
import { createResponseCache } from '@/lib/response-cache';

type Market = { code: 1 | 2; name: 'بورس' | 'فرابورس' };
type RawOption = Record<string, unknown>;
type OptionSnapshot = ReturnType<typeof makeOption> & { quoteFetchedAt: string };

const MARKETS: Market[] = [
  { code: 1, name: 'بورس' },
  { code: 2, name: 'فرابورس' },
];
const STALE_MARKET_TTL_MS = 60_000;
const marketCache = new Map<
  Market['code'],
  { data: OptionSnapshot[]; fetchedAt: number }
>();

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function date(value: unknown): string {
  const raw = typeof value === 'number' ? String(value) : text(value);
  const compact = raw.replaceAll('-', '');
  if (!/^\d{8}$/.test(compact)) return raw;
  return `${compact.slice(0, 4)}/${compact.slice(4, 6)}/${compact.slice(6, 8)}`;
}

function jalaliMaturity(description: string): string {
  return description.match(/\d{4}\/\d{2}\/\d{2}/)?.[0] ?? '';
}

function underlyingFrom(row: RawOption): string {
  const explicit = text(row.lval30_UA ?? row.lVal30_UA ?? row.UA);
  if (explicit) return explicit;
  const description = text(row.lVal30_C ?? row.description_C);
  const match = description.match(/اختيارخ\s+([^\-–]+)/);
  return (
    match?.[1]?.trim() ??
    description.split('-')[0].replace('اختيارخ', '').trim()
  );
}

function makeOption(row: RawOption, market: Market, kind: 'C' | 'P') {
  const type = kind === 'C' ? 'call' : 'put';
  const ticker = text(row[`lVal18AFC_${kind}`] ?? row[`symbol_${kind}`]);
  const description = text(row[`lVal30_${kind}`] ?? row[`description_${kind}`]);
  const lastPrice = numeric(row[`pDrCotVal_${kind}`] ?? row[`last_${kind}`]);
  return {
    id: `${market.code}-${kind}-${ticker}`,
    ticker,
    type,
    underlying: underlyingFrom(row),
    underlyingInsCode: text(row.uaInsCode),
    market: market.name,
    contractSize: numeric(row.contractSize),
    lastPrice,
    bid: numeric(row[`pMeDem_${kind}`] ?? row[`bidP_${kind}`]),
    bidVolume: numeric(row[`qTitMeDem_${kind}`] ?? row[`bidV_${kind}`]),
    ask: numeric(row[`pMeOf_${kind}`] ?? row[`askP_${kind}`]),
    askVolume: numeric(row[`qTitMeOf_${kind}`] ?? row[`askV_${kind}`]),
    strikePrice: numeric(row.strikePrice),
    daysToMaturity: numeric(row.remainedDay),
    maturity: date(row.endDate),
    maturityJalali: jalaliMaturity(description),
    openInterest: numeric(row[`oP_${kind}`] ?? row[`oi_${kind}`]),
    volume: numeric(row[`qTotTran5J_${kind}`] ?? row[`volume_${kind}`]),
    underlyingLast: numeric(
      row.pDrCotVal_UA ?? row.pClosing_UA ?? row.close_UA,
    ),
    underlyingClosingPrice: numeric(row.pClosing_UA ?? row.close_UA) || undefined,
    underlyingYesterday: numeric(row.priceYesterday_UA ?? row.yesterday_UA),
  };
}

async function fetchMarket(market: Market) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const payload = await fetchTsetmcJson<{
      instrumentOptMarketWatch?: RawOption[];
    }>({
      directPath: `Instrument/GetInstrumentOptionMarketWatch/${market.code}`,
      proxyPath: `options/${market.code}`,
      signal: controller.signal,
    });
    const raw = payload.instrumentOptMarketWatch;
    if (!Array.isArray(raw))
      throw new Error(`${market.name}: ساختار داده نامعتبر است`);
    const quoteFetchedAt = new Date().toISOString();
    return raw
      .flatMap((row) => [
        makeOption(row, market, 'C'),
        makeOption(row, market, 'P'),
      ])
      .filter((option) => option.ticker)
      .map((option) => ({ ...option, quoteFetchedAt }));
  } finally {
    clearTimeout(timeout);
  }
}

async function loadSnapshot() {
  const results = await Promise.allSettled(MARKETS.map(fetchMarket));
  const data: OptionSnapshot[] = [];
  const warnings: string[] = [];
  const sources: { label: string; fetchedAt: string; healthy: boolean; error?: string }[] = [];
  const now = Date.now();

  results.forEach((result, index) => {
    const market = MARKETS[index];
    if (result.status === 'fulfilled') {
      marketCache.set(market.code, { data: result.value, fetchedAt: now });
      data.push(...result.value);
      sources.push({ label: market.name, fetchedAt: oldestQuoteTimestamp(result.value), healthy: true });
      return;
    }

    const reason =
      result.reason instanceof Error
        ? result.reason.message
        : String(result.reason);
    const cached = marketCache.get(market.code);
    sources.push({ label: market.name, fetchedAt: cached ? oldestQuoteTimestamp(cached.data) : '', healthy: false, error: reason });
    if (cached && now - cached.fetchedAt <= STALE_MARKET_TTL_MS) {
      data.push(...cached.data);
      warnings.push(
        `${market.name}: پاسخ لحظه‌ای دریافت نشد؛ آخرین داده سالم حفظ شد. ${reason}`,
      );
      return;
    }
    warnings.push(`${market.name}: ${reason}`);
  });

  if (data.length === 0) {
    return Response.json(
      {
        error:
          'هیچ‌یک از منابع TSETMC پاسخ ندادند.',
        details: warnings,
      },
      { status: 502 },
    );
  }

  return Response.json(
    {
      data,
      meta: {
        fetchedAt: oldestQuoteTimestamp(data),
        warnings,
        sources,
      },
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}

const getSnapshot = createResponseCache(loadSnapshot);
export async function GET() {
  return getSnapshot();
}
