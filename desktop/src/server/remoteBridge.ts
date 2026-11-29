/**
 * Telegram remote control.
 *
 * One bot, many sessions. Turning Remote Control on for a session mints a
 * short code; `/start <code>` from the authorized Telegram account binds that
 * chat to the session. From then on:
 *
 *   phone text  -> SessionManager.prompt()
 *   PTY output  -> live message edits (throttled to stay under API limits)
 *   permission  -> inline [Approve] / [Deny] buttons
 *
 * The same session is also reachable through a token-authenticated mobile web
 * page (`/m`), whose link and QR code are returned with the remote state.
 */

import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import QRCode from 'qrcode';
import type { Store } from './db';
import type { SessionManager } from './sessionManager';
import { readDiff, readGitInfo } from './gitTracker';
import type {
  FileChange,
  RemoteState,
  ServerEvent,
  Session,
} from '../shared/types';

const FILES_DIR = path.join(os.homedir(), 'Documents', 'mihircode-files');
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

// Created once at startup so the first phone upload never races the mkdir.
fs.mkdirSync(FILES_DIR, { recursive: true });

interface IncomingMedia {
  fileId: string;
  name: string;
  size?: number;
}

function sanitizeName(name: string): string {
  const cleaned = name
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 120) || 'file';
}

function mediaOf(message: {
  photo?: Array<{ file_id: string; file_size?: number }>;
  document?: { file_id: string; file_name?: string; file_size?: number };
  audio?: { file_id: string; file_name?: string; title?: string; file_size?: number };
  voice?: { file_id: string; file_size?: number };
  video?: { file_id: string; file_name?: string; file_size?: number };
}): IncomingMedia | null {
  if (message.photo?.length) {
    const largest = message.photo[message.photo.length - 1];
    return { fileId: largest.file_id, name: 'photo.jpg', size: largest.file_size };
  }
  if (message.document) {
    return {
      fileId: message.document.file_id,
      name: message.document.file_name || 'document.bin',
      size: message.document.file_size,
    };
  }
  if (message.audio) {
    return {
      fileId: message.audio.file_id,
      name: message.audio.file_name || `${message.audio.title || 'audio'}.mp3`,
      size: message.audio.file_size,
    };
  }
  if (message.voice) {
    return { fileId: message.voice.file_id, name: 'voice.ogg', size: message.voice.file_size };
  }
  if (message.video) {
    return {
      fileId: message.video.file_id,
      name: message.video.file_name || 'video.mp4',
      size: message.video.file_size,
    };
  }
  return null;
}

interface ActiveTurn {
  /** The single Telegram message that gets edited for this turn. */
  messageId?: number;
  promptText: string;
  startedAt: number;
  waiting?: boolean;
  waitingPrompt?: string;
  lastEditAt: number;
  lastStream?: string;
  streamTimer?: NodeJS.Timeout;
  backoffUntil?: number;
}

interface Binding {
  sessionId: string;
  code: string;
  chatId?: number;
  /** Non-null only after an explicit user prompt; drives every Telegram edit. */
  activeTurn: ActiveTurn | null;
}

interface BridgeHooks {
  emit(sessionId: string, event: ServerEvent): void;
  emitAll(event: ServerEvent): void;
}

function telegramRetryAfter(error: unknown): number | undefined {
  const candidate = error as {
    error_code?: number;
    parameters?: { retry_after?: number };
    error?: { error_code?: number; parameters?: { retry_after?: number } };
  };
  if (candidate?.error_code === 429) return candidate.parameters?.retry_after;
  if (candidate?.error?.error_code === 429) return candidate.error.parameters?.retry_after;
  return undefined;
}

function sessionBaseLabel(session: Session): string {
  const agent = session.agentId === 'powershell' ? 'shell' : session.agentId;
  const workspace = session.workspacePath ? path.basename(session.workspacePath) : 'Workspace';
  return `${agent} · ${workspace}`;
}

function sessionDisplayLabel(session: Session, duplicate = 1): string {
  const base = sessionBaseLabel(session);
  const suffix = duplicate > 1 ? ` #${duplicate}` : '';
  const active = session.status === 'running' || session.status === 'waiting';
  return `${base}${suffix}${active ? ' (active)' : ''}`;
}

