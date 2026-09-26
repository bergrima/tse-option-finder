type Market = { code: 1 | 2; name: 'بورس' | 'فرابورس' };
type RawOption = Record<string, unknown>;

const MARKETS: Market[] = [{ code: 1, name: 'بورس' }, { code: 2, name: 'فرابورس' }];
const TSETMC_URL = 'https://cdn.tsetmc.com/api/Instrument/GetInstrumentOptionMarketWatch';

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function date(value: unknown): string {
  const compact = text(value).replaceAll('-', '');
  if (compact.length !== 8) return text(value);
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
  return match?.[1]?.trim() ?? description.split('-')[0].replace('اختيارخ', '').trim();
}

function makeOption(row: RawOption, market: Market, kind: 'C' | 'P') {
  const type = kind === 'C' ? 'call' : 'put';
  const ticker = text(row[`lVal18AFC_${kind}`] ?? row[`symbol_${kind}`]);
  const description = text(row[`lVal30_${kind}`] ?? row[`description_${kind}`]);
  const lastPrice = numeric(row[`pDrCotVal_${kind}`] ?? row[`last_${kind}`]);
  const yesterday = numeric(row[`priceYesterday_${kind}`] ?? row[`yesterday_${kind}`]);
  return {
    id: `${market.code}-${kind}-${ticker}`,
    ticker,
    type,
    underlying: underlyingFrom(row),
    underlyingInsCode: text(row.uaInsCode),
    market: market.name,
    lastPrice,
    finalPrice: numeric(row[`pClosing_${kind}`] ?? row[`final_${kind}`]),
    yesterday,
    changePercent: yesterday > 0 ? ((lastPrice - yesterday) / yesterday) * 100 : null,
    bid: numeric(row[`pMeDem_${kind}`] ?? row[`bidP_${kind}`]),
    bidVolume: numeric(row[`qTitMeDem_${kind}`] ?? row[`bidV_${kind}`]),
    ask: numeric(row[`pMeOf_${kind}`] ?? row[`askP_${kind}`]),
    askVolume: numeric(row[`qTitMeOf_${kind}`] ?? row[`askV_${kind}`]),
    strikePrice: numeric(row.strikePrice),
    daysToMaturity: numeric(row.remainedDay),
    maturity: date(row.endDate),
    maturityJalali: jalaliMaturity(description),
    contractSize: numeric(row.contractSize),
    openInterest: numeric(row[`oP_${kind}`] ?? row[`oi_${kind}`]),
    volume: numeric(row[`qTotTran5J_${kind}`] ?? row[`volume_${kind}`]),
    value: numeric(row[`qTotCap_${kind}`] ?? row[`value_${kind}`]),
    trades: numeric(row[`zTotTran_${kind}`] ?? row[`numTrans_${kind}`]),
    underlyingLast: numeric(row.pDrCotVal_UA ?? row.pClosing_UA ?? row.close_UA),
    underlyingFinal: numeric(row.pClosing_UA ?? row.close_UA),
    underlyingYesterday: numeric(row.priceYesterday_UA ?? row.yesterday_UA),
    description,
  };
}

async function fetchMarket(market: Market) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${TSETMC_URL}/${market.code}`, {
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': 'Mozilla/5.0 OptionFinder/1.0',
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`${market.name}: پاسخ ${response.status}`);
    const payload = (await response.json()) as { instrumentOptMarketWatch?: RawOption[] };
    const raw = payload.instrumentOptMarketWatch;
    if (!Array.isArray(raw)) throw new Error(`${market.name}: ساختار داده نامعتبر است`);
    return raw.flatMap((row) => [makeOption(row, market, 'C'), makeOption(row, market, 'P')])
      .filter((option) => option.ticker);
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET() {
  const results = await Promise.allSettled(MARKETS.map(fetchMarket));
  const data = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
  const warnings = results.flatMap((result) => result.status === 'rejected'
    ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : []);

  if (data.length === 0) {
    return Response.json({
      error: 'هیچ‌یک از منابع TSETMC پاسخ ندادند. اتصال اینترنت یا دسترسی به cdn.tsetmc.com را بررسی کنید.',
      details: warnings,
    }, { status: 502 });
  }

  return Response.json({
    data,
    meta: {
      fetchedAt: new Date().toISOString(),
      count: data.length,
      sources: MARKETS.filter((_, index) => results[index].status === 'fulfilled').map((item) => item.name),
      warnings,
    },
  }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
}
