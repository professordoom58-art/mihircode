/**
 * StreamFormatter
 * ---------------
 * Turns the firehose of `pty.onData` chunks into a Claude-Code-style live
 * Telegram message:
 *
 *   - ANSI/OSC stripped, carriage returns normalised, control chars removed
 *   - one message edited at most every `STREAM_FLUSH_MS` (default 1500ms)
 *   - only the last ~3500 chars are rendered (Telegram's 4096 char limit)
 *   - when a turn goes quiet for `STREAM_IDLE_MS` (3s), a new turn starts and
 *     anything over the overflow threshold is uploaded as a full .txt log
 *   - 429 / "message is not modified" / parse errors are handled, never thrown
 */

import { InputFile, type Api } from 'grammy';
import stripAnsi from 'strip-ansi';
import { PROMPT_PATTERNS } from '../config/agents.js';
import { buildControlKeyboard } from '../ui/keyboards.js';
import type { Session, SessionManager } from './sessionManager.js';

function intEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const FLUSH_MS = Math.max(500, intEnv('STREAM_FLUSH_MS', 1500));
const IDLE_MS = Math.max(500, intEnv('STREAM_IDLE_MS', 3000));
const TAIL_CHARS = Math.max(500, intEnv('STREAM_TAIL_CHARS', 3500));
const OVERFLOW_CHARS = Math.max(500, intEnv('STREAM_OVERFLOW_CHARS', 3500));
const MAX_MESSAGE_CHARS = Math.min(4000, Math.max(1000, intEnv('STREAM_MAX_CHARS', 3900)));
const MAX_TURN_CHARS = 400_000;

interface TelegramErrorInfo {
  code?: number;
  description: string;
  retryAfter?: number;
}

function parseTelegramError(error: unknown): TelegramErrorInfo {
  const candidate = error as {
    error_code?: number;
    code?: number;
    description?: string;
    message?: string;
    parameters?: { retry_after?: number };
  };

  return {
    code:
      typeof candidate?.error_code === 'number'
        ? candidate.error_code
        : typeof candidate?.code === 'number'
          ? candidate.code
          : undefined,
    description: String(candidate?.description ?? candidate?.message ?? error),
    retryAfter:
      typeof candidate?.parameters?.retry_after === 'number'
        ? candidate.parameters.retry_after
        : undefined,
  };
}

// ---------------------------------------------------------------------------
// Output cleaning
// ---------------------------------------------------------------------------

/**
 * If a chunk ends in the middle of an ANSI escape sequence, hold the tail
 * until the next chunk arrives. ConPTY splits sequences across reads often
 * enough that this visibly reduces garbage like `[32m` in the output.
 */
export function splitTrailingEscape(input: string): [body: string, carry: string] {
  const index = input.lastIndexOf('\x1b');
  if (index === -1) return [input, ''];

  const tail = input.slice(index);
  if (tail.length > 32) return [input, ''];
  if (/^\x1b\[[0-9;?<=>]*[@-~]$/.test(tail)) return [input, '']; // complete CSI
  if (/^\x1b\][\s\S]*\x07$/.test(tail)) return [input, '']; // OSC ... BEL
  if (/^\x1b\][\s\S]*\x1b\\$/.test(tail)) return [input, '']; // OSC ... ST
  if (/^\x1b[()][0-9A-Za-z]$/.test(tail)) return [input, '']; // charset select

  return [input.slice(0, index), tail];
}

/** Strip everything a terminal would not paint as text. */
export function cleanTerminalOutput(raw: string): string {
  let out = raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[P^_][\s\S]*?\x1b\\/g, '');

  out = stripAnsi(out);
  out = out.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  out = out.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  out = out.replace(/[ \t]+$/gm, '');
  out = out.replace(/\n{3,}/g, '\n\n');

  return out;
}

