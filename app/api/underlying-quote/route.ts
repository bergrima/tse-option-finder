import { fetchTsetmcJson } from '@/lib/tsetmc-api';

const ASSET_TYPE_TTL_MS = 24 * 60 * 60 * 1000;
const assetTypeCache = new Map<
  string,
  { isEtf: boolean; assetType: string; expiresAt: number }
>();

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function getAssetType(insCode: string, signal: AbortSignal) {
  const cached = assetTypeCache.get(insCode);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const payload = await fetchTsetmcJson<{
    instrumentInfo?: {
      cgrValCotTitle?: string;
      sector?: { lSecVal?: string };
      etfIssuedUnit?: number;
    };
  }>({
    directPath: `Instrument/GetInstrumentInfo/${insCode}`,
    proxyPath: `instrument-info/${insCode}`,
    signal,
  });
  const info = payload.instrumentInfo;
  const description = `${info?.cgrValCotTitle ?? ''} ${info?.sector?.lSecVal ?? ''}`;
  const isEtf =
    numeric(info?.etfIssuedUnit) > 0 || description.includes('صندوق');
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
    return Response.json(
      { error: 'شناسه دارایی پایه نامعتبر است.' },
      { status: 400 },
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const [limitsPayload, closingPayload, assetType] = await Promise.all([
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
      getAssetType(insCode, controller.signal).catch(() => ({
        isEtf: false,
        assetType: 'سهام',
        expiresAt: 0,
      })),
    ]);
    const first = limitsPayload.bestLimits?.find(
      (item) => numeric(item.number) === 1,
    );
    if (!first) throw new Error('سرخط سفارش دارایی پایه در دسترس نیست.');
    const closing = closingPayload.closingPriceInfo;
    if (!closing || numeric(closing.pDrCotVal) <= 0) {
      throw new Error('آخرین قیمت دارایی پایه در دسترس نیست.');
    }

    return Response.json(
      {
        ask: numeric(first.pMeOf),
        askVolume: numeric(first.qTitMeOf),
        last: numeric(closing.pDrCotVal),
        yesterday: numeric(closing.priceYesterday),
        marketTime: numeric(closing.hEven ?? closing.lastHEven),
        isEtf: assetType.isEtf,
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
