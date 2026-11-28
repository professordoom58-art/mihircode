/**
 * npm run whoami
 * ---------------
 * Reads recent updates for the configured bot and prints the numeric Telegram
 * user IDs that have messaged it. Use that number for ALLOWED_USER_ID.
 *
 * NOTE: stop the bot first (Ctrl+C). Telegram allows only one getUpdates
 * consumer at a time, so a running instance causes HTTP 409.
 */

import { BOT_TOKEN, ENV_FILE } from '../src/config/env.js';

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramUpdate {
  message?: { from?: TelegramUser };
  edited_message?: { from?: TelegramUser };
  callback_query?: { from?: TelegramUser };
}

interface GetUpdatesResponse {
  ok: boolean;
  description?: string;
  result?: TelegramUpdate[];
}

const token = BOT_TOKEN;

if (!token) {
  console.error(`\n[X] TELEGRAM_BOT_TOKEN is missing from ${ENV_FILE}\n`);
  process.exit(1);
}

const meResponse = await fetch(`https://api.telegram.org/bot${token}/getMe`);
const me = (await meResponse.json()) as {
  ok: boolean;
  description?: string;
  result?: { id?: number; username?: string };
};

if (!me.ok) {
  console.error(`\n[X] Telegram rejected the token: ${me.description ?? 'unknown'}\n`);
  process.exit(1);
}

console.log(`\nBot: @${me.result?.username} (id ${me.result?.id})`);

const response = await fetch(
  `https://api.telegram.org/bot${token}/getUpdates?timeout=0&limit=100`,
);

const payload = (await response.json()) as GetUpdatesResponse;

if (!payload.ok) {
  console.error(`\n[X] Telegram error: ${payload.description ?? 'unknown'}\n`);
  console.error('  If this says 409 Conflict, stop the running bot first.\n');
  process.exit(1);
}

const users = new Map<number, string>();

for (const update of payload.result ?? []) {
  const from = update.message?.from ?? update.edited_message?.from ?? update.callback_query?.from;
  if (!from || typeof from.id !== 'number') continue;

  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Unknown';
  const handle = from.username ? ` (@${from.username})` : '';
  users.set(from.id, `${name}${handle}`);
}

if (users.size === 0) {
  console.log('\nNo recent updates found.\n');
  console.log('  1. Open Telegram and find your bot');
  console.log('  2. Send it any message (e.g. "hi")');
  console.log('  3. Run: npm run whoami\n');
  process.exit(0);
}

console.log('\nTelegram user IDs seen by this bot:\n');
for (const [id, label] of users) {
  console.log(`  ${id}  ${label}`);
}
console.log('\nPut the number you recognize into .env as ALLOWED_USER_ID, then restart.\n');
