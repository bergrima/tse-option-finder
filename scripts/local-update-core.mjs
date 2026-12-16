import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, unlink, access } from 'node:fs/promises';
import { constants, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pythonExecutable, repairPortableModuleMetadata, portablePnpmArguments } from './runtime-paths.mjs';
import { latestStableRelease, stableTag } from './release-policy.mjs';

export const UPDATE_REPOSITORY = 'https://github.com/bergrima/tse-option-finder.git';
export const UPDATE_BRANCH = 'main';
export const UPDATE_DIRECTORY = '.option-finder-updater';
export const UPDATE_PORT = 8765;

export async function stopOwnedChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  let timer;
  const stopped = new Promise((resolveStopped, reject) => {
    child.once('close', resolveStopped);
    timer = setTimeout(() => reject(new Error('توقف سرویس برنامه کامل نشد.')), 15000);
  });
  try {
    if (process.platform === 'win32') {
      await new Promise(resolveKill => {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => { child.kill(); resolveKill(); });
        killer.once('close', resolveKill);
      });
    } else child.kill('SIGTERM');
    await stopped;
  } finally { clearTimeout(timer); }
}

export function runCommand(command, args, { cwd, timeout = 120000, env = {} } = {}) {
  return new Promise((resolveResult, reject) => {
    let executable = command;
    let parameters = args;
    const options = { cwd, windowsHide: true, shell: false,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', ...env } };
    // Windows cannot spawn .cmd shims directly. Every argument is fixed by
    // this service, and shell metacharacters are rejected before this wrapper.
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
      const values = [command, ...args];
      if (values.some(value => /["%!\r\n&|<>^]/.test(value))) return reject(new Error('مسیر ابزار نصب قابل اجرا نیست.'));
      executable = process.env.ComSpec || 'cmd.exe';
      parameters = ['/d', '/s', '/c', `"${values.map(value => `"${value}"`).join(' ')}"`];
      options.windowsVerbatimArguments = true;
    }
    const child = spawn(executable, parameters, options);
    let stdout = '';
    let stderr = '';
    let expired = false;
    let completed = false;
    let drainTimer;
    const finish = code => {
      if (completed) return;
      completed = true;
      clearTimeout(timer); clearTimeout(drainTimer);
      child.stdout.destroy(); child.stderr.destroy();
      resolveResult({ code: expired ? -1 : code, stdout: stdout.trim(), stderr: stderr.trim() });
    };
    child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-200000); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-200000); });
    const timer = setTimeout(() => { expired = true; void stopOwnedChild(child).catch(() => child.kill()); }, timeout);
    child.once('error', error => { completed = true; clearTimeout(timer); clearTimeout(drainTimer); reject(error); });
    // On Windows a detached descendant can keep inherited pipes open after
    // its launcher exits. Drain pending output, then finish without waiting
    // for the descendant or terminating it.
    child.once('exit', code => { clearTimeout(timer); drainTimer = setTimeout(() => finish(code), 750); });
    child.once('close', finish);
  });
}

