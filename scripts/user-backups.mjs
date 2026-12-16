import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const BACKUP_LIMIT = 10 * 1024 * 1024;
const filename = /^positions-\d{13}-[a-f0-9]{12}\.json$/;
export const defaultBackupDirectory = () => join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'OptionFinder', 'Backups');

// All paths come from this fixed directory, never from browser-supplied paths.
export function createUserBackups(directory = defaultBackupDirectory()) {
  let queue = Promise.resolve();
  async function list() {
    await mkdir(directory, { recursive: true });
    const files = (await readdir(directory)).filter(name => filename.test(name)).sort().reverse();
    return Promise.all(files.map(async name => {
      return { name, createdAt: new Date(Number(name.split('-')[1])).toISOString(), bytes: (await stat(join(directory, name))).size };
    }));
  }
  async function saveNow(raw) {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > BACKUP_LIMIT) throw new Error('حجم پشتیبان معتبر نیست.');
    const ledger = JSON.parse(raw);
    if (![1, 2, 3].includes(ledger?.version) || !Array.isArray(ledger.positions) ||
        (ledger.version === 3 && !Array.isArray(ledger.history))) throw new Error('ساختار پشتیبان معتبر نیست.');
    await mkdir(directory, { recursive: true });
    const hash = createHash('sha256').update(raw).digest('hex').slice(0, 12);
    const files = await list();
    const duplicate = files.find(file => file.name.endsWith(`-${hash}.json`));
    if (duplicate) return duplicate;
    const timestamp = Math.max(Date.now(), Number(files[0]?.name.split('-')[1] ?? 0) + 1);
    const name = `positions-${timestamp}-${hash}.json`;
    const pending = join(directory, `.pending-${randomUUID()}`);
    await writeFile(pending, raw, { flag: 'wx', mode: 0o600 });
    await rename(pending, join(directory, name));
    const retained = await list();
    for (const old of retained.slice(20)) await unlink(join(directory, old.name));
    return retained.find(item => item.name === name);
  }
  return {
    list,
    save(raw) {
      const result = queue.then(() => saveNow(raw));
      queue = result.catch(() => {});
      return result;
    },
    async read(name) {
      if (!filename.test(name)) throw new Error('نام پشتیبان معتبر نیست.');
      return readFile(join(directory, name), 'utf8');
    },
  };
}
