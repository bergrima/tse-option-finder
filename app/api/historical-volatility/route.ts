import { fetchTsetmcJson } from '@/lib/tsetmc-api';

const DEFAULT_OBSERVATIONS = 60;
const DEFAULT_FINANCIAL_API_URL = 'http://127.0.0.1:8000';

function numeric(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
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
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const payload = await fetchTsetmcJson<{
      closingPriceDaily?: Array<Record<string, unknown>>;
    }>({
      directPath: `ClosingPrice/GetClosingPriceDailyList/${insCode}/0`,
      proxyPath: `history/${insCode}`,
      signal: controller.signal,
    });
    const history = payload.closingPriceDaily;
    if (!Array.isArray(history))
      throw new Error('ساختار تاریخچه قیمت نامعتبر است.');

    const observations = history
      .map((row) => ({
        date: numeric(row.dEven),
        closing: numeric(row.pClosing),
        previous: numeric(row.priceYesterday),
      }))
      .filter((row) => row.date > 0 && row.closing > 0 && row.previous > 0)
      .sort((a, b) => b.date - a.date)
      .slice(0, DEFAULT_OBSERVATIONS);

    const baseUrl = process.env.FINANCIAL_API_URL ?? DEFAULT_FINANCIAL_API_URL;
    const calculationResponse = await fetch(
      `${baseUrl.replace(/\/$/, '')}/historical-volatility`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ observations, tradingDaysPerYear: 252 }),
        cache: 'no-store',
        signal: controller.signal,
      },
    );
    const calculation = (await calculationResponse.json()) as {
      volatilityPercent?: number;
      observations?: number;
      detail?: string;
    };
    if (
      !calculationResponse.ok ||
      !Number.isFinite(calculation.volatilityPercent)
    ) {
      throw new Error(calculation.detail || 'محاسبه نوسان تاریخی ناموفق بود.');
    }

    return Response.json(calculation, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (reason) {
    return Response.json(
      {
        error:
          reason instanceof Error
            ? reason.message
            : 'محاسبه نوسان تاریخی ناموفق بود.',
      },
      { status: 502 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
