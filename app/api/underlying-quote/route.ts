const TSETMC = 'https://cdn.tsetmc.com/api';

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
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
    const [limitsResponse, closingResponse, instrumentResponse] = await Promise.all([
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
      fetch(`${TSETMC}/Instrument/GetInstrumentInfo/${insCode}`, {
        headers,
        signal: controller.signal,
        cache: 'no-store',
      }),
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

    let isEtf = false;
    let assetType = 'سهام';
    if (instrumentResponse.ok) {
      const instrumentPayload = (await instrumentResponse.json()) as {
        instrumentInfo?: {
          cgrValCotTitle?: string;
          sector?: { lSecVal?: string };
          etfIssuedUnit?: number;
        };
      };
      const info = instrumentPayload.instrumentInfo;
      const description = `${info?.cgrValCotTitle ?? ''} ${info?.sector?.lSecVal ?? ''}`;
      isEtf = numeric(info?.etfIssuedUnit) > 0 || description.includes('صندوق');
      assetType = isEtf ? 'صندوق قابل معامله' : 'سهام';
    }

    return Response.json({
      bid: numeric(first.pMeDem),
      bidVolume: numeric(first.qTitMeDem),
      ask: numeric(first.pMeOf),
      askVolume: numeric(first.qTitMeOf),
      last: numeric(closing.pDrCotVal),
      closing: numeric(closing.pClosing),
      yesterday: numeric(closing.priceYesterday),
      marketDate: numeric(closing.dEven),
      marketTime: numeric(closing.hEven ?? closing.lastHEven),
      isEtf,
      assetType,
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
