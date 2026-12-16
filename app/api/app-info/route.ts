import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import packageInfo from '../../../package.json';
import extensionInfo from '../../../chrome-extension/manifest.json';
import fees from '../../../backend/financial_service/fees.json';

export async function GET() {
  let build: { revision?: string; sourceHash?: string; channel?: string; builtAt?: string; dirty?: boolean } = {};
  try { build = JSON.parse(await readFile('build-info.json', 'utf8')); } catch { /* Source checkout. */ }
  let backend = false;
  try {
    const response = await fetch('http://127.0.0.1:8000/health', { signal: AbortSignal.timeout(2000), cache: 'no-store' });
    backend = response.ok && (await response.json() as { service?: string }).service === 'option-finder-financial';
  } catch { /* Report availability only, never raw internal errors. */ }
  return Response.json({ version: packageInfo.version, revision: build.revision ?? 'source-checkout', channel: build.channel ?? 'source',
    builtAt: build.builtAt ?? null, sourceHash: build.sourceHash ?? null, dirty: build.dirty ?? null, expectedExtension: extensionInfo.version,
    feeSchedule: createHash('sha256').update(JSON.stringify(fees)).digest('hex').slice(0, 12), backend,
    storage: 'browser-local-with-local-disk-backups' }, { headers: { 'Cache-Control': 'no-store' } });
}
