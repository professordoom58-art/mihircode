/**
 * SessionManager
 * --------------
 * Owns every PTY (ConPTY) session. One session == one Telegram forum topic.
 *
 * Sessions are keyed by `${chatId}:${threadId}` (or `${chatId}:main` when the
 * message has no forum thread, e.g. the General topic or a private DM), so
 * two different groups can never collide on the same thread id.
 */

import '../config/env.js';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as pty from 'node-pty';
import treeKill from 'tree-kill';
import { AGENTS, type AgentDefinition } from '../config/agents.js';

export type SessionStatus = 'running' | 'waiting_for_input' | 'idle';
export type KillReason = 'user' | 'restart' | 'shutdown' | 'limit';

export interface Session {
  /** Internal map key: `${chatId}:${threadId ?? 'main'}` */
  key: string;
  /** Telegram forum topic id (falls back to the chat id). */
  id: string;
  chatId: number;
  threadId?: number;
  agentName: string;
  cwd: string;
  commandLine: string;
  ptyProcess: pty.IPty;
  pid: number;

  /** Everything ever printed (capped). Used by /log. */
  outputBuffer: string;
  /** Cleaned output for the current turn. Used for the live message + .txt. */
  turnBuffer: string;
  /** Partial ANSI sequence carried over between chunks. */
  carry: string;

  activeMessageId?: number;
  status: SessionStatus;
  createdAt: number;
  lastActivityAt: number;
  lastRendered: string;
  lastFlushAt: number;
  flushTimer?: NodeJS.Timeout;
  idleTimer?: NodeJS.Timeout;
  flushing: boolean;
  pendingFlush: boolean;
  closing: boolean;
  exitEmitted: boolean;
  plainMode: boolean;
  bytes: number;
  killReason?: KillReason;
}

export interface CreateSessionOptions {
  chatId: number;
  threadId?: number;
  agentName: string;
  cwd: string;
}

const IS_WINDOWS = process.platform === 'win32';

/**
 * Telegram's "General" topic reports `message_thread_id: 1` in some clients
 * and omits it in others. Treat both as "no thread" so a workspace never
 * splits in two, and so we never send with an invalid thread id.
 */
export function normalizeThreadId(threadId?: number): number | undefined {
  return typeof threadId === 'number' && threadId > 1 ? threadId : undefined;
}

function intEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const MAX_BUFFER_CHARS = intEnv('MAX_BUFFER_CHARS', 1_000_000);
const PTY_COLS = intEnv('PTY_COLS', 100);
const PTY_ROWS = intEnv('PTY_ROWS', 35);

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly events = new EventEmitter();
  private readonly maxSessions: number;

  constructor(maxSessions = intEnv('MAX_SESSIONS', 8)) {
    this.maxSessions = maxSessions;
    this.events.setMaxListeners(100);
  }

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  static keyFor(chatId: number, threadId?: number): string {
    const thread = normalizeThreadId(threadId);
    return thread ? `${chatId}:${thread}` : `${chatId}:main`;
  }

  has(key: string): boolean {
    return this.sessions.has(key);
  }

  get(key: string): Session | undefined {
    return this.sessions.get(key);
  }

  list(): Session[] {
    return [...this.sessions.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get size(): number {
    return this.sessions.size;
  }

  get limit(): number {
    return this.maxSessions;
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  onData(handler: (session: Session, chunk: string) => void): void {
    this.events.on('data', handler);
  }

  onSpawn(handler: (session: Session) => void): void {
    this.events.on('spawn', handler);
  }

  onExit(handler: (session: Session, exitCode: number) => void): void {
    this.events.on('exit', handler);
  }

  private emitExit(session: Session, exitCode: number): void {
    if (session.exitEmitted) return;
    session.exitEmitted = true;
    this.events.emit('exit', session, exitCode);
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  create(options: CreateSessionOptions): Session {
    const agentName = options.agentName.toLowerCase();
    const definition = AGENTS[agentName];
    if (!definition) {
      throw new Error(
        `Unknown agent "${options.agentName}". Available: ${Object.keys(AGENTS).join(', ')}`,
      );
    }

    const key = SessionManager.keyFor(options.chatId, options.threadId);
    if (this.sessions.has(key)) {
      throw new Error('A session is already running in this topic. Use /kill first.');
    }
    if (this.sessions.size >= this.maxSessions) {
      throw new Error(
        `Session limit reached (${this.maxSessions}). Run /killall or raise MAX_SESSIONS in .env.`,
      );
    }

    const cwd = path.resolve(options.cwd);
    fs.mkdirSync(cwd, { recursive: true });
    if (!fs.statSync(cwd).isDirectory()) {
      throw new Error(`Workspace path is not a directory: ${cwd}`);
    }

    const { child, commandLine } = spawnPty(definition, cwd);
    const threadId = normalizeThreadId(options.threadId);

    const session: Session = {
      key,
      id: String(threadId ?? options.chatId),
      chatId: options.chatId,
      threadId,
      agentName,
      cwd,
      commandLine,
      ptyProcess: child,
      pid: child.pid,
      outputBuffer: '',
      turnBuffer: '',
      carry: '',
      activeMessageId: undefined,
      status: 'running',
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      lastRendered: '',
      lastFlushAt: 0,
      flushing: false,
      pendingFlush: false,
      closing: false,
      exitEmitted: false,
      plainMode: false,
      bytes: 0,
    };

    child.onData((chunk: string) => {
      session.bytes += chunk.length;
      session.lastActivityAt = Date.now();
      if (session.closing) return;
      this.events.emit('data', session, chunk);
    });

    child.onExit(({ exitCode, signal }) => {
      session.closing = true;
      session.status = 'idle';
      clearSessionTimers(session);
      const code = typeof exitCode === 'number' && exitCode !== 0 ? exitCode : signal ? 130 : 0;
      this.emitExit(session, code);
    });

    this.sessions.set(key, session);
    this.events.emit('spawn', session);
    return session;
  }

  /** Write raw bytes to the PTY. Returns false when the session is gone. */
  write(session: Session, data: string): boolean {
    if (!this.sessions.has(session.key) || session.closing) return false;
    try {
      session.ptyProcess.write(data);
      session.lastActivityAt = Date.now();
      return true;
    } catch (error) {
      console.error(`[pty] write failed for ${session.key}:`, error);
      return false;
    }
  }

  async kill(key: string, reason: KillReason = 'user'): Promise<Session | undefined> {
    const session = this.sessions.get(key);
    if (!session) return undefined;

    session.closing = true;
    session.killReason = reason;
    session.status = 'idle';
    this.sessions.delete(key);
    clearSessionTimers(session);

    await killProcessTree(session);
    this.emitExit(session, 137);
    return session;
  }

  async killAll(reason: KillReason = 'user'): Promise<number> {
    const keys = [...this.sessions.keys()];
    await Promise.all(keys.map((key) => this.kill(key, reason)));
    return keys.length;
  }

  /** Drop a finished session from the map (used after an unexpected exit). */
  remove(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    clearSessionTimers(session);
    this.sessions.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Windows-aware spawning
// ---------------------------------------------------------------------------

function buildEnv(definition: AgentDefinition): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value;
  }

  // Make CLI tools believe they are attached to a real color terminal.
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.FORCE_COLOR = '1';
  env.CLICOLOR_FORCE = '1';
  env.TELEGRAM_REMOTE_AGENT = '1';
  delete env.ELECTRON_RUN_AS_NODE;

  return { ...env, ...(definition.env ?? {}) };
}

/**
 * Quote a single token for `cmd.exe`. Agent names are usually bare words, but
 * paths such as `C:\Program Files\nodejs\opencode.cmd` need quoting.
 */
function quoteForCmd(arg: string): string {
  if (arg === '') return '""';
  if (!/[\s"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function spawnPty(
  definition: AgentDefinition,
  cwd: string,
): { child: pty.IPty; commandLine: string } {
  const options: pty.IPtyForkOptions = {
    name: 'xterm-256color',
    cols: PTY_COLS,
    rows: PTY_ROWS,
    cwd,
    env: buildEnv(definition),
  };

  if (IS_WINDOWS) {
    const comspec =
      process.env.ComSpec ?? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
    const commandLine = [definition.command, ...definition.args].map(quoteForCmd).join(' ');

    // `/d` skips AutoRun scripts, `/s` strips the outer quotes of the command
    // string, `/c` runs it and exits. This is what makes global .cmd shims
    // (opencode.cmd, free-pi.cmd, ...) resolve through PATH.
    const windowsOptions: pty.IWindowsPtyForkOptions = {
      ...options,
      useConpty: process.env.PTY_USE_CONPTY !== '0',
    };

    const child = pty.spawn(comspec, ['/d', '/s', '/c', commandLine], windowsOptions);
    return { child, commandLine: `${comspec} /d /s /c ${commandLine}` };
  }

  const child = pty.spawn(definition.command, definition.args, options);
  return { child, commandLine: [definition.command, ...definition.args].join(' ') };
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

function clearSessionTimers(session: Session): void {
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = undefined;
  }
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
  }
}

/**
 * Kill the PTY and every child process it spawned.
 * On Windows `tree-kill` runs `taskkill /pid <pid> /T /F`, which is the only
 * reliable way to reap the shell + agent + any grandchildren.
 *
 * We deliberately do NOT call `ptyProcess.kill()` after a successful tree-kill:
 * node-pty's ConPTY console-list helper throws "AttachConsole failed" when the
 * shell is already gone, which spams stderr on every /kill.
 */
function killProcessTree(session: Session): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve();
    };

    const guard = setTimeout(finish, 6_000);
    guard.unref?.();

    try {
      treeKill(session.pid, 'SIGTERM', (error?: Error) => {
        if (error) {
          try {
            session.ptyProcess.kill();
          } catch {
            /* already gone */
          }
        }
        finish();
      });
    } catch {
      try {
        session.ptyProcess.kill();
      } catch {
        /* already gone */
      }
      finish();
    }
  });
}

export { MAX_BUFFER_CHARS };
