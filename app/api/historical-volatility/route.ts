const HISTORY_URL = 'https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList';
const TRADING_DAYS_PER_YEAR = 252;
const DEFAULT_OBSERVATIONS = 60;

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
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${HISTORY_URL}/${insCode}/0`, {
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': 'Mozilla/5.0 OptionFinder/1.0',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`تاریخچه قیمت: پاسخ ${response.status}`);
    const payload = (await response.json()) as {
      closingPriceDaily?: Array<Record<string, unknown>>;
    };
    const history = payload.closingPriceDaily;
    if (!Array.isArray(history)) throw new Error('ساختار تاریخچه قیمت نامعتبر است.');

    const observations = history
      .map((row) => ({
        date: numeric(row.dEven),
        closing: numeric(row.pClosing),
        previous: numeric(row.priceYesterday),
      }))
      .filter((row) => row.date > 0 && row.closing > 0 && row.previous > 0)
      .sort((a, b) => b.date - a.date)
      .slice(0, DEFAULT_OBSERVATIONS)
      .map((row) => ({ ...row, logReturn: Math.log(row.closing / row.previous) }));

    if (observations.length < 20) {
      throw new Error('تعداد روزهای معتبر برای محاسبه نوسان کافی نیست.');
    }

    const mean = observations.reduce((sum, row) => sum + row.logReturn, 0) / observations.length;
    const variance = observations.reduce((sum, row) =>
      sum + Math.pow(row.logReturn - mean, 2), 0) / (observations.length - 1);
    const volatilityPercent = Math.sqrt(variance) * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100;

    return Response.json({
      volatilityPercent,
      observations: observations.length,
      tradingDaysPerYear: TRADING_DAYS_PER_YEAR,
      newestDate: observations[0]?.date ?? 0,
      oldestDate: observations.at(-1)?.date ?? 0,
      method: 'انحراف معیار بازده لگاریتمی قیمت پایانی، سالانه‌شده با ۲۵۲ روز معاملاتی',
      fetchedAt: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (reason) {
    return Response.json({
      error: reason instanceof Error ? reason.message : 'محاسبه نوسان تاریخی ناموفق بود.',
    }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
