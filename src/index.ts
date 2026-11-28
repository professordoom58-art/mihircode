/**
 * Telegram Remote Coding Agent Shell — Windows
 * -------------------------------------------
 * Local-first remote control for any interactive CLI coding agent.
 *
 *   Telegram Forum Topic  ==  one workspace  ==  one PTY session
 *
 * Security: a single middleware at the top of the chain drops every update
 * that does not come from ALLOWED_USER_ID. No shell access for anyone else,
 * no error replies (silent drop), no exceptions.
 */

import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  AGENTS,
  DEFAULT_AGENT,
  RAW_KEYS,
  decodeEscapes,
  listAgentNames,
} from './config/agents.js';
import {
  ALLOWED_USER_ID,
  BOT_TOKEN,
  DEFAULT_WORKSPACE_DIR,
  ENV_FILE,
  ENV_FILE_EXISTS,
} from './config/env.js';
import { SessionManager, normalizeThreadId, type Session } from './core/sessionManager.js';
import { createAuthMiddleware } from './core/security.js';
import { StreamFormatter } from './core/streamFormatter.js';
import {
  buildSessionKeyboard,
  createControlCallbackHandler,
} from './ui/keyboards.js';

// ---------------------------------------------------------------------------
// Configuration (loaded by src/config/env.ts — .env wins over OS variables)
// ---------------------------------------------------------------------------

function die(message: string): never {
  console.error(`\n[X] ${message}\n`);
  process.exit(1);
}

