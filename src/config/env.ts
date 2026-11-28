/**
 * Single source of truth for environment configuration.
 *
 * Two deliberate decisions:
 *
 * 1. `.env` is resolved from the PROJECT ROOT, not `process.cwd()`, so the bot
 *    behaves identically no matter which folder you launch it from.
 * 2. `.env` OVERRIDES inherited OS variables (`override: true`). A stale
 *    user-level `TELEGRAM_BOT_TOKEN` silently running a *different* bot is a
 *    real footgun - it happened during development of this project. `.env` is
 *    the config file; it wins. A warning is printed when a conflict is seen.
 */

import { config } from 'dotenv';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

export const ENV_FILE = path.join(PROJECT_ROOT, '.env');
export const ENV_FILE_EXISTS = fs.existsSync(ENV_FILE);

const inheritedToken = process.env.TELEGRAM_BOT_TOKEN;

const loaded = config({
  path: ENV_FILE,
  override: true,
  quiet: true,
});

if (
  inheritedToken &&
  loaded.parsed?.TELEGRAM_BOT_TOKEN &&
  inheritedToken !== loaded.parsed.TELEGRAM_BOT_TOKEN
) {
  console.warn(
    '[env] an OS-level TELEGRAM_BOT_TOKEN was set but differs from .env - ' +
      'the .env value wins. Remove the OS variable if this is unexpected.',
  );
}

export const BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
export const ALLOWED_USER_ID = Number.parseInt((process.env.ALLOWED_USER_ID ?? '').trim(), 10);

export const DEFAULT_WORKSPACE_DIR = path.resolve(
  (process.env.DEFAULT_WORKSPACE_DIR ?? '').trim() || path.join(os.homedir(), 'agent-workspaces'),
);
