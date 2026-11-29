/**
 * Environment loading. Imported for its side effects *before* anything that
 * reads `process.env` at module scope (db.ts resolves its data directory at
 * import time).
 *
 * `override: true` is deliberate: this machine has a user-level
 * TELEGRAM_BOT_TOKEN for a different bot, and the app must use desktop/.env.
 */

import dotenv from 'dotenv';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.HFCODE_PACKAGED !== '1') {
  const here = typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
  // HFCODE_TEST_ENV=1 keeps shell variables authoritative so a smoke test can
  // point the daemon at another port/data dir without editing .env.
  const override = process.env.HFCODE_TEST_ENV !== '1';
  dotenv.config({ path: path.resolve(here, '..', '..', '.env'), override });
}
