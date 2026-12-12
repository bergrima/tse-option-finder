import { readFile, unlink } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { join } from 'node:path';

const lockPath = join(process.cwd(), '.vinext', 'dev', 'lock.json');

function portIsOpen(host, port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    socket.setTimeout(750);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', (error) => {
      if (error.code === 'EACCES' || error.code === 'EPERM') {
        return reject(error);
      }
      resolve(false);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

if (process.argv[2] === 'backend') {
  if (await portIsOpen('127.0.0.1', 8000)) {
    try {
      const [healthResponse, schemaResponse] = await Promise.all([
        fetch('http://127.0.0.1:8000/health'),
        fetch('http://127.0.0.1:8000/openapi.json'),
      ]);
      const health = await healthResponse.json();
      const schema = await schemaResponse.json();
      const strategies = schema?.components?.schemas?.AnalyzeRequest?.properties?.strategy?.enum;
      if (health?.service !== 'option-finder-financial') {
        console.error('Port 8000 belongs to another service. Stop it before starting Option Finder.');
        process.exitCode = 1;
      } else if (!Array.isArray(strategies) || !strategies.includes('conversion') ||
        strategies.includes('call-spread-arbitrage') || strategies.includes('synthetic-long-put')) {
        console.log('Option Finder financial service is outdated and will be restarted.');
        process.exitCode = 11;
      } else {
        console.log('Option Finder financial service is already running and up to date.');
        process.exitCode = 10;
      }
    } catch (error) {
      console.error('Could not validate the running financial service:', error);
      process.exitCode = 1;
    }
  }
} else {
  let lock;
  try {
    lock = JSON.parse(await readFile(lockPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not read the Option Finder server lock:', error);
      process.exitCode = 1;
    }
  }

  if (lock && Number.isInteger(lock.port) && lock.port > 0 && lock.port < 65536) {
    const running = (await portIsOpen('127.0.0.1', lock.port)) ||
      (await portIsOpen('::1', lock.port));
    if (running) {
      console.log(`Option Finder is already running at ${lock.appUrl ?? `http://localhost:${lock.port}`}`);
      process.exitCode = 10;
    } else {
      await unlink(lockPath);
      console.log('Removed a stale Option Finder server lock.');
    }
  }
}
