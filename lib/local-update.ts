export type UpdateState = {
  phase: 'idle' | 'checking' | 'available' | 'updating' | 'updated' | 'current' | 'error';
  busy: boolean;
  message: string;
  current: string;
  latest: string;
  description?: string;
  channel?: 'stable' | 'preview';
  release?: string;
  steps: string[];
  restartRequired: boolean;
};

const BASE = 'http://127.0.0.1:8765';

export function isLocalDashboard(hostname: string, port: string) {
  return ['localhost', '127.0.0.1'].includes(hostname) && port === '3000';
}

export async function connectLocalUpdater() {
  let response;
  try { response = await fetch(`${BASE}/session`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }); }
  catch { throw new Error('سرویس آپدیت محلی در دسترس نیست. یک بار برنامه را با فایل run-windows.cmd اجرا کن.'); }
  const session = await response.json() as { service: string; protocol: number; token: string; state: UpdateState; error?: string };
  if (!response.ok || session.service !== 'option-finder-local-updater' || session.protocol !== 1 || typeof session.token !== 'string') {
    throw new Error(session.error || 'سرویس آپدیت با این نسخهٔ داشبورد سازگار نیست.');
  }
  async function request(path: string, body?: object): Promise<UpdateState> {
    const result = await fetch(`${BASE}${path}`, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
      headers: { 'X-Option-Finder-Token': session.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    });
    const payload = await result.json() as UpdateState & { error?: string };
    if (!result.ok) throw new Error(payload.error || 'ارتباط با سرویس آپدیت ناموفق بود.');
    return payload;
  }
  return { initial: session.state, request };
}
