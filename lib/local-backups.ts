export type LocalBackupFile = { name: string; createdAt: string; bytes: number };

export async function localBackupRequest(path: string, raw?: string) {
  if (!['http://localhost:3000', 'http://127.0.0.1:3000'].includes(window.location.origin)) {
    throw new Error('پشتیبان دیسک فقط در اجرای محلی برنامه فعال است.');
  }
  const base = 'http://127.0.0.1:8765';
  const sessionResponse = await fetch(`${base}/session`, { signal: AbortSignal.timeout(5000) });
  if (!sessionResponse.ok) throw new Error('سرویس محلی پشتیبان در دسترس نیست. برنامه را با Start.cmd اجرا کن.');
  const session = await sessionResponse.json() as { service: string; token: string };
  if (session.service !== 'option-finder-local-updater' || !session.token) throw new Error('سرویس پشتیبان معتبر نیست.');
  const response = await fetch(`${base}${path}`, {
    method: raw === undefined ? 'GET' : 'POST',
    headers: { 'X-Option-Finder-Token': session.token, ...(raw === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: raw, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('دسترسی به پشتیبان دیسک ممکن نشد؛ برنامه و فضای دیسک را بررسی کن.');
  return response;
}
