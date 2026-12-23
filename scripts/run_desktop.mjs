import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { buildDesktopDevEnv } from './desktop_dev_env.mjs';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');

const args = [];
// En Ubuntu 24.04+ AppArmor restringe user namespaces sin privilegios para binarios en node_modules
if (process.platform === 'linux') {
  args.push('--no-sandbox');
}
args.push('.');

const env = buildDesktopDevEnv();

const child = spawn(electronBinary, args, {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
