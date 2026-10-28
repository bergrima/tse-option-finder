import { fetchTsetmcJson } from '@/lib/tsetmc-api';
import { executableUnderlyingQuote } from '@/lib/underlying-execution';

const ASSET_TYPE_TTL_MS = 24 * 60 * 60 * 1000;
type AssetKind =
  | 'stock'
  | 'equity-etf'
  | 'mixed-etf'
  | 'fixed-income-etf'
  | 'commodity-etf';

const assetTypeCache = new Map<
  string,
  {
    isEtf: boolean;
    assetKind: AssetKind;
    assetType: string;
    expiresAt: number;
  }
>();

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeDescription(value: string): string {
  return value
    .replaceAll('ي', 'ی')
    .replaceAll('ك', 'ک')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyAsset(
  isEtf: boolean,
  description: string,
): { assetKind: AssetKind; assetType: string } {
  if (!isEtf) return { assetKind: 'stock', assetType: 'سهام' };

  if (description.includes('درآمد ثابت')) {
    return {
      assetKind: 'fixed-income-etf',
      assetType: 'صندوق ETF درآمد ثابت',
    };
  }
  if (description.includes('مختلط')) {
    return { assetKind: 'mixed-etf', assetType: 'صندوق ETF مختلط' };
  }
  if (
    ['کالایی', 'طلا', 'زعفران', 'سکه', 'شمش'].some((term) =>
      description.includes(term),
    )
  ) {
    return { assetKind: 'commodity-etf', assetType: 'صندوق ETF کالایی' };
  }
  if (
    ['سهام', 'اهرمی', 'بخشی', 'شاخصی'].some((term) =>
      description.includes(term),
    )
  ) {
    return { assetKind: 'equity-etf', assetType: 'صندوق ETF سهامی' };
  }

  throw new Error('نوع دقیق صندوق دارایی پایه قابل تشخیص نیست.');
}

async function getAssetType(insCode: string, signal: AbortSignal) {
  const cached = assetTypeCache.get(insCode);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const payload = await fetchTsetmcJson<{
    instrumentInfo?: {
      cgrValCotTitle?: string;
      sector?: { lSecVal?: string };
      etfIssuedUnit?: number;
      faraDesc?: string;
      lVal30?: string;
      lVal18AFC?: string;
    };
  }>({
    directPath: `Instrument/GetInstrumentInfo/${insCode}`,
    proxyPath: `instrument-info/${insCode}`,
    signal,
  });
  const info = payload.instrumentInfo;
  if (!info?.lVal30 || !info.sector?.lSecVal) {
    throw new Error('مشخصات معتبر نوع دارایی پایه در دسترس نیست.');
  }
  const description = normalizeDescription(
    `${info?.cgrValCotTitle ?? ''} ${info?.sector?.lSecVal ?? ''} ${info?.faraDesc ?? ''} ${info?.lVal30 ?? ''} ${info?.lVal18AFC ?? ''}`,
  );
  const isEtf =
    numeric(info.etfIssuedUnit) > 0 ||
    normalizeDescription(info.sector.lSecVal).includes('صندوق سرمایه گذاری قابل معامله') ||
    normalizeDescription(info.lVal30).startsWith('صندوق ') ||
    normalizeDescription(info.lVal30).startsWith('ص.س.');
  const classification = classifyAsset(isEtf, description);
  const result = {
    isEtf,
    ...classification,
    expiresAt: Date.now() + ASSET_TYPE_TTL_MS,
  };
  assetTypeCache.set(insCode, result);
  return result;
}

export async function GET(request: Request) {
  const insCode = new URL(request.url).searchParams.get('insCode') ?? '';
  if (!/^\d{10,20}$/.test(insCode)) {
    return Response.json(
      { error: 'شناسه دارایی پایه نامعتبر است.' },
      { status: 400 },
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const [limitsPayload, closingPayload, assetType, infoPayload] = await Promise.all([
      fetchTsetmcJson<{ bestLimits?: Array<Record<string, unknown>> }>({
        directPath: `BestLimits/${insCode}`,
        proxyPath: `best-limits/${insCode}`,
        signal: controller.signal,
      }),
      fetchTsetmcJson<{ closingPriceInfo?: Record<string, unknown> }>({
        directPath: `ClosingPrice/GetClosingPriceInfo/${insCode}`,
        proxyPath: `closing-price/${insCode}`,
        signal: controller.signal,
      }),
      getAssetType(insCode, controller.signal),
      fetchTsetmcJson<{ instrumentInfo?: { staticThreshold?: { psGelStaMin?: number; psGelStaMax?: number } } }>({
        directPath: `Instrument/GetInstrumentInfo/${insCode}`,
        proxyPath: `instrument-info/${insCode}`,
        signal: controller.signal,
      }),
    ]);
    const closing = closingPayload.closingPriceInfo;
    if (!closing || numeric(closing.pDrCotVal) <= 0) {
      throw new Error('آخرین قیمت دارایی پایه در دسترس نیست.');
    }
    const state = closing.instrumentState as { cEtaval?: string } | undefined;
    const execution = executableUnderlyingQuote(
      limitsPayload.bestLimits ?? [],
      numeric(infoPayload.instrumentInfo?.staticThreshold?.psGelStaMin),
      numeric(infoPayload.instrumentInfo?.staticThreshold?.psGelStaMax),
      state?.cEtaval ?? '',
    );

    return Response.json(
      {
        ...execution,
        last: numeric(closing.pDrCotVal),
        yesterday: numeric(closing.priceYesterday),
        marketTime: numeric(closing.hEven ?? closing.lastHEven),
        isEtf: assetType.isEtf,
        assetKind: assetType.assetKind,
        assetType: assetType.assetType,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch (reason) {
    return Response.json(
      {
        error:
          reason instanceof Error
            ? reason.message
            : 'دریافت سرخط دارایی پایه ناموفق بود.',
      },
      { status: 502 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
