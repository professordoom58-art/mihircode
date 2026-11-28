/**
 * Ship the Node runtime alongside the app so the daemon does not depend on a
 * system-wide Node install. electron-builder copies build/node.exe into
 * resources/runtime/node.exe.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const buildDir = join(here, '..', 'build');
mkdirSync(buildDir, { recursive: true });
copyFileSync(process.execPath, join(buildDir, process.platform === 'win32' ? 'node.exe' : 'node'));
console.log(`[runtime] bundled ${process.execPath}`);
