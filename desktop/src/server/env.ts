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
  dotenv.config({ path: path.resolve(here, '..', '..', '.env'), override: true });
  dotenv.config({ override: true });
}
