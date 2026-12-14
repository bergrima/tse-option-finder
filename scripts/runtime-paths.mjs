import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { readFile, unlink } from 'node:fs/promises';

export function portablePaths(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'runtime-manifest.json'), 'utf8'));
  return Object.fromEntries(manifest.runtimes.map(runtime =>
    [runtime.key, join(root, '.runtime', runtime.directory, ...runtime.executable.split('/'))]));
}

export function configurePortableEnvironment(root) {
  if (!existsSync(join(root, 'runtime-manifest.json'))) return false;
  const paths = portablePaths(root);
  if (!Object.values(paths).every(path => existsSync(path))) return false;
  process.env.PATH = [dirname(paths.node), dirname(paths.git), dirname(paths.python), process.env.PATH ?? ''].join(delimiter);
  process.env.OPTION_FINDER_PYTHON = paths.python;
  process.env.OPTION_FINDER_PNPM_CLI = paths.pnpm;
  process.env.OPTION_FINDER_PORTABLE = '1';
  process.env.PYTHONNOUSERSITE = '1';
  process.env.PYTHONHOME = dirname(paths.python);
  process.env.PIP_CACHE_DIR = join(root, '.runtime', 'pip-cache');
  process.env.npm_config_node_linker = 'hoisted';
  process.env.npm_config_store_dir = join(root, '.runtime', 'store');
  delete process.env.PYTHONPATH;
  delete process.env.NODE_PATH;
  return true;
}

export function portablePnpmArguments(root, args) {
  const paths = portablePaths(root);
  return [paths.pnpm, '--config.node-linker=hoisted', `--config.store-dir=${join(root, '.runtime', 'store')}`, ...args];
}

export function pythonExecutable(root) {
  return process.env.OPTION_FINDER_PYTHON || join(root, 'backend', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
}

export async function repairPortableModuleMetadata(root) {
  const path = join(root, 'node_modules', '.modules.yaml');
  let metadata;
  try { metadata = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return false;
    // Older pnpm metadata is YAML. It is generated, not application data.
    await unlink(path); return true;
  }
  const normalized = value => String(value ?? '').replaceAll('\\', '/').toLowerCase();
  const store = normalized(join(root, '.runtime', 'store'));
  const actual = normalized(metadata.storeDir);
  if (metadata.nodeLinker !== 'hoisted' || actual !== store && !actual.startsWith(`${store}/`)) {
    await unlink(path); return true;
  }
  return false;
}
