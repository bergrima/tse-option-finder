const TSETMC = 'https://cdn.tsetmc.com/api';
const ASSET_TYPE_TTL_MS = 24 * 60 * 60 * 1000;
const assetTypeCache = new Map<string, { isEtf: boolean; assetType: string; expiresAt: number }>();

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function getAssetType(insCode: string, headers: Record<string, string>, signal: AbortSignal) {
  const cached = assetTypeCache.get(insCode);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const response = await fetch(`${TSETMC}/Instrument/GetInstrumentInfo/${insCode}`, {
    headers,
    signal,
    cache: 'no-store',
  });
  if (!response.ok) return { isEtf: false, assetType: 'سهام', expiresAt: 0 };

  const payload = (await response.json()) as {
    instrumentInfo?: {
      cgrValCotTitle?: string;
      sector?: { lSecVal?: string };
      etfIssuedUnit?: number;
    };
  };
  const info = payload.instrumentInfo;
  const description = `${info?.cgrValCotTitle ?? ''} ${info?.sector?.lSecVal ?? ''}`;
  const isEtf = numeric(info?.etfIssuedUnit) > 0 || description.includes('صندوق');
  const result = {
    isEtf,
    assetType: isEtf ? 'صندوق قابل معامله' : 'سهام',
    expiresAt: Date.now() + ASSET_TYPE_TTL_MS,
  };
  assetTypeCache.set(insCode, result);
  return result;
}

export async function GET(request: Request) {
  const insCode = new URL(request.url).searchParams.get('insCode') ?? '';
  if (!/^\d{10,20}$/.test(insCode)) {
    return Response.json({ error: 'شناسه دارایی پایه نامعتبر است.' }, { status: 400 });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const headers = {
    Accept: 'application/json',
    'Cache-Control': 'no-cache',
    'User-Agent': 'Mozilla/5.0 OptionFinder/1.0',
  };
  try {
    const [limitsResponse, closingResponse, assetType] = await Promise.all([
      fetch(`${TSETMC}/BestLimits/${insCode}`, {
        headers,
        signal: controller.signal,
        cache: 'no-store',
      }),
      fetch(`${TSETMC}/ClosingPrice/GetClosingPriceInfo/${insCode}`, {
        headers,
        signal: controller.signal,
        cache: 'no-store',
      }),
      getAssetType(insCode, headers, controller.signal),
    ]);
    if (!limitsResponse.ok) throw new Error(`دفتر سفارش: ${limitsResponse.status}`);
    if (!closingResponse.ok) throw new Error(`قیمت پایانی: ${closingResponse.status}`);
    const limitsPayload = (await limitsResponse.json()) as {
      bestLimits?: Array<Record<string, unknown>>;
    };
    const closingPayload = (await closingResponse.json()) as {
      closingPriceInfo?: Record<string, unknown>;
    };
    const first = limitsPayload.bestLimits?.find((item) => numeric(item.number) === 1);
    if (!first) throw new Error('سرخط سفارش دارایی پایه در دسترس نیست.');
    const closing = closingPayload.closingPriceInfo;
    if (!closing || numeric(closing.pDrCotVal) <= 0) {
      throw new Error('آخرین قیمت دارایی پایه در دسترس نیست.');
    }

    return Response.json({
      ask: numeric(first.pMeOf),
      askVolume: numeric(first.qTitMeOf),
      last: numeric(closing.pDrCotVal),
      yesterday: numeric(closing.priceYesterday),
      marketTime: numeric(closing.hEven ?? closing.lastHEven),
      isEtf: assetType.isEtf,
      assetType: assetType.assetType,
      fetchedAt: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (reason) {
    return Response.json({
      error: reason instanceof Error ? reason.message : 'دریافت سرخط دارایی پایه ناموفق بود.',
    }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
