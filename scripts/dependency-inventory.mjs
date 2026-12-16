import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function dependencyInventory(directory) {
  const found = new Map();
  async function modules(path) {
    let entries;
    try { entries = await readdir(path, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const location = join(path, entry.name);
      if (entry.name.startsWith('@')) { await modules(location); continue; }
      try {
        const info = JSON.parse(await readFile(join(location, 'package.json'), 'utf8'));
        found.set(`${info.name}@${info.version}`, { name: info.name, version: info.version, license: info.license ?? 'UNKNOWN' });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await modules(join(location, 'node_modules'));
    }
  }
  await modules(directory);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await dependencyInventory(join(process.cwd(), 'node_modules')), null, 2));
