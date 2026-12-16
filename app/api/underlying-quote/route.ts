import { fetchTsetmcJson } from '@/lib/tsetmc-api';
import { executableUnderlyingQuote } from '@/lib/underlying-execution';
import { normalizePersian } from '@/lib/format';
import type { UnderlyingOrderBook } from '@/domain/market';
import { createKeyedResponseCache } from '@/lib/response-cache';

const ASSET_TYPE_TTL_MS = 24 * 60 * 60 * 1000;
const fundCodeCache = new Map<string, { insCode: string; expiresAt: number }>();
type AssetKind = UnderlyingOrderBook['assetKind'];
type InstrumentInfo = {
  cgrValCotTitle?: string;
  sector?: { lSecVal?: string };
  etfIssuedUnit?: number;
  faraDesc?: string;
  lVal30?: string;
  lVal18AFC?: string;
  staticThreshold?: { dEven?: number | string; psGelStaMin?: number; psGelStaMax?: number };
};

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
  return normalizePersian(value)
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

function getAssetType(insCode: string, info: InstrumentInfo | undefined) {
  const cached = assetTypeCache.get(insCode);
  if (cached && cached.expiresAt > Date.now()) return cached;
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

async function findFundCode(fundSymbol: string, signal: AbortSignal) {
  const key = normalizeDescription(fundSymbol).replace(/[\s\u200c]/g, '');
  const cached = fundCodeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.insCode;

  const query = encodeURIComponent(key);
  const { instrumentSearch } = await fetchTsetmcJson<{
    instrumentSearch?: { lVal18AFC?: string; insCode?: string }[];
  }>({
    directPath: `Instrument/GetInstrumentSearch/${query}`,
    proxyPath: `instrument-search/${query}`,
    signal,
  });
  const codes = new Set((instrumentSearch ?? []).flatMap(({ lVal18AFC, insCode }) =>
    lVal18AFC && normalizeDescription(lVal18AFC).replace(/[\s\u200c]/g, '') === key &&
    typeof insCode === 'string' && /^\d{10,20}$/.test(insCode) ? [insCode] : [],
  ));
  if (codes.size !== 1) return null;
  const [insCode] = codes;
  fundCodeCache.set(key, { insCode, expiresAt: Date.now() + ASSET_TYPE_TTL_MS });
  return insCode;
}

async function loadUnderlyingQuote(params: URLSearchParams) {
  const requestedCode = params.get('insCode') ?? '';
  const fundSymbol = params.get('fundSymbol')?.trim();
  if (fundSymbol ? !/^[\p{L}\p{N}\s\u200c]{1,40}$/u.test(fundSymbol) : !/^\d{10,20}$/.test(requestedCode)) {
    return Response.json(
      { error: 'شناسه دارایی پایه نامعتبر است.' },
      { status: 400 },
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const insCode = fundSymbol ? await findFundCode(fundSymbol, controller.signal) : requestedCode;
    if (!insCode) return Response.json({ error: 'نماد دقیق صندوق در بازار پیدا نشد.' }, { status: 404 });

    const [limitsPayload, closingPayload, infoPayload] = await Promise.all([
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
      fetchTsetmcJson<{ instrumentInfo?: InstrumentInfo }>({
        directPath: `Instrument/GetInstrumentInfo/${insCode}`,
        proxyPath: `instrument-info/${insCode}`,
        signal: controller.signal,
      }),
    ]);
    const assetType = getAssetType(insCode, infoPayload.instrumentInfo);
    if (fundSymbol && assetType.assetKind !== 'fixed-income-etf') {
      return Response.json({ error: 'این نماد به صندوق درآمد ثابت قابل معامله تعلق ندارد.' }, { status: 422 });
    }
    const closing = closingPayload.closingPriceInfo;
    if (!closing || numeric(closing.pDrCotVal) <= 0) {
      throw new Error('آخرین قیمت دارایی پایه در دسترس نیست.');
    }
    const state = closing.instrumentState as { cEtaval?: string } | undefined;
    const marketDate = closing.dEven;
    const execution = executableUnderlyingQuote(
      limitsPayload.bestLimits ?? [],
      numeric(infoPayload.instrumentInfo?.staticThreshold?.psGelStaMin),
      numeric(infoPayload.instrumentInfo?.staticThreshold?.psGelStaMax),
      state?.cEtaval ?? '',
    );

    return Response.json(
      {
        ...execution,
        insCode,
        ...(fundSymbol ? { fundSymbol } : {}),
        marketDate: typeof marketDate === 'number' || typeof marketDate === 'string'
          ? String(marketDate)
          : '',
        thresholdDate: String(infoPayload.instrumentInfo?.staticThreshold?.dEven ?? ''),
        closingPrice: numeric(closing.pClosing),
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

const cachedQuote = createKeyedResponseCache(key => loadUnderlyingQuote(new URLSearchParams(key)));

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const key = new URLSearchParams({ insCode: params.get('insCode') ?? '', fundSymbol: params.get('fundSymbol')?.trim() ?? '' });
  return cachedQuote(key.toString());
}
