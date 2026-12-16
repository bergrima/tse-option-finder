const DEFAULT_FINANCIAL_API_URL = 'http://127.0.0.1:8000';

export async function POST(request: Request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      return Response.json({ error: 'قالب درخواست باید JSON باشد.' }, { status: 415 });
    }
    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: 'درخواست خالی است.' }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) { await reader.cancel(); return Response.json({ error: 'حجم درخواست بیش از حد مجاز است.' }, { status: 413 }); }
      chunks.push(value);
    }
    const body = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    const payload = new TextDecoder().decode(body);
    try { JSON.parse(payload); } catch { return Response.json({ error: 'درخواست JSON معتبر نیست.' }, { status: 400 }); }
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
              : 'محاسبه مالی ناموفق بود.',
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
        error: reason instanceof Error && reason.name === 'AbortError'
          ? 'محاسبه بیش از حد طول کشید؛ دوباره تلاش کن.'
          : 'سرویس محاسبات مالی در دسترس نیست.',
      },
      { status: 502 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