function lanAddress(): string {
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function diffLine(changes: FileChange[]): string {
  const files = changes.slice(0, 8).map((change) => {
    const name = change.path.length > 42 ? `…${change.path.slice(-41)}` : change.path;
    return `• ${name} +${change.added} -${change.removed}`;
  });
  if (changes.length > 8) files.push(`• …and ${changes.length - 8} more`);
  return files.join('\n');
}

export class RemoteBridge {
  private bot: Bot | null = null;
  private token = '';
  private botUsername = '';
  private bindings = new Map<string, Binding>();
  private codes = new Map<string, string>();
  private chatToSession = new Map<number, string>();
  private qrCache = new Map<string, string>();
  private starting = false;

  constructor(
    private readonly store: Store,
    private readonly runner: SessionManager,
    private readonly hooks: BridgeHooks,
  ) {}

  /** True once grammY is actually polling, not merely when a key is stored. */
  get online(): boolean {
    return Boolean(this.bot);
  }

  // -------------------------------------------------------------------------
  // Bot lifecycle
  // -------------------------------------------------------------------------

  async start(): Promise<void> {
    if (this.starting) return;
    // Sessions flagged remote in SQLite survive a daemon restart; give every one
    // of them a code again so links, the mobile view and Telegram keep working.
    this.rehydrateBindings();
    const settings = this.store.getSettings();
    const token = settings.telegramToken.trim();

    if (!token) {
      this.hooks.emitAll({
        t: 'toast',
        level: 'info',
        message: 'Telegram token is not set — remote control is limited to the mobile web view.',
      });
      return;
    }

    if (this.bot && this.token === token) return;

    this.starting = true;
    try {
      await this.stop();
      this.token = token;

      const bot = new Bot(token);
      this.install(bot);

      const me = await bot.api.getMe();
      this.botUsername = me.username ?? '';
      this.bot = bot;

      void bot
        .start({
          drop_pending_updates: true,
          onStart: (info) => {
            console.log(`[remote] @${info.username} polling`);
            this.hooks.emitAll({
              t: 'toast',
              level: 'info',
              message: `Telegram bridge online as @${info.username}`,
            });
          },
        })
        .catch((error: unknown) => {
          const message = describeError(error);
          if (/409|Conflict/i.test(message)) {
            this.hooks.emitAll({
              t: 'toast',
              level: 'error',
              message: 'Telegram token is already used by another running bot (409 Conflict).',
            });
          } else {
            this.hooks.emitAll({
              t: 'toast',
              level: 'error',
              message: `Telegram bridge stopped: ${message}`,
            });
          }
          this.bot = null;
        });
    } catch (error) {
      this.bot = null;
      this.hooks.emitAll({
        t: 'toast',
        level: 'error',
        message: `Telegram bridge failed to start: ${describeError(error)}`,
      });
    } finally {
      this.starting = false;
    }
  }

  async stop(): Promise<void> {
    const bot = this.bot;
    this.bot = null;
    if (!bot) return;
    try {
      await bot.stop();
    } catch {
      /* already stopped */
    }
  }

  async reload(): Promise<void> {
    this.token = '';
    await this.stop();
    await this.start();
    for (const sessionId of this.bindings.keys()) {
      this.hooks.emit(sessionId, {
        t: 'remote',
        sessionId,
        remote: await this.state(sessionId),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Per-session state
  // -------------------------------------------------------------------------

  async state(sessionId: string): Promise<RemoteState> {
    const session = this.store.getSession(sessionId);
    const on = Boolean(session?.remote);
    if (!on) return { on: false, bound: false };

    const binding = this.bindings.get(sessionId);
    const settings = this.store.getSettings();
    const mobileLink = `${this.baseUrl()}/m?token=${encodeURIComponent(settings.remoteToken)}&session=${sessionId}`;
    const telegramLink =
      binding && this.botUsername
        ? `https://t.me/${this.botUsername}?start=${binding.code}`
        : undefined;

    return {
      on: true,
      bound: Boolean(binding?.chatId),
      code: binding?.code,
      telegramLink,
      mobileLink,
      qr: binding ? await this.qrFor(mobileLink) : undefined,
      botUsername: this.botUsername || undefined,
    };
  }

  async enable(sessionId: string): Promise<RemoteState> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error('Session not found');

    this.store.updateSession(sessionId, { remote: true });

    let binding = this.bindings.get(sessionId);
    if (!binding) {
      binding = {
        sessionId,
        code: this.newCode(),
        activeTurn: null,
      };
      this.bindings.set(sessionId, binding);
      this.codes.set(binding.code, sessionId);
    }

    if (!this.bot) void this.start();
    return this.state(sessionId);
  }

  async disable(sessionId: string): Promise<RemoteState> {
    const binding = this.bindings.get(sessionId);
    if (binding) {
      binding.activeTurn = null;
      this.codes.delete(binding.code);
      this.bindings.delete(sessionId);
      for (const [chatId, bound] of this.chatToSession) {
        if (bound === sessionId) this.chatToSession.delete(chatId);
      }
    }
    this.store.updateSession(sessionId, { remote: false });
    return this.state(sessionId);
  }

  /**
   * Strict turn lock.
   *
   * Telegram only hears about a turn that an explicit user prompt opened. Raw
   * `chunk` events (TUI redraws, spinners, status-bar repaints) and idle
   * chatter are ignored completely while `activeTurn` is null.
   */
  onEvent(sessionId: string, event: ServerEvent): void {
    const binding = this.bindings.get(sessionId);
    if (!binding || !binding.chatId) return;

    if (event.t === 'message' && event.message.role === 'user') {
      void this.startTurn(binding, event.message.content);
      return;
    }

    if (event.t === 'chunk') {
      this.queueStream(binding);
      return;
    }

    if (event.t === 'status') {
      if (event.status === 'waiting' && binding.activeTurn) {
        binding.activeTurn.waiting = true;
        binding.activeTurn.waitingPrompt = event.prompt;
        void this.showApproval(binding);
      } else if (event.status === 'idle' && binding.activeTurn) {
        void this.finalizeTurn(binding);
      }
      return;
    }

    // assistant message / toast: intentionally silent.
  }

  // -------------------------------------------------------------------------
  // Telegram plumbing
  // -------------------------------------------------------------------------

  private install(bot: Bot): void {
    bot.catch((error) => {
      const code = (error.error as { error_code?: number }).error_code;
      if (code === 429) return; // handled by the API transformer below
      console.error('[remote] handler error', error.error);
    });

    // Telegram rate limits are normal during a fast file burst: honour the
    // server's retry_after instead of dropping the update.
    bot.api.config.use(async (prev, method, payload, signal) => {
      try {
        return await prev(method, payload, signal);
      } catch (error) {
        const err = error as { error_code?: number; parameters?: { retry_after?: number } };
        if (err.error_code !== 429) throw error;
        const waitMs = Math.min(Math.max(telegramRetryAfter(error) ?? 1, 1), 60) * 1000;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        return await prev(method, payload, signal);
      }
    });

    bot.use(async (ctx, next) => {
      if (ctx.chat?.type !== 'private') return;
      const allowed = this.store.getSettings().allowedUserId.trim();
      const from = ctx.from?.id ? String(ctx.from.id) : '';

      if (!allowed) {
        await ctx.reply(
          'ALLOWED_USER_ID is not configured on the desktop app. Set it in Settings, then try again.',
        );
        return;
      }
      // Unauthorized users are dropped silently.
      if (from !== allowed) return;
      await next();
    });

    bot.command('start', (ctx) => this.handleStart(ctx));
    bot.command('bind', (ctx) => this.handleStart(ctx));
    bot.command('sessions', (ctx) => this.handleSessions(ctx));
    bot.command('status', (ctx) => this.handleStatus(ctx));
    bot.command('diff', (ctx) => this.handleDiff(ctx));
    bot.command('stop', (ctx) => this.handleStop(ctx));
    bot.command('unbind', (ctx) => this.handleUnbind(ctx));
    bot.command('mobile', (ctx) => this.handleMobile(ctx));
    bot.command('m', (ctx) => this.handleMobile(ctx));
    bot.command('qr', (ctx) => this.handleQr(ctx));
    bot.command('queue', (ctx) => this.handleQueue(ctx));
    bot.command('clearqueue', (ctx) => this.handleClearQueue(ctx));
    bot.command('help', (ctx) => this.handleHelp(ctx));

    bot.on('callback_query:data', (ctx) => this.handleCallback(ctx));
    bot.on('message:text', (ctx) => this.handleText(ctx));
    bot.on(
      ['message:photo', 'message:document', 'message:audio', 'message:voice', 'message:video'],
      (ctx) => this.handleMedia(ctx),
    );
  }

  private baseUrl(): string {
    const port = Number(process.env.HFCODE_PORT || process.env.PORT || 8787);
    return `http://${lanAddress()}:${port}`;
  }

  private newCode(): string {
    let code = '';
    do {
      code = randomBytes(3).toString('hex');
    } while (this.codes.has(code));
    return code;
  }

  /**
   * Re-create bindings for sessions that were bound before the last restart.
   * Chat ids are not persisted (Telegram re-binds with /start <code>), but the
   * code, the mobile link and the QR come back without user action.
   */
  private rehydrateBindings(): void {
    let restored = 0;
    for (const session of this.store.listSessions()) {
      if (!session.remote || this.bindings.has(session.id)) continue;
      const binding: Binding = {
        sessionId: session.id,
        code: this.newCode(),
        activeTurn: null,
      };
      this.bindings.set(session.id, binding);
      this.codes.set(binding.code, session.id);
      restored += 1;
    }
    if (restored > 0) {
      console.log(`[remote] restored ${restored} remote session binding(s) from disk`);
    }
  }

  private async qrFor(link: string): Promise<string | undefined> {
    const cached = this.qrCache.get(link);
    if (cached) return cached;
    try {
      const dataUrl = await QRCode.toDataURL(link, {
        margin: 1,
        width: 360,
        color: { dark: '#181818', light: '#ffffff' },
      });
      this.qrCache.set(link, dataUrl);
      return dataUrl;
    } catch {
      return undefined;
    }
  }

  private helpText(): string {
    return [
      'HFCode remote control',
      '',
      '/sessions — list sessions with remote control on',
      '/start <code> — bind this chat to a session',
      '/status — what this chat is attached to',
      '/diff — current git diff of the session folder',
      '/mobile — mobile web link',
      '/qr — QR code for the mobile view',
      '/stop — interrupt the running agent',
      '/unbind — detach this chat',
      '',
      'Any plain message is forwarded to the bound agent.',
    ].join('\n');
  }

  private async handleHelp(ctx: Context): Promise<void> {
    await ctx.reply(this.helpText());
  }

  private async handleStart(ctx: Context): Promise<void> {
    const code = String(ctx.match ?? '').trim().toLowerCase();
    if (!code) {
      await ctx.reply(this.helpText());
      return;
    }

    const sessionId = this.codes.get(code);
    if (!sessionId) {
      await ctx.reply(
        'That code is not active. Turn on Remote Control in the desktop app and use the code shown there.',
      );
      return;
    }

    const session = this.store.getSession(sessionId);
    if (!session || !session.remote) {
      await ctx.reply('Remote control is off for that session.');
      return;
    }

    const chatId = ctx.chat?.id;
    if (!chatId) return;

    const previous = this.chatToSession.get(chatId);
    if (previous && previous !== sessionId) {
      const old = this.bindings.get(previous);
      if (old) old.chatId = undefined;
    }

    this.chatToSession.set(chatId, sessionId);
    const binding = this.bindings.get(sessionId);
    if (binding) {
      binding.chatId = chatId;
      binding.activeTurn = null;
    }

    await ctx.reply(
      `✅ Bound to ${sessionDisplayLabel(session)}\n${session.workspacePath}\n\nSend a message to prompt the agent.`,
    );

    this.hooks.emit(sessionId, {
      t: 'remote',
      sessionId,
      remote: await this.state(sessionId),
    });
  }

  private async handleSessions(ctx: Context): Promise<void> {
    const sessions = this.store
      .listSessions()
      .filter((session) => session.remote)
      .slice(0, 12);

    if (sessions.length === 0) {
      await ctx.reply('No session has Remote Control turned on yet.');
      return;
    }

    const keyboard = new InlineKeyboard();
    const counts = new Map<string, number>();
    const lines = sessions.map((session) => {
      const binding = this.bindings.get(session.id);
      const base = sessionBaseLabel(session);
      const count = (counts.get(base) ?? 0) + 1;
      counts.set(base, count);
      const label = sessionDisplayLabel(session, count);
      if (binding) keyboard.text(label.slice(0, 40), `bind:${binding.code}`).row();
      return `• ${label}`;
    });

    await ctx.reply(
      `Sessions with remote control:\n\n${lines.join('\n')}\n\nTap a session to bind.`,
      { reply_markup: keyboard },
    );
  }

  private async handleStatus(ctx: Context): Promise<void> {
    const chatId = ctx.chat?.id;
    const sessionId = chatId ? this.chatToSession.get(chatId) : undefined;
    if (!sessionId) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    const session = this.store.getSession(sessionId);
    if (!session) {
      await ctx.reply('The bound session no longer exists.');
      return;
    }
    const git = await readGitInfo(session.workspacePath);
    await ctx.reply(
      [
        `Session: ${sessionDisplayLabel(session)}`,
        `Agent: ${session.agentId} · ${session.model}`,
        `Folder: ${session.workspacePath}`,
        `Status: ${session.status}`,
        git.isRepo ? `Git: ${git.branch} · +${git.added} -${git.removed}` : 'Git: not a repository',
      ].join('\n'),
    );
  }

  private async handleDiff(ctx: Context): Promise<void> {
    const session = this.currentSession(ctx);
    if (!session) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    const diff = await readDiff(session.workspacePath);
    if (!diff.trim()) {
      await ctx.reply('No uncommitted changes.');
      return;
    }
    for (const chunk of splitMessage(diff, 3500)) {
      await ctx.reply(chunk, { link_preview_options: { is_disabled: true } });
    }
  }

  private async handleStop(ctx: Context): Promise<void> {
    const session = this.currentSession(ctx);
    if (!session) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    await this.runner.interrupt(session.id);
    await ctx.reply('⏹ Interrupt sent.');
  }

  private async handleUnbind(ctx: Context): Promise<void> {
    const chatId = ctx.chat?.id;
    if (!chatId) return;
    const sessionId = this.chatToSession.get(chatId);
    if (!sessionId) {
      await ctx.reply('Nothing to unbind.');
      return;
    }
    this.chatToSession.delete(chatId);
    const binding = this.bindings.get(sessionId);
    if (binding) {
      binding.chatId = undefined;
      binding.activeTurn = null;
    }
    await ctx.reply('Detached. Remote control is still on in the app.');
    this.hooks.emit(sessionId, {
      t: 'remote',
      sessionId,
      remote: await this.state(sessionId),
    });
  }

  private async handleMobile(ctx: Context): Promise<void> {
    const session = this.currentSession(ctx);
    if (!session) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    const state = await this.state(session.id);
    await ctx.reply(`Mobile view:\n${state.mobileLink}`, { link_preview_options: { is_disabled: true } });
  }

  private async handleQr(ctx: Context): Promise<void> {
    const session = this.currentSession(ctx);
    if (!session) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    const state = await this.state(session.id);
    if (!state.mobileLink) {
      await ctx.reply('Mobile link unavailable.');
      return;
    }
    try {
      const buffer = await QRCode.toBuffer(state.mobileLink, { width: 512, margin: 2 });
      await ctx.replyWithPhoto(new InputFile(buffer, 'hfcode-mobile.png'), {
        caption: state.mobileLink,
      });
    } catch (error) {
      await ctx.reply(`Could not render QR: ${describeError(error)}`);
    }
  }

  private async handleText(ctx: Context): Promise<void> {
    const chatId = ctx.chat?.id;
    const text = ctx.message?.text?.trim();
    if (!chatId || !text) return;
    if (text.startsWith('/')) return;

    const sessionId = this.chatToSession.get(chatId);
    if (!sessionId) {
      await ctx.reply('This chat is not bound. Send /sessions, then /start <code>.');
      return;
    }

    const session = this.store.getSession(sessionId);
    if (!session) {
      await ctx.reply('The bound session no longer exists.');
      return;
    }
    if (!session.remote) {
      await ctx.reply('Remote control was turned off for this session.');
      return;
    }

    void ctx.replyWithChatAction('typing').catch(() => undefined);

    try {
      const result = await this.runner.prompt(sessionId, text, { source: 'telegram' });
      if (result.queued) {
        await ctx.reply(
          `⏳ Queued (#${result.position}) — will run when ${session.agentId} finishes.`,
          {
            reply_markup: new InlineKeyboard().text(
              '🗑 Cancel',
              `queue:${sessionId}:${result.itemId}`,
            ),
          },
        );
      }
    } catch (error) {
      await ctx.reply(`Failed to prompt the agent: ${describeError(error)}`);
    }
  }

  /**
   * Telegram photo / document / audio / voice / video → local file → PTY.
   *
   * The bytes are streamed straight to disk (no full copy in RAM), then the
   * absolute path is handed to the bound agent in the same turn as the caption,
   * so OpenCode can open the file without a second message.
   */
  private async handleMedia(ctx: Context): Promise<void> {
    const message = ctx.message;
    const chatId = ctx.chat?.id;
    if (!message || !chatId) return;

    const media = mediaOf(message);
    if (!media) return;

    const sessionId = this.chatToSession.get(chatId);
    if (!sessionId) {
      await ctx.reply('This chat is not bound. Send /sessions, then /start <code>.');
      return;
    }
    const session = this.store.getSession(sessionId);
    if (!session) {
      await ctx.reply('The bound session no longer exists.');
      return;
    }
    if (!session.remote) {
      await ctx.reply('Remote control was turned off for this session.');
      return;
    }
    if (media.size && media.size > MAX_DOWNLOAD_BYTES) {
      await ctx.reply('That file is over Telegram\'s 20 MB bot download limit.');
      return;
    }

    void ctx.replyWithChatAction('typing').catch(() => undefined);

    try {
      const file = await ctx.api.getFile(media.fileId);
      if (!file.file_path) throw new Error('Telegram returned no file path');

      const token = this.store.getSettings().telegramToken;
      const response = await fetch(
        `https://api.telegram.org/file/bot${token}/${file.file_path}`,
      );
      if (!response.ok || !response.body) {
        throw new Error(`download failed with HTTP ${response.status}`);
      }

      const name = `${Date.now()}_${sanitizeName(media.name)}`;
      const dest = path.join(FILES_DIR, name);
      await pipeline(
        Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
        fs.createWriteStream(dest),
      );

      const caption = message.caption?.trim() ?? '';
      const payload = caption
        ? `${caption}\nAttached file: "${dest}"`
        : `Inspect this file: "${dest}"`;

      const result = await this.runner.prompt(sessionId, payload, {
        source: 'telegram',
        attachments: [dest],
      });

      if (result.queued) {
        await ctx.reply(
          `📎 Saved to mihircode-files/${name}\n⏳ Queued (#${result.position}) — will run when ${session.agentId} finishes.`,
          {
            reply_markup: new InlineKeyboard().text(
              '🗑 Cancel',
              `queue:${sessionId}:${result.itemId}`,
            ),
          },
        );
      } else {
        await ctx.reply(
          `📎 Saved to mihircode-files/${name} → sent to ${session.agentId}`,
        );
      }
    } catch (error) {
      await ctx.reply(`Could not receive the file: ${describeError(error)}`);
    }
  }

  private async handleQueue(ctx: Context): Promise<void> {
    const session = this.currentSession(ctx);
    if (!session) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    const queue = this.runner.getQueue(session.id);
    if (queue.length === 0) {
      await ctx.reply('The prompt queue is empty.');
      return;
    }
    const paused = this.runner.isQueuePaused(session.id);
    const lines = queue.map(
      (item, index) =>
        `${index + 1}. [${item.source === 'telegram' ? 'TG' : 'Desktop'}] ${item.text
          .replace(/\s+/g, ' ')
          .slice(0, 90)}`,
    );
    await ctx.reply(
      [`Queued (${queue.length})${paused ? ' · paused' : ''}`, '', ...lines].join('\n'),
    );
  }

  private async handleClearQueue(ctx: Context): Promise<void> {
    const session = this.currentSession(ctx);
    if (!session) {
      await ctx.reply('This chat is not bound. Use /start <code>.');
      return;
    }
    this.runner.clearQueue(session.id);
    await ctx.reply('🧹 Queue cleared.');
  }

  private async handleCallback(ctx: Context): Promise<void> {
    const data = ctx.callbackQuery?.data ?? '';
    const [kind, sessionId, action] = data.split(':');

    if (kind === 'queue' && sessionId) {
      const removed = this.runner.removeQueued(sessionId, action ?? '');
      await ctx.answerCallbackQuery({
        text: removed ? 'Removed from queue' : 'Already gone',
      });
      try {
        await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
      } catch {
        /* message too old */
      }
      if (removed) await ctx.reply('🗑 Queued prompt removed.');
      return;
    }

    if (kind === 'bind' && sessionId) {
      await ctx.answerCallbackQuery();
      const target = this.codes.get(sessionId);
      if (!target) {
        await ctx.reply('That session is no longer available.');
        return;
      }
      const session = this.store.getSession(target);
      if (!session) return;
      const chatId = ctx.chat?.id;
      if (!chatId) return;
      this.chatToSession.set(chatId, target);
      const binding = this.bindings.get(target);
      if (binding) {
        binding.chatId = chatId;
        binding.activeTurn = null;
      }
      await ctx.reply(`✅ Bound to ${sessionDisplayLabel(session)}.`);
      this.hooks.emit(target, { t: 'remote', sessionId: target, remote: await this.state(target) });
      return;
    }

    if (kind !== 'ap' || !sessionId) {
      await ctx.answerCallbackQuery();
      return;
    }

    const approve = action === 'y';
    const binding = this.bindings.get(sessionId);
    if (binding?.activeTurn) {
      binding.activeTurn.waiting = false;
      binding.activeTurn.waitingPrompt = undefined;
    }

    await ctx.answerCallbackQuery({ text: approve ? 'Approved' : 'Denied' });
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch {
      /* message may be too old to edit */
    }

    try {
      this.runner.write(sessionId, `${approve ? 'y' : 'n'}\r`);
      await ctx.reply(approve ? '✅ Approved — continuing.' : '❌ Denied.');
    } catch (error) {
      await ctx.reply(`Could not answer the prompt: ${describeError(error)}`);
    }
  }

  private currentSession(ctx: Context): Session | undefined {
    const chatId = ctx.chat?.id;
    if (!chatId) return undefined;
    const sessionId = this.chatToSession.get(chatId);
    if (!sessionId) return undefined;
    return this.store.getSession(sessionId);
  }

  // -------------------------------------------------------------------------
  // Outbound
  // -------------------------------------------------------------------------

  private keyboardFor(binding: Binding): InlineKeyboard | undefined {
    if (!binding.activeTurn?.waiting) return undefined;
    return new InlineKeyboard()
      .text('✅ Approve', `ap:${binding.sessionId}:y`)
      .text('❌ Deny', `ap:${binding.sessionId}:n`);
  }

  /** Open a turn with exactly one placeholder message. */
  private async startTurn(binding: Binding, promptText: string): Promise<void> {
    const bot = this.bot;
    const chatId = binding.chatId;
    if (!bot || !chatId) return;

    if (binding.activeTurn) {
      // A newer prompt supersedes the previous one; keep editing the same card.
      binding.activeTurn.promptText = promptText;
      binding.activeTurn.startedAt = Date.now();
      binding.activeTurn.waiting = false;
      binding.activeTurn.waitingPrompt = undefined;
      return;
    }

    binding.activeTurn = { promptText, startedAt: Date.now(), lastEditAt: Date.now() - 400 };
    try {
      const sent = await bot.api.sendMessage(chatId, '⏳ Working…', {
        link_preview_options: { is_disabled: true },
      });
      if (binding.activeTurn) binding.activeTurn.messageId = sent.message_id;
    } catch (error) {
      console.error('[remote] could not send the working placeholder', describeError(error));
    }
  }

  /** Throttle live preview edits so Telegram never sees one edit per PTY byte. */
  private queueStream(binding: Binding): void {
    const turn = binding.activeTurn;
    if (!turn || turn.waiting || !turn.messageId) return;
    const delay = Math.max(0, 1200 - (Date.now() - turn.lastEditAt), (turn.backoffUntil ?? 0) - Date.now());
    if (delay === 0) {
      void this.editStream(binding);
      return;
    }
    if (turn.streamTimer) return;
    turn.streamTimer = setTimeout(() => {
      turn.streamTimer = undefined;
      void this.editStream(binding);
    }, delay);
  }

  private async editStream(binding: Binding): Promise<void> {
    const bot = this.bot;
    const chatId = binding.chatId;
    const turn = binding.activeTurn;
    if (!bot || !chatId || !turn?.messageId || turn.waiting) return;
    if (turn.streamTimer) clearTimeout(turn.streamTimer);
    turn.streamTimer = undefined;

    const text = this.runner.previewReply(binding.sessionId, turn.promptText);
    if (!text || text === turn.lastStream) return;
    turn.lastStream = text;
    turn.lastEditAt = Date.now();

    const preview = text.length > 3800 ? `${text.slice(0, 3790)}…` : text;
    try {
      await bot.api.editMessageText(chatId, turn.messageId, preview, {
        link_preview_options: { is_disabled: true },
      });
    } catch (error) {
      const retryAfter = telegramRetryAfter(error);
      if (retryAfter !== undefined) {
        turn.backoffUntil = Date.now() + (retryAfter + 1) * 1000;
        return;
      }
      const message = describeError(error);
      if (!/message is not modified/i.test(message)) {
        console.error('[remote] could not stream edit', message);
      }
    }
  }

  private async showApproval(binding: Binding): Promise<void> {
    const bot = this.bot;
    const chatId = binding.chatId;
    const turn = binding.activeTurn;
    if (!bot || !chatId || !turn?.waiting) return;

    const text = `❓ ${(turn.waitingPrompt ?? 'Permission required').trim()}\n\nWaiting for approval.`;
    try {
      if (turn.messageId) {
        await bot.api.editMessageText(chatId, turn.messageId, text, {
          link_preview_options: { is_disabled: true },
          reply_markup: this.keyboardFor(binding),
        });
      } else {
        const sent = await bot.api.sendMessage(chatId, text, {
          link_preview_options: { is_disabled: true },
          reply_markup: this.keyboardFor(binding),
        });
        if (binding.activeTurn) binding.activeTurn.messageId = sent.message_id;
      }
    } catch (error) {
      const message = describeError(error);
      if (!/message is not modified/i.test(message)) {
        console.error('[remote] could not show approval', message);
      }
    }
  }

  /** Edit the one active message with the clean final reply, then go silent. */
  private async finalizeTurn(binding: Binding): Promise<void> {
    const bot = this.bot;
    const chatId = binding.chatId;
    const turn = binding.activeTurn;
    if (!bot || !chatId || !turn) return;

    if (turn.streamTimer) clearTimeout(turn.streamTimer);
    // Close the lock first: any late chunks must not reopen a message.
    binding.activeTurn = null;

    const reply = this.runner.finalReply(binding.sessionId, turn.promptText);
    const text =
      reply.text === '(Done — check terminal)' && turn.lastStream ? turn.lastStream : reply.text;
    const timing = reply.elapsedMs >= 5000 ? `\n⏱ ${(reply.elapsedMs / 1000).toFixed(1)}s` : '';
    const body = `${text}${timing}`;

    try {
      if (body.length > 3800) {
        const preview = `${text.slice(0, 1200).trim()}

📎 Full response attached (${text.length.toLocaleString()} chars)${timing}`;
        if (turn.messageId) {
          await bot.api.editMessageText(chatId, turn.messageId, preview, {
            link_preview_options: { is_disabled: true },
            reply_markup: { inline_keyboard: [] },
          });
        } else {
          await bot.api.sendMessage(chatId, preview, {
            link_preview_options: { is_disabled: true },
          });
        }
        await bot.api.sendDocument(
          chatId,
          new InputFile(Buffer.from(body, 'utf8'), `mihircode-reply-${Date.now()}.txt`),
          { caption: 'Full agent response' },
        );
        return;
      }

      if (turn.messageId) {
        await bot.api.editMessageText(chatId, turn.messageId, body, {
          link_preview_options: { is_disabled: true },
          reply_markup: { inline_keyboard: [] },
        });
      } else {
        await bot.api.sendMessage(chatId, body, {
          link_preview_options: { is_disabled: true },
        });
      }
    } catch (error) {
      const message = describeError(error);
      if (!/message is not modified/i.test(message)) {
        console.error('[remote] failed to send final message', message);
      }
    }
  }
}

function splitMessage(text: string, size: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const slice = rest.slice(0, size);
    const cut = Math.max(slice.lastIndexOf('\n'), 0);
    const at = cut > size * 0.6 ? cut : size;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest.trim()) chunks.push(rest);
  return chunks;
}
