import { fstatSync, truncateSync, writeSync } from 'node:fs';
import { rename, stat, unlink } from 'node:fs/promises';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
export function writeLocalLog(fd, value, path) {
  const buffer = Buffer.from(value);
  const chunk = buffer.subarray(Math.max(0, buffer.length - 128 * 1024));
  if (fstatSync(fd).size + chunk.length > MAX_LOG_BYTES) {
    // Windows append-only handles cannot truncate; open a separate writable
    // handle for the fixed log path. Subsequent append writes use the new EOF.
    truncateSync(path, 0);
    writeSync(fd, 'Earlier local log output was discarded to bound disk usage.\n');
  }
  writeSync(fd, chunk);
}
export async function rotateLocalLog(path) {
  let size;
  try { size = (await stat(path)).size; } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (size < MAX_LOG_BYTES) return;
  await unlink(`${path}.3`).catch(error => { if (error.code !== 'ENOENT') throw error; });
  for (const [from, to] of [[`${path}.2`, `${path}.3`], [`${path}.1`, `${path}.2`], [path, `${path}.1`]]) {
    await rename(from, to).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}