function assertConfig(): void {
  if (!ENV_FILE_EXISTS) {
    die(
      `No .env found at ${ENV_FILE}\n` +
        '  1. Copy .env.example to .env\n' +
        '  2. Paste the token from @BotFather\n' +
        '  3. Restart the bot',
    );
  }
  if (!BOT_TOKEN) {
    die(
      'TELEGRAM_BOT_TOKEN is missing.\n' +
        `  Add it to ${ENV_FILE}`,
    );
  }
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(BOT_TOKEN)) {
    die('TELEGRAM_BOT_TOKEN looks malformed. It must look like 123456789:AA...');
  }
  if (!Number.isSafeInteger(ALLOWED_USER_ID) || ALLOWED_USER_ID <= 0) {
    die(
      'ALLOWED_USER_ID must be your numeric Telegram user ID (not a username).\n' +
        '  Get it from @userinfobot, or send any message to this bot and run:\n' +
        '    npm run whoami\n' +
        '  Then put the number in .env and restart.',
    );
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

assertConfig();

const bot = new Bot(BOT_TOKEN);
const manager = new SessionManager();
const formatter = new StreamFormatter(bot.api, manager);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function threadIdOf(ctx: Context): number | undefined {
  const raw = ctx.message ?? ctx.callbackQuery?.message;
  if (!raw) return undefined;
  return normalizeThreadId((raw as { message_thread_id?: number }).message_thread_id);
}

function threadOpts(threadId?: number): { message_thread_id?: number } {
  return threadId ? { message_thread_id: threadId } : {};
}

function sessionKeyOf(ctx: Context): string | undefined {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return undefined;
  return SessionManager.keyFor(chatId, threadIdOf(ctx));
}

function currentSession(ctx: Context): Session | undefined {
  const key = sessionKeyOf(ctx);
  return key ? manager.get(key) : undefined;
}

function replyInTopic(
  ctx: Context,
  text: string,
  keyboard?: InlineKeyboard,
): Promise<unknown> {
  return ctx.reply(text, {
    link_preview_options: { is_disabled: true },
    ...threadOpts(threadIdOf(ctx)),
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
}

async function sendInTopic(
  chatId: number,
  threadId: number | undefined,
  text: string,
): Promise<void> {
  try {
    await bot.api.sendMessage(chatId, text, {
      link_preview_options: { is_disabled: true },
      ...threadOpts(threadId),
    });
  } catch (error) {
    console.error('[bot] sendInTopic failed:', error);
  }
}

async function noSession(ctx: Context): Promise<void> {
  await replyInTopic(
    ctx,
    '⚠️ No active session in this topic.\n\n' +
      'Start one with:\n' +
      '  /new opencode D:\\Projects\\my-app',
  );
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function sanitizeFileName(name: string, fallbackExtension: string): string {
  const base = path
    .basename(name)
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '');
  const cleaned = base || `upload${fallbackExtension}`;
  return cleaned.length > 80 ? cleaned.slice(-80) : cleaned;
}

async function uniquePath(directory: string, fileName: string): Promise<string> {
  const extension = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - extension.length) || 'upload';

  for (let counter = 0; counter < 1000; counter += 1) {
    const candidate = path.join(
      directory,
      counter === 0 ? fileName : `${stem}-${counter}${extension}`,
    );
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  return path.join(directory, `${stem}-${Date.now()}${extension}`);
}

function localStamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

// ---------------------------------------------------------------------------
// Session events -> stream formatter
// ---------------------------------------------------------------------------

manager.onData((session, chunk) => {
  formatter.onData(session, chunk);
});

manager.onExit((session, exitCode) => {
  void (async () => {
    try {
      await formatter.finalize(session);
    } catch (error) {
      console.error('[bot] finalize failed:', error);
    }

    manager.remove(session.key);

    const reason = session.killReason;
    if (reason === 'user' || reason === 'restart' || reason === 'shutdown') return;

    await sendInTopic(
      session.chatId,
      session.threadId,
      `🛑 Session ended\n\n` +
        `Agent: ${session.agentName}\n` +
        `Exit code: ${exitCode}\n\n` +
        `Start a new one with /new ${session.agentName}`,
    );
  })();
});

// ---------------------------------------------------------------------------
// SECURITY GATE — must be the first middleware in the chain
// ---------------------------------------------------------------------------

bot.use(createAuthMiddleware(ALLOWED_USER_ID));

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const COMMANDS = [
  { command: 'start', description: 'Status, cwd and available agents' },
  { command: 'new', description: 'Start agent: /new <agent> [path]' },
  { command: 'status', description: 'List every active session' },
  { command: 'raw', description: 'Send raw keys: /raw enter, /raw esc, /raw up' },
  { command: 'ctrlc', description: 'Send Ctrl+C to this topic' },
  { command: 'kill', description: 'Kill this topic session' },
  { command: 'killall', description: 'Kill every session' },
  { command: 'log', description: 'Download the full session log' },
  { command: 'help', description: 'Show help' },
];

bot.command('start', async (ctx) => {
  const agentLines = Object.entries(AGENTS).map(([name, definition]) => {
    const invocation = [definition.command, ...definition.args].join(' ');
    return `  • ${name} → ${invocation}\n    ${definition.description}`;
  });

  const lines = [
    '🤖 Remote Coding Agent is online',
    '',
    `Host: Windows · Node ${process.version}`,
    `Bot process cwd: ${process.cwd()}`,
    `Default workspace: ${DEFAULT_WORKSPACE_DIR}`,
    `Active sessions: ${manager.size}/${manager.limit}`,
    '',
    'Agents:',
    ...agentLines,
    '',
    'Quick start:',
    `  /new ${DEFAULT_AGENT} D:\\Projects\\my-app`,
    '  then just type your prompt — Enter is appended automatically.',
    '',
    '/help for the full command list.',
  ];

  await replyInTopic(ctx, lines.join('\n'));
});

bot.command('help', async (ctx) => {
  const lines = [
    '📖 Commands',
    '',
    '/start — health check, cwd, agent list',
    '/new <agent> [path] — spawn a session (replaces the one in this topic)',
    '/status — all sessions: topic, agent, cwd, pid, state',
    '/ctrlc — send \\x03 (SIGINT)',
    '/kill — kill this topic’s process tree',
    '/killall — emergency stop for every session',
    '/raw <key|text> — send raw keystrokes',
    '/log — download the full session log as .txt',
    '/help — this message',
    '',
    'Raw keys:',
    '  enter, esc, tab, space, backspace, up, down, left, right,',
    '  home, end, pgup, pgdn, ctrlc, ctrld, ctrlz, ctrl-l, ctrl-u',
    '  Escapes: \\r \\n \\t \\e \\x03',
    '',
    'Anything else you type is sent to the agent with a trailing Enter.',
    'Unknown /commands are forwarded to the agent as-is (useful for',
    'agent-native commands such as /help or /model).',
    '',
    'Send a photo or file to drop it in <cwd>\\.telegram_uploads\\.',
    '',
    `Agents: ${listAgentNames().join(', ')}`,
  ];

  await replyInTopic(ctx, lines.join('\n'));
});

bot.command('new', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;

  const rawArgs = (ctx.match ?? '').trim();
  if (!rawArgs) {
    await replyInTopic(
      ctx,
      [
        '⚠️ Usage: /new <agent> [path]',
        '',
        `Agents: ${listAgentNames().join(', ')}`,
        '',
        'Examples:',
        `  /new ${DEFAULT_AGENT}`,
        `  /new ${DEFAULT_AGENT} D:\\Projects\\my-app`,
        '  /new shell D:\\Projects\\my-app',
      ].join('\n'),
    );
    return;
  }

  const [agentToken = '', ...pathTokens] = rawArgs.split(/\s+/);
  const agentName = agentToken.toLowerCase();

  if (!AGENTS[agentName]) {
    await replyInTopic(
      ctx,
      `⚠️ Unknown agent: ${agentToken}\n\nAvailable: ${listAgentNames().join(', ')}`,
    );
    return;
  }

  const rawPath = pathTokens.join(' ').trim();
  const cwd = rawPath ? path.resolve(DEFAULT_WORKSPACE_DIR, rawPath) : DEFAULT_WORKSPACE_DIR;
  const threadId = threadIdOf(ctx);
  const key = SessionManager.keyFor(chatId, threadId);

  if (manager.has(key)) {
    await manager.kill(key, 'restart');
  }

  try {
    const session = manager.create({ chatId, threadId, agentName, cwd });

    const lines = [
      '✅ Session started',
      '',
      `Agent: ${session.agentName}`,
      `Topic: ${session.threadId ?? 'main'}`,
      `CWD: ${session.cwd}`,
      `PID: ${session.pid}`,
      `Command: ${session.commandLine}`,
      '',
      'Type your prompt — Enter is appended automatically.',
      'Use /raw for special keys, or the buttons below.',
    ];

    await replyInTopic(ctx, lines.join('\n'), buildSessionKeyboard(session.key));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await replyInTopic(ctx, `⚠️ Could not start ${agentName}:\n${message}`);
  }
});

bot.command('status', async (ctx) => {
  const sessions = manager.list();

  if (sessions.length === 0) {
    await replyInTopic(
      ctx,
      'No active sessions.\n\nStart one with:\n  /new opencode [path]',
    );
    return;
  }

  const currentKey = sessionKeyOf(ctx);
  const now = Date.now();

  const blocks = sessions.map((session, index) => {
    const marker = session.key === currentKey ? '   ← this topic' : '';
    return [
      `${index + 1}. ${session.agentName} · topic ${session.threadId ?? 'main'}${marker}`,
      `   status: ${session.status}`,
      `   pid: ${session.pid}`,
      `   cwd: ${session.cwd}`,
      `   uptime: ${formatDuration(now - session.createdAt)}`,
      `   captured: ${formatBytes(session.bytes)} (${session.outputBuffer.length.toLocaleString('en-US')} chars)`,
    ].join('\n');
  });

  await replyInTopic(
    ctx,
    [`📊 Active sessions (${sessions.length}/${manager.limit})`, '', ...blocks].join('\n\n'),
  );
});

bot.command('ctrlc', async (ctx) => {
  const session = currentSession(ctx);
  if (!session) {
    await noSession(ctx);
    return;
  }

  const ok = manager.write(session, '\x03');
  await replyInTopic(ctx, ok ? '🛑 Sent Ctrl+C (\\x03).' : '⚠️ Session is closing.');
});

bot.command('kill', async (ctx) => {
  const session = currentSession(ctx);
  if (!session) {
    await noSession(ctx);
    return;
  }

  await replyInTopic(ctx, `💀 Killing ${session.agentName} (pid ${session.pid})…`);
  await manager.kill(session.key, 'user');
  await replyInTopic(ctx, '✅ Session killed.');
});

bot.command('killall', async (ctx) => {
  if (manager.size === 0) {
    await replyInTopic(ctx, 'No active sessions.');
    return;
  }

  const killed = await manager.killAll('user');
  await replyInTopic(ctx, `💀 Killed ${killed} session${killed === 1 ? '' : 's'}.`);
});

bot.command('raw', async (ctx) => {
  const session = currentSession(ctx);
  if (!session) {
    await noSession(ctx);
    return;
  }

  const arg = (ctx.match ?? '').trim();
  if (!arg) {
    await replyInTopic(
      ctx,
      [
        '⌨️ Usage: /raw <key|text>',
        '',
        `Named keys:\n  ${Object.keys(RAW_KEYS).join(', ')}`,
        '',
        'Escapes: \\r \\n \\t \\e \\x03',
        '',
        'Examples:',
        '  /raw enter',
        '  /raw esc',
        '  /raw up',
        '  /raw y',
        '  /raw \\x1b[A',
      ].join('\n'),
    );
    return;
  }

  const named = RAW_KEYS[arg.toLowerCase()];
  const payload = named !== undefined ? named : decodeEscapes(arg);
  const ok = manager.write(session, payload);

  await replyInTopic(
    ctx,
    ok ? `⌨️ Sent: ${JSON.stringify(payload)}` : '⚠️ Session is closing.',
  );
});

bot.command('log', async (ctx) => {
  const session = currentSession(ctx);
  if (!session) {
    await noSession(ctx);
    return;
  }

  const content = session.outputBuffer || '(no output captured yet)';
  const fileName = `${session.agentName}-log-${localStamp()}.txt`;

  try {
    await bot.api.sendDocument(
      session.chatId,
      new InputFile(Buffer.from(content, 'utf8'), fileName),
      {
        caption: `📄 ${session.agentName} · ${content.length.toLocaleString('en-US')} chars`,
        ...threadOpts(session.threadId),
      },
    );
  } catch (error) {
    await replyInTopic(
      ctx,
      `⚠️ Could not send log: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Plain text -> PTY
// ---------------------------------------------------------------------------

bot.on('message:text', async (ctx) => {
  const text = ctx.message.text;
  if (!text) return;

  const session = currentSession(ctx);

  if (!session) {
    if (text.startsWith('/')) {
      await replyInTopic(
        ctx,
        `Unknown command: ${text.split(/\s+/)[0]}\n\n` +
          'No session is running in this topic.\n' +
          'Start one with /new <agent> [path], or see /help.',
      );
    } else {
      await replyInTopic(
        ctx,
        '⚠️ No active session in this topic.\n\n' +
          'Start one with:\n  /new opencode D:\\Projects\\my-app',
      );
    }
    return;
  }

  // Windows: Enter is \r, never \n. Multi-line pastes are submitted
  // line by line so the TUI does not receive a bare LF.
  const payload = `${text.replace(/\r?\n/g, '\r')}\r`;
  const ok = manager.write(session, payload);

  if (!ok) {
    await replyInTopic(ctx, '⚠️ Could not write to the PTY (session may be closing).');
  }
});

// ---------------------------------------------------------------------------
// Photos & documents -> <cwd>/.telegram_uploads
// ---------------------------------------------------------------------------

bot.on(['message:photo', 'message:document'], async (ctx) => {
  const session = currentSession(ctx);
  if (!session) {
    await noSession(ctx);
    return;
  }

  const document = ctx.message.document;
  const photos = ctx.message.photo;
  const largestPhoto = photos && photos.length > 0 ? photos[photos.length - 1] : undefined;

  if (!document && !largestPhoto) return;

  const declaredSize = document?.file_size ?? largestPhoto?.file_size ?? 0;
  if (declaredSize > 20 * 1024 * 1024) {
    await replyInTopic(
      ctx,
      '⚠️ Telegram bots can only download files up to 20 MB.\n' +
        'Copy larger files to the workspace manually and reference the path.',
    );
    return;
  }

  try {
    const file = await ctx.getFile();
    if (!file.file_path) throw new Error('Telegram did not return a file_path');

    const remoteExtension = path.extname(file.file_path);
    const originalName =
      document?.file_name ??
      (largestPhoto
        ? `photo_${Date.now()}${remoteExtension || '.jpg'}`
        : `upload_${Date.now()}${remoteExtension || '.bin'}`);

    const safeName = sanitizeFileName(originalName, remoteExtension || '.bin');
    const uploadDir = path.join(session.cwd, '.telegram_uploads');
    await fs.mkdir(uploadDir, { recursive: true });

    const destination = await uniquePath(uploadDir, safeName);
    const url = `https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`;

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`download failed: HTTP ${response.status}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    await fs.writeFile(destination, buffer);

    await replyInTopic(
      ctx,
      [
        '📎 Saved to workspace',
        '',
        destination,
        '',
        `Size: ${formatBytes(buffer.length)}`,
        '',
        'Reference it in your next prompt, e.g.:',
        `  "open .telegram_uploads/${path.basename(destination)}"`,
      ].join('\n'),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await replyInTopic(ctx, `⚠️ Upload failed: ${message}`);
  }
});

// ---------------------------------------------------------------------------
// Inline keyboard callbacks
// ---------------------------------------------------------------------------

bot.on('callback_query:data', createControlCallbackHandler({ manager }));

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

bot.catch((error) => {
  const ctx = error.ctx;
  console.error(
    `[bot] update ${ctx.update.update_id} failed:`,
    error.error instanceof Error ? error.error.message : error.error,
  );
});

process.on('unhandledRejection', (reason) => {
  console.error('[process] unhandled rejection:', reason);
});

// ---------------------------------------------------------------------------
// Startup + graceful shutdown
// ---------------------------------------------------------------------------

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`\n[shutdown] ${signal} received - killing ${manager.size} session(s)...`);

  try {
    await manager.killAll('shutdown');
  } catch (error) {
    console.error('[shutdown] killAll failed:', error);
  }

  try {
    await bot.stop();
  } catch {
    /* polling may already be stopped */
  }

  // Give taskkill a beat to finish, then hard exit.
  setTimeout(() => process.exit(0), 300).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

async function main(): Promise<void> {
  await fs.mkdir(DEFAULT_WORKSPACE_DIR, { recursive: true }).catch((error: unknown) => {
    console.warn(`[boot] could not create ${DEFAULT_WORKSPACE_DIR}:`, error);
  });

  const me = await bot.api.getMe();

  await bot.api.setMyCommands(COMMANDS).catch((error: unknown) => {
    console.warn('[boot] setMyCommands failed:', error);
  });
  await bot.api
    .setMyCommands(COMMANDS, { scope: { type: 'all_group_chats' } })
    .catch(() => {
      /* older clients / restricted scope - not fatal */
    });

  console.log('');
  console.log('+----------------------------------------------------------+');
  console.log('|  Telegram Remote Coding Agent - Windows / ConPTY         |');
  console.log('+----------------------------------------------------------+');
  console.log(`  bot            @${me.username} (id ${me.id})`);
  console.log(`  allowed user   ${ALLOWED_USER_ID}`);
  console.log(`  default cwd    ${DEFAULT_WORKSPACE_DIR}`);
  console.log(`  agents         ${listAgentNames().join(', ')}`);
  console.log(`  sessions       max ${manager.limit}`);
  console.log('');
  console.log('  Listening for updates (long polling). Ctrl+C to stop.');
  console.log('');

  await bot.start({
    allowed_updates: ['message', 'callback_query'],
    onStart: (info) => {
      console.log(`[bot] polling as @${info.username}`);
    },
  });
}

main().catch((error: unknown) => {
  console.error('[fatal] bot failed to start:', error);
  void manager.killAll('shutdown').finally(() => process.exit(1));
});