/** Returns the matched pattern text when the tail looks like a prompt. */
export function detectPrompt(text: string): string | undefined {
  const probe = text.slice(-1200);
  for (const pattern of PROMPT_PATTERNS) {
    const match = probe.match(pattern);
    if (match) return match[0];
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// MarkdownV2 helpers
// ---------------------------------------------------------------------------

function escapeMd(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, (char) => `\\${char}`);
}

/** Code block: inside pre/code only ` and \ need escaping in MarkdownV2. */
function codeBlock(content: string): string {
  const safe = content.replace(/\\/g, '\\\\').replace(/`/g, '\\`');
  return '```\n' + safe + '\n```';
}

function timestamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

// ---------------------------------------------------------------------------
// Formatter
// ---------------------------------------------------------------------------

export class StreamFormatter {
  private readonly api: Api;
  private readonly manager: SessionManager;
  private readonly maxBufferChars: number;

  constructor(api: Api, manager: SessionManager) {
    this.api = api;
    this.manager = manager;
    this.maxBufferChars = intEnv('MAX_BUFFER_CHARS', 1_000_000);
  }

  // -- input ---------------------------------------------------------------

  onData(session: Session, rawChunk: string): void {
    if (session.closing) return;

    const [body, carry] = splitTrailingEscape(session.carry + rawChunk);
    session.carry = carry;

    const clean = cleanTerminalOutput(body);
    if (!clean) return;

    session.turnBuffer = (session.turnBuffer + clean).slice(-MAX_TURN_CHARS);
    session.outputBuffer = (session.outputBuffer + clean).slice(-this.maxBufferChars);

    session.status = detectPrompt(session.turnBuffer) ? 'waiting_for_input' : 'running';

    this.scheduleFlush(session);
    this.scheduleIdle(session);
  }

  /** Called once when the PTY exits: push the final tail + transcript. */
  async finalize(session: Session): Promise<void> {
    this.clearTimers(session);

    const pending = session.turnBuffer;
    if (!pending.trim()) {
      session.turnBuffer = '';
      session.activeMessageId = undefined;
      session.lastRendered = '';
      return;
    }

    try {
      await this.flush(session, true);
      if (pending.length > OVERFLOW_CHARS) {
        await this.sendTranscript(session, pending);
      }
    } catch (error) {
      console.error('[stream] finalize failed:', error);
    } finally {
      session.turnBuffer = '';
      session.lastRendered = '';
      session.activeMessageId = undefined;
    }
  }

  // -- scheduling ----------------------------------------------------------

  private scheduleFlush(session: Session): void {
    if (session.closing || session.flushTimer) return;

    const wait = Math.max(0, FLUSH_MS - (Date.now() - session.lastFlushAt));
    session.flushTimer = setTimeout(() => {
      session.flushTimer = undefined;
      void this.flush(session);
    }, wait);
  }

  private scheduleRetry(session: Session, delayMs: number): void {
    if (session.flushTimer) return;
    session.flushTimer = setTimeout(() => {
      session.flushTimer = undefined;
      void this.flush(session, true);
    }, delayMs);
  }

  private scheduleIdle(session: Session): void {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      session.idleTimer = undefined;
      void this.onIdle(session);
    }, IDLE_MS);
  }

  private clearTimers(session: Session): void {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = undefined;
    }
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = undefined;
    }
  }

  // -- turn boundary -------------------------------------------------------

  private async onIdle(session: Session): Promise<void> {
    if (session.closing || !this.manager.has(session.key)) return;

    const snapshot = session.turnBuffer;
    if (!snapshot.trim()) {
      session.status = 'idle';
      return;
    }

    session.status = detectPrompt(snapshot) ? 'waiting_for_input' : 'idle';

    try {
      await this.flush(session, true);
      if (snapshot.length > OVERFLOW_CHARS) {
        await this.sendTranscript(session, snapshot);
      }
    } catch (error) {
      console.error('[stream] idle flush failed:', error);
    }

    // Only close the turn if no new output landed while we were awaiting
    // Telegram; otherwise onData has already queued the next flush.
    if (session.turnBuffer === snapshot) {
      session.turnBuffer = '';
      session.lastRendered = '';
      session.activeMessageId = undefined;
    }
  }

  // -- publishing ----------------------------------------------------------

  private async flush(session: Session, force = false): Promise<void> {
    if (session.flushing) {
      session.pendingFlush = true;
      return;
    }
    if (!force && (session.closing || !this.manager.has(session.key))) return;

    session.flushing = true;
    session.lastFlushAt = Date.now();

    try {
      const text = this.render(session);
      if (!force && text === session.lastRendered) return;

      await this.publish(session, text);
      session.lastRendered = text;
    } catch (error) {
      this.handleApiError(session, error);
    } finally {
      session.flushing = false;
      if (session.pendingFlush) {
        session.pendingFlush = false;
        this.scheduleFlush(session);
      }
    }
  }

  private async publish(session: Session, text: string): Promise<void> {
    const keyboard = buildControlKeyboard(session.key);

    if (session.activeMessageId !== undefined) {
      try {
        await this.api.editMessageText(session.chatId, session.activeMessageId, text, {
          parse_mode: 'MarkdownV2',
          reply_markup: keyboard,
          link_preview_options: { is_disabled: true },
        });
        return;
      } catch (error) {
        const info = parseTelegramError(error);

        if (info.code === 400 && /message is not modified/i.test(info.description)) {
          return;
        }
        if (
          info.code === 400 &&
          /(message to edit not found|message can't be edited|message_id_invalid)/i.test(
            info.description,
          )
        ) {
          session.activeMessageId = undefined;
        } else {
          throw error;
        }
      }
    }

    const sent = await this.api.sendMessage(session.chatId, text, {
      parse_mode: 'MarkdownV2',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
      ...(session.threadId ? { message_thread_id: session.threadId } : {}),
    });
    session.activeMessageId = sent.message_id;
  }

  private render(session: Session): string {
    const tail = session.turnBuffer.slice(-TAIL_CHARS) || '(waiting for output…)';

    if (session.plainMode) {
      return tail.slice(0, MAX_MESSAGE_CHARS);
    }

    const statusLabel =
      session.status === 'waiting_for_input'
        ? '⏳ waiting for input'
        : session.status === 'running'
          ? '⚡ running'
          : '💤 idle';

    const truncated = session.turnBuffer.length > TAIL_CHARS;
    const header =
      `${statusLabel} · ${escapeMd(session.agentName)}` + (truncated ? ' · tail' : '');

    let body = tail;
    let text = `${header}\n${codeBlock(body)}`;

    let guard = 0;
    while (text.length > MAX_MESSAGE_CHARS && body.length > 120 && guard < 40) {
      body = body.slice(-Math.max(120, Math.floor(body.length * 0.85)));
      text = `${header}\n${codeBlock(body)}`;
      guard += 1;
    }

    return text;
  }

  private async sendTranscript(session: Session, content: string): Promise<void> {
    try {
      const name = `${session.agentName}-turn-${timestamp()}.txt`;
      const file = new InputFile(Buffer.from(content, 'utf8'), name);

      await this.api.sendDocument(session.chatId, file, {
        caption: `📄 Full turn output · ${content.length.toLocaleString('en-US')} chars`,
        ...(session.threadId ? { message_thread_id: session.threadId } : {}),
      });
    } catch (error) {
      const info = parseTelegramError(error);
      if (info.code === 429 && info.retryAfter) {
        await new Promise((resolve) => setTimeout(resolve, info.retryAfter! * 1000));
        return this.sendTranscript(session, content);
      }
      console.error('[stream] transcript upload failed:', info.description);
    }
  }

  private handleApiError(session: Session, error: unknown): void {
    const info = parseTelegramError(error);

    if (info.code === 429) {
      const waitSeconds = Math.min(Math.max(info.retryAfter ?? 3, 1), 60);
      console.warn(`[stream] 429 rate limited, retrying in ${waitSeconds}s`);
      this.scheduleRetry(session, waitSeconds * 1000);
      return;
    }

    if (info.code === 400 && /message is not modified/i.test(info.description)) {
      return;
    }

    if (
      info.code === 400 &&
      /(can't parse entities|entity_text_invalid|unsupported start tag|can't find end)/i.test(
        info.description,
      )
    ) {
      console.warn('[stream] MarkdownV2 rejected, falling back to plain text');
      session.plainMode = true;
      session.lastRendered = '';
      session.activeMessageId = undefined;
      this.scheduleRetry(session, 250);
      return;
    }

    console.error('[stream] telegram error:', info.description);
  }
}
