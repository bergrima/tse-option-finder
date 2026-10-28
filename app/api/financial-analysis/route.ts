const DEFAULT_FINANCIAL_API_URL = 'http://127.0.0.1:8000';

export async function POST(request: Request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const payload = await request.text();
    const baseUrl = process.env.FINANCIAL_API_URL ?? DEFAULT_FINANCIAL_API_URL;
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: payload,
      signal: controller.signal,
      cache: 'no-store',
    });
    const responseText = await response.text();
    const contentType = response.headers.get('Content-Type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return Response.json(
        {
          error: response.ok
            ? 'پاسخ سرویس محاسبات مالی نامعتبر بود.'
            : response.status >= 500
              ? 'سرویس محاسبات مالی هنگام محاسبه با خطا روبه‌رو شد.'
              : responseText || 'محاسبه مالی ناموفق بود.',
        },
        { status: response.ok ? 502 : response.status },
      );
    }
    return new Response(responseText, {
      status: response.status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (reason) {
    return Response.json(
      {
        error: reason instanceof Error
          ? reason.message
          : 'سرویس محاسبات مالی در دسترس نیست.',
      },
      { status: 502 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
