/**
 * npm run doctor
 * --------------
 * Pre-flight check for the Windows PTY stack:
 *   1. node-pty native module loads
 *   2. a real ConPTY session spawns, echoes, and dies cleanly via tree-kill
 *   3. each registered agent command is resolvable on PATH
 *   4. the bot token is valid (getMe) and ALLOWED_USER_ID is set
 */

import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import * as pty from 'node-pty';
import treeKill from 'tree-kill';
import { AGENTS } from '../src/config/agents.js';
import { BOT_TOKEN, ENV_FILE, ENV_FILE_EXISTS } from '../src/config/env.js';

const IS_WINDOWS = process.platform === 'win32';
const results: Array<{ ok: boolean; label: string; detail?: string }> = [];

function record(ok: boolean, label: string, detail?: string): void {
  results.push({ ok, label, detail });
}

// -- 1. node-pty -------------------------------------------------------------

try {
  const version = (
    JSON.parse(
      execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify(require("node-pty/package.json").version))'], {
        encoding: 'utf8',
      }),
    ) as string
  ).trim();
  record(true, 'node-pty native module loads', `v${version}`);
} catch (error) {
  record(false, 'node-pty native module loads', error instanceof Error ? error.message : String(error));
}

// -- 2. live ConPTY round-trip ----------------------------------------------

async function testPty(): Promise<void> {
  if (!IS_WINDOWS) {
    record(true, 'ConPTY round-trip', 'skipped (not Windows)');
    return;
  }

  const comspec = process.env.ComSpec ?? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
  const started = Date.now();
  let output = '';

  try {
    const child = pty.spawn(comspec, ['/d', '/s', '/c', 'echo PTY_SMOKE_OK && cd'], {
      name: 'xterm-256color',
      cols: 100,
      rows: 35,
      cwd: process.cwd(),
      env: Object.fromEntries(
        Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      ),
      useConpty: process.env.PTY_USE_CONPTY !== '0',
    });

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 8000);
      child.onData((chunk) => {
        output += chunk;
        if (output.includes('PTY_SMOKE_OK')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      child.onExit(() => {
        clearTimeout(timeout);
        resolve();
      });
    });

    await new Promise<void>((resolve) => {
      treeKill(child.pid, 'SIGTERM', () => resolve());
    });

    const ok = output.includes('PTY_SMOKE_OK');
    record(ok, 'ConPTY round-trip', ok ? `echo received in ${Date.now() - started}ms` : 'no echo output');
  } catch (error) {
    record(false, 'ConPTY round-trip', error instanceof Error ? error.message : String(error));
  }
}

// -- 3. agent commands -------------------------------------------------------

function checkAgents(): void {
  for (const [name, definition] of Object.entries(AGENTS)) {
    try {
      const command = IS_WINDOWS ? 'where.exe' : 'which';
      execFileSync(command, [definition.command], { stdio: 'pipe' });
      record(true, `agent "${name}" found on PATH`, definition.command);
    } catch {
      record(
        false,
        `agent "${name}" not found on PATH`,
        `${definition.command} — install it or edit src/config/agents.ts`,
      );
    }
  }
}

// -- 4. config ---------------------------------------------------------------

async function checkConfig(): Promise<void> {
  const allowed = Number.parseInt((process.env.ALLOWED_USER_ID ?? '').trim(), 10);

  record(ENV_FILE_EXISTS, '.env present', ENV_FILE);

  if (!BOT_TOKEN) {
    record(false, 'TELEGRAM_BOT_TOKEN present', 'missing from .env');
  } else {
    try {
      const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getMe`);
      const payload = (await response.json()) as { ok: boolean; result?: { username?: string } };
      record(
        payload.ok,
        'TELEGRAM_BOT_TOKEN valid',
        payload.ok ? `@${payload.result?.username ?? 'unknown'}` : 'Telegram rejected the token',
      );
    } catch (error) {
      record(false, 'TELEGRAM_BOT_TOKEN valid', error instanceof Error ? error.message : String(error));
    }
  }

  record(
    Number.isSafeInteger(allowed) && allowed > 0,
    'ALLOWED_USER_ID configured',
    Number.isSafeInteger(allowed) && allowed > 0 ? String(allowed) : 'run: npm run whoami',
  );
}

// -- run ---------------------------------------------------------------------

await testPty();
checkAgents();
await checkConfig();

console.log('\nTelegram Remote Coding Agent - doctor\n');
for (const result of results) {
  const icon = result.ok ? '[ OK ]' : '[FAIL]';
  console.log(`  ${icon} ${result.label}${result.detail ? `\n         ${result.detail}` : ''}`);
}

const failures = results.filter((result) => !result.ok);
console.log(
  failures.length === 0
    ? '\nAll checks passed. Run: npm run dev\n'
    : `\n${failures.length} check(s) failed. Fix the [FAIL] items above.\n`,
);

process.exit(failures.length === 0 ? 0 : 1);