export function createUpdater({ root, repository = UPDATE_REPOSITORY, run = runCommand,
  lifecycle = { pause: async () => ({}), resume: async () => ({ restartRequired: true }) },
  installDependencies, validate, channel = 'stable', getRelease = latestStableRelease } = {}) {
  if (!['stable', 'preview'].includes(channel)) throw new Error('Unknown update channel.');
  root = resolve(root);
  const stateDir = join(root, UPDATE_DIRECTORY);
  const journalPath = join(stateDir, 'pending.json');
  const hooksDir = join(stateDir, 'disabled-hooks');
  let busy = false;
  let checked = null;
  let state = { phase: 'idle', message: 'آمادهٔ بررسی نسخهٔ برنامه', current: '', latest: '',
    steps: [], channel, restartRequired: false, updatedAt: new Date().toISOString() };
  const getState = () => structuredClone(state);
  const publish = patch => { state = { ...state, ...patch, updatedAt: new Date().toISOString() }; };
  const step = message => publish({ message, steps: [...state.steps, message].slice(-30) });
  async function git(args, accepted = [0]) {
    let result;
    try { result = await run('git', ['-c', `core.hooksPath=${hooksDir}`, '-c', 'maintenance.auto=false', ...args], { cwd: root }); }
    catch (error) { if (error.code === 'ENOENT') throw new Error('Git روی دستگاه پیدا نشد؛ برای بررسی نسخه، Git باید نصب باشد.'); throw error; }
    if (!accepted.includes(result.code)) throw new Error(result.stderr || result.stdout || 'اجرای Git ناموفق بود.');
    return result;
  }
  const sha = async value => (await git(['rev-parse', '--verify', `${value}^{commit}`])).stdout;
  async function readJournal() {
    try { return JSON.parse(await readFile(journalPath, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function ensureRepository() {
    let actualRoot;
    try { actualRoot = (await git(['rev-parse', '--show-toplevel'])).stdout; }
    catch { throw new Error('نسخهٔ محلی باید یک مخزن Git معتبر باشد؛ نصب Git و پوشهٔ اجرای پروژه را بررسی کن.'); }
    // Git expands Windows 8.3 paths (e.g. RUNNER~1) to long names. Compare
    // physical paths so valid installs are not mistaken for another repo.
    const normalize = value => {
      const actual = realpathSync.native(resolve(value));
      return process.platform === 'win32' ? actual.toLowerCase() : actual;
    };
    if (normalize(actualRoot) !== normalize(root)) throw new Error('پوشهٔ اجرا، ریشهٔ مخزن پروژه نیست.');
    const remote = (await git(['remote', 'get-url', 'origin'])).stdout;
    const allowed = repository === UPDATE_REPOSITORY
      ? [UPDATE_REPOSITORY, UPDATE_REPOSITORY.replace(/\.git$/, ''), 'git@github.com:bergrima/tse-option-finder.git'] : [repository];
    if (!allowed.includes(remote)) throw new Error('آدرس origin با مخزن اصلی پروژه همخوانی ندارد؛ آپدیت انجام نشد.');
    const branch = (await git(['branch', '--show-current'])).stdout;
    if (branch !== UPDATE_BRANCH) throw new Error('برای آپدیت خودکار، پروژه باید روی شاخهٔ main باشد.');
    if ((await git(['status', '--porcelain', '--untracked-files=normal'])).stdout) {
      throw new Error('پروژه تغییرات کامیت‌نشده دارد؛ برای حفظ تغییراتت آپدیت خودکار متوقف شد.');
    }
  }
  async function packageManager() {
    const configured = process.env.PNPM_COMMAND;
    if (configured && isAbsolute(configured)) { await access(configured, constants.F_OK); return configured; }
    if (process.platform !== 'win32') return 'pnpm';
    const found = await run('where.exe', ['pnpm'], { cwd: root });
    const path = found.stdout.split(/\r?\n/).find(value => /\.(cmd|exe)$/i.test(value));
    if (found.code !== 0 || !path) throw new Error('ابزار pnpm پیدا نشد؛ برنامه را با run-windows.cmd اجرا کن.');
    return path;
  }
  async function execute(command, args, timeout = 600000) {
    const result = await run(command, args, { cwd: root, timeout, env: { CI: 'true' } });
    if (result.code !== 0) throw new Error(result.stderr || result.stdout || 'نصب یا بررسی نسخه ناموفق بود.');
  }
  async function pnpm(args) {
    if (process.env.OPTION_FINDER_PNPM_CLI) {
      const repaired = await repairPortableModuleMetadata(root);
      if (repaired && args[0] !== 'install') {
        await execute(process.execPath, portablePnpmArguments(root, ['install', '--frozen-lockfile']));
      }
      return execute(process.execPath, portablePnpmArguments(root, args));
    }
    return execute(await packageManager(), args);
  }
  async function dependencies(changes, force = false) {
    if (installDependencies) return installDependencies(changes, force);
    if (force || changes.some(path => ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'].includes(path))) {
      step('نصب وابستگی‌های رابط برنامه…');
      await pnpm(['install', '--frozen-lockfile', ...(process.env.OPTION_FINDER_PORTABLE === '1' ? ['--config.node-linker=hoisted', '--store-dir', join(root, '.runtime', 'store')] : [])]);
    }
    if (force || changes.some(path => ['backend/requirements.txt', 'backend/constraints.txt'].includes(path))) {
      step('نصب وابستگی‌های سرویس مالی…');
      const python = pythonExecutable(root);
      await access(python, constants.F_OK);
      await execute(python, ['-m', 'pip', 'install', '-r', 'backend/requirements.txt']);
    }
  }
  async function validateVersion() {
    if (validate) return validate();
    step('بررسی کد نسخهٔ دانلودشده…');
    await pnpm(['typecheck']);
    await pnpm(['test:frontend']);
    const python = pythonExecutable(root);
    await execute(python, ['-m', 'unittest', 'discover', '-s', 'backend/tests', '-t', 'backend']);
    step('ساخت نسخهٔ جدید برنامه…');
    await pnpm(['build']);
  }
  function start(action) {
    if (busy) throw new Error('یک بررسی یا به‌روزرسانی در حال اجراست.');
    busy = true;
    const finished = Promise.resolve().then(action).catch(error => {
      publish({ phase: 'error', message: String(error.message || 'به‌روزرسانی انجام نشد.').slice(-6000) });
    }).finally(() => { busy = false; });
    return finished;
  }
  function check() {
    return start(async () => {
      checked = null;
      publish({ phase: 'checking', steps: [], restartRequired: false });
      step('بررسی نسخهٔ فعلی و اتصال به گیت‌هاب…');
      await mkdir(hooksDir, { recursive: true });
      await ensureRepository();
      const current = await sha('HEAD');
      publish({ current });
      const release = channel === 'stable' ? await getRelease() : null;
      if (release && (!stableTag(release.tag) || !/^[a-f0-9]{40}$/.test(release.revision))) throw new Error('نسخهٔ پایدار معتبر نیست.');
      // Stable installs fetch the exact published tag; preview is explicit.
      // Never pull arbitrary URLs or revisions supplied by a browser request.
      const shallow = (await git(['rev-parse', '--is-shallow-repository'])).stdout === 'true';
      try { await git(['fetch', ...(shallow ? ['--unshallow'] : []), '--no-tags', '--no-recurse-submodules', 'origin', release ? `refs/tags/${release.tag}` : UPDATE_BRANCH]); }
      catch { throw new Error('دریافت نسخه از گیت‌هاب ناموفق بود؛ اتصال اینترنت و دسترسی به گیت‌هاب را بررسی کن.'); }
      const latest = await sha('FETCH_HEAD');
      if (release && latest !== release.revision) throw new Error('شناسهٔ تگ با فایل انتشار مطابقت ندارد؛ آپدیت متوقف شد.');
      const description = (await git(['show', '-s', '--format=%s', latest])).stdout;
      publish({ latest, description, release: release?.tag ?? 'preview' });
      const pending = await readJournal();
      if (current === latest && !pending) {
        publish({ phase: 'current', message: 'آخرین نسخهٔ گیت‌هاب نصب است.' }); return;
      }
      if (current !== latest) {
        const ancestor = await git(['merge-base', '--is-ancestor', current, latest], [0, 1]);
        if (ancestor.code === 1) {
          const ahead = await git(['merge-base', '--is-ancestor', latest, current], [0, 1]);
          if (ahead.code === 0 && !pending) {
            publish({ phase: 'current', message: 'نسخهٔ محلی از نسخهٔ منتشرشده جلوتر است؛ نسخهٔ قدیمی نصب نشد.' }); return;
          }
          throw new Error('تاریخچهٔ محلی و گیت‌هاب متفاوت است؛ برای حفظ تغییرات، آپدیت خودکار انجام نشد.');
        }
      }
      checked = { current, latest, release };
      publish({ phase: 'available', message: pending ? 'نصب قبلی کامل نشده است؛ آمادهٔ تکمیل نصب.' : 'نسخهٔ جدید پیدا شد؛ آمادهٔ نصب.' });
    });
  }
  function install(expectedRevision, { resume = true } = {}) {
    if (!checked || expectedRevision !== checked.latest || state.phase !== 'available') {
      throw new Error('ابتدا نسخهٔ جدید را از گیت‌هاب بررسی کن.');
    }
    const selected = { ...checked };
    return start(async () => {
      publish({ phase: 'updating' });
      let merged = false;
      let paused = false;
      let previous = selected.current;
      let changes = [];
      try {
        await ensureRepository();
        if (selected.release) {
          const release = await getRelease();
          if (release.tag !== selected.release.tag || release.revision !== selected.latest) throw new Error('انتشار پایدار پس از بررسی تغییر کرده یا پس گرفته شده است؛ دوباره بررسی کن.');
        }
        if (await sha('HEAD') !== selected.current) throw new Error('نسخهٔ پروژه پس از بررسی تغییر کرده است؛ دوباره بررسی کن.');
        const pending = await readJournal();
        if (pending && /^[a-f0-9]{40,64}$/.test(pending.before)) previous = pending.before;
        changes = (await git(['diff', '--name-only', previous, selected.latest])).stdout.split(/\r?\n/).filter(Boolean);
        await writeFile(journalPath, JSON.stringify({ before: previous, target: selected.latest }), 'utf8');
        step('توقف موقت سرویس‌های برنامه برای نصب…');
        paused = true; await lifecycle.pause();
        // Check again after pausing: edits made while checking must survive.
        await ensureRepository();
        if (await sha('HEAD') !== selected.current) throw new Error('نسخهٔ پروژه هنگام آماده‌سازی تغییر کرد؛ دوباره بررسی کن.');
        step('نصب نسخهٔ دانلودشده…');
        await git(['merge', '--ff-only', selected.latest]); merged = true;
        await dependencies(changes, !!pending);
        await validateVersion();
        // Catch files changed concurrently by an editor or an install script.
        await ensureRepository();
        if (await sha('HEAD') !== selected.latest) throw new Error('نسخهٔ پروژه هنگام نصب تغییر کرد؛ تغییرات محلی حفظ شده‌اند.');
        step('راه‌اندازی برنامه با نسخهٔ جدید…');
        const resumed = resume ? await lifecycle.resume() : { restartRequired: true }; paused = false;
        await unlink(journalPath);
        checked = null;
        const helperChanged = changes.some(path => path.startsWith('scripts/local-update-') || ['scripts/local-app-services.mjs', 'scripts/local-build.mjs', 'scripts/runtime-paths.mjs', 'runtime-manifest.json'].includes(path));
        const restartRequired = !!resumed.restartRequired || helperChanged;
        publish({ phase: 'updated', current: selected.latest, restartRequired,
          message: restartRequired ? 'نسخه نصب شد. برای فعال‌شدن کامل، پنجرهٔ اجرای قبلی را ببند و run-windows.cmd را دوباره اجرا کن.' : 'نسخهٔ جدید نصب و برنامه دوباره راه‌اندازی شد.' });
      } catch (error) {
        const originalMessage = String(error.message || 'نصب کامل نشد.').slice(-6000);
        if (merged) {
          try {
            // A startup failure can leave one service running. Pause it again
            // before restoring code or its dependencies.
            await lifecycle.pause();
            await ensureRepository();
            if (await sha('HEAD') !== selected.latest) throw new Error('HEAD changed');
            step('نصب کامل نشد؛ بازگرداندن نسخهٔ قبلی…');
            // --merge preserves unrelated local files; never use --hard,
            // git clean, stashing or force-pushing in the updater.
            await git(['reset', '--merge', previous]);
            await dependencies(changes);
            await unlink(journalPath);
            publish({ current: previous });
          } catch {
            publish({ phase: 'error', message: `نصب کامل نشد و بازگشت خودکار ممکن نبود؛ هیچ تغییر محلی بازنویسی نشد. دوباره بررسی و نصب را اجرا کن. ${originalMessage}` });
            return;
          }
        } else {
          await unlink(journalPath).catch(() => {});
        }
        let restartMessage = '';
        if (paused) {
          try { await lifecycle.resume(); }
          catch { restartMessage = ' اجرای دوبارهٔ سرویس کامل نشد؛ run-windows.cmd را اجرا کن.'; }
        }
        publish({ phase: 'error', message: `به‌روزرسانی انجام نشد${merged ? ' و نسخهٔ قبلی بازگردانده شد' : ''}. ${originalMessage}${restartMessage}` });
      }
    });
  }
  return { check, install, getState, isBusy: () => busy };
}
