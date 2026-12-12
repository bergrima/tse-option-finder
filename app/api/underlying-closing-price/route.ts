import { positionDate, tehranToday } from '@/lib/positions';
import { tehranMarketClock } from '@/lib/strike-reach';
import { fetchTsetmcJson } from '@/lib/tsetmc-api';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const insCode = params.get('insCode') ?? '';
  const date = positionDate(params.get('date') ?? '');
  const now = Date.now();
  const today = tehranToday(now);
  if (!/^\d{10,20}$/.test(insCode) || !date || date > today) {
    return Response.json({ error: 'شناسهٔ دارایی یا تاریخ اعمال معتبر نیست.' }, { status: 400 });
  }
  if (date === today && tehranMarketClock(now).minutes < 12 * 60 + 30) {
    return Response.json({ error: 'برای دریافت قیمت پایانی امروز تا پایان جلسهٔ معاملات صبر کن.' }, { status: 409 });
  }

  const day = date.replaceAll('-', '');
  try {
    const { closingPriceDaily } = await fetchTsetmcJson<{
      closingPriceDaily?: { dEven?: number | string; pClosing?: number | string };
    }>({
      directPath: `ClosingPrice/GetClosingPriceDaily/${insCode}/${day}`,
      proxyPath: `closing-price/${insCode}/${day}`,
      signal: AbortSignal.timeout(10_000),
    });
    const price = Number(closingPriceDaily?.pClosing);
    if (String(closingPriceDaily?.dEven) !== day || !Number.isFinite(price) || price <= 0) {
      return Response.json({ error: 'قیمت پایانی برای همین تاریخ پیدا نشد.' }, { status: 404 });
    }
    return Response.json({ date, price }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'دریافت قیمت پایانی از بازار ممکن نشد.' }, { status: 502 });
  }
}
