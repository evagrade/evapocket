import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { buildDesktopDevEnv } from './desktop_dev_env.mjs';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');

const VITE_PORT = process.env.VITE_DEV_PORT || '5173';
const DEV_SERVER_URL = `http://127.0.0.1:${VITE_PORT}`;

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return;
    } catch {
      // servidor aún arrancando
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timeout esperando a Vite dev server en ${url}`);
}

const env = {
  ...buildDesktopDevEnv(),
  VITE_DEV_SERVER_URL: DEV_SERVER_URL,
};

const vite = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', '--host', '127.0.0.1', '--port', VITE_PORT, '--strictPort'],
  {
    stdio: 'inherit',
    env,
  }
);

let electron = null;
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electron && !electron.killed) {
    electron.kill('SIGTERM');
  }
  if (vite && !vite.killed) {
    vite.kill('SIGTERM');
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

vite.on('exit', (code) => {
  if (!shuttingDown) {
    shutdown(code ?? 1);
  }
});

try {
  await waitForServer(DEV_SERVER_URL);

  const args = [];
  if (process.platform === 'linux') {
    args.push('--no-sandbox');
  }
  args.push('.');

  electron = spawn(electronBinary, args, {
    stdio: 'inherit',
    env,
  });

  electron.on('exit', (code) => {
    shutdown(code ?? 0);
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  shutdown(1);
}
