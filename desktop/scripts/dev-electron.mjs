/**
 * Waits for Vite, then launches Electron with HFCODE_DEV=1 so the window
 * loads http://localhost:5173 instead of the built bundle.
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import electronPath from 'electron';

const PORT = 5173;

function isOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (value) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(600);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

const started = Date.now();
while (!(await isOpen(PORT))) {
  if (Date.now() - started > 30000) {
    console.error('[dev] Vite did not start on port 5173 within 30s');
    process.exit(1);
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
}

console.log('[dev] Vite is up, launching Electron');

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, HFCODE_DEV: '1' },
});

child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => child.kill());
process.on('SIGTERM', () => child.kill());
