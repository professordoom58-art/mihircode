/**
 * Session runner.
 *
 * One `Live` record per session holds the node-pty process (interactive mode)
 * or the child process (headless mode). Output is accumulated into a "turn
 * buffer", cleaned, and streamed to clients as cumulative `chunk` events; when
 * the agent goes quiet for 2.5s the turn is closed, git is diffed against the
 * snapshot taken before the turn, and an assistant message is persisted.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import treeKill from 'tree-kill';
import type { Terminal as HeadlessTerminalType } from '@xterm/headless';
import type { IPty } from 'node-pty';
import type { Store } from './db';
import { buildArgs, buildCommandLine, commandAvailable, getAgent } from './agentAdapters';
import {
  cleanOutput,
  detectPrompt,
  extractReply,
  polishForChat,
  splitTrailingEscape,
  stripShellChrome,
} from './terminal';
import { diffNumstat, readDiff, readGitInfo, readNumstat, type NumstatMap } from './gitTracker';
import { generateSessionTitle, isMeaningfulPrompt } from './titleGenerator';
import { runBackendTask, sanitizeTitle } from './backendWorker';
import {
  estimateTokens,
  type FileChange,
  type Message,
  type MessageMeta,
  type QueuedPrompt,
  type ServerEvent,
  type Session,
} from '../shared/types';

import HeadlessModule from '@xterm/headless';
import nodePtyModule from 'node-pty';

const HeadlessTerminal = (HeadlessModule as typeof import('@xterm/headless')).Terminal;
const nodePty = nodePtyModule as typeof import('node-pty');

const IDLE_MS = 2500;
const FLUSH_MS = 80;
const BOOT_MS = 1200;
const MAX_BUFFER = 600_000;
/** Rolling raw PTY output kept per session so a fresh xterm can replay it. */
const REPLAY_LIMIT = 100_000;
const MAX_RAW_META = 8000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shellCommand(): string {
  return process.env.ComSpec || 'cmd.exe';
}

export interface SessionHooks {
  /** Send an event to every client subscribed to this session. */
  emit(sessionId: string, event: ServerEvent): void;
  /** Send an event to every connected client. */
  emitAll(event: ServerEvent): void;
  /** Called after an assistant message has been persisted. */
  onAssistantMessage?(session: Session, message: Message): void;
}

type TurnEnd = 'idle' | 'exit' | 'interrupt' | 'superseded' | 'error';

interface Live {
  sessionId: string;
  term: IPty | null;
  child: ChildProcess | null;
  cols: number;
  rows: number;
  rawBuffer: string;
  /** Raw PTY output tail kept for xterm.js replay (last ~100 KB). */
  rawHistory: string;
  carry: string;
  turnOpen: boolean;
  turnStartedAt: number;
  promptEcho: string;
  sawPrompt: boolean;
  detectedPrompt?: string;
  lastEmitted: string;
  spawnedAt: number;
  before: NumstatMap;
  idleTimer: NodeJS.Timeout | null;
  flushTimer: NodeJS.Timeout | null;
  finalizing: boolean;
  /** Virtual screen that resolves cursor moves and in-place TUI repaints. */
  headless: HeadlessTerminalType;
  /** Visible screen at turn start, used when the prompt echo has scrolled away. */
  turnBaseline: string[];
  /** FIFO prompts waiting for the agent to finish its current turn. */
  queue: QueuedPrompt[];
  queuePaused: boolean;
  /** Set when the user explicitly kills the session; suppress idle overrides. */
  stopped?: boolean;
  /** Blocks a second autocompact until the context drops or 3 turns pass. */
  compactCooldown: boolean;
  compactTurns: number;
}

const COMPACT_FALLBACK =
  'Summarize our progress, key decisions, and modified files concisely so we can continue cleanly.';

export interface PromptOptions {
  source?: 'desktop' | 'telegram';
  attachments?: string[];
  force?: boolean;
}

export interface PromptResult {
  queued: boolean;
  itemId?: string;
  position?: number;
}

export class SessionManager {
  private live = new Map<string, Live>();

  constructor(
    private readonly store: Store,
    private readonly hooks: SessionHooks,
  ) {
    this.backfillTitles();
  }

  /**
   * On boot, name old "New session" rows from the user prompts already stored.
   * Manually renamed sessions are title-locked and skipped.
   */
  private backfillTitles(): void {
    for (const session of this.store.listSessions()) {
      if (session.titleLocked || session.title !== 'New session') continue;
      const prompts = this.store
        .listMessages(session.id)
        .filter((message) => message.role === 'user')
        .map((message) => message.content)
        .filter(isMeaningfulPrompt);
      this.store.updateSession(session.id, {
        title: prompts.length > 0 ? generateSessionTitle(prompts) : session.agentId,
      });
    }
  }

  /** 1st–4th meaningful prompt → 2–3 word title; never overwrites a rename. */
  private autoTitle(sessionId: string): void {
    const session = this.store.getSession(sessionId);
    if (!session || session.titleLocked) return;
    // Sessions named after their CLI tool stay that way; context is shown beside them.
    if (session.title.toLowerCase() === session.agentId.toLowerCase()) return;
    const prompts = this.store
      .listMessages(sessionId)
      .filter((message) => message.role === 'user')
      .map((message) => message.content)
      .filter(isMeaningfulPrompt);
    if (prompts.length === 0 || prompts.length > 4) return;

    const title = generateSessionTitle(prompts);
    if (title && title !== session.title) {
      const updated = this.store.updateSession(sessionId, { title });
      this.hooks.emit(sessionId, { t: 'session', session: updated });
      this.hooks.emitAll({ t: 'sessions' });
    }

    // Non-blocking polish from the background worker; the local title is
    // already visible, so a slow/failed model call changes nothing.
    void this.refineTitle(sessionId, prompts, session.workspacePath);
  }

  private async refineTitle(
    sessionId: string,
    prompts: string[],
    cwd: string,
  ): Promise<void> {
    const raw = await runBackendTask(
      this.store,
      'Summarize what this coding chat is about in 2 to 3 words max, Title Case, no quotes or punctuation:\n\n' +
        prompts.slice(0, 4).join('\n'),
      { cwd, timeoutMs: 12000 },
    );
    const title = sanitizeTitle(raw);
    if (!title) return;

    const current = this.store.getSession(sessionId);
    if (!current || current.titleLocked || current.title === title) return;
    const updated = this.store.updateSession(sessionId, { title });
    this.hooks.emit(sessionId, { t: 'session', session: updated });
    this.hooks.emitAll({ t: 'sessions' });
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  private ensureLive(sessionId: string): Live {
    const existing = this.live.get(sessionId);
    if (existing) return existing;

    const record: Live = {
      sessionId,
      term: null,
      child: null,
      cols: 120,
      rows: 32,
      rawBuffer: '',
      rawHistory: '',
      carry: '',
      turnOpen: false,
      turnStartedAt: 0,
      promptEcho: '',
      sawPrompt: false,
      lastEmitted: '',
      spawnedAt: 0,
      before: new Map(),
      idleTimer: null,
      flushTimer: null,
      finalizing: false,
      headless: new HeadlessTerminal({
        cols: 120,
        rows: 32,
        scrollback: 800,
        allowProposedApi: true,
      }),
      turnBaseline: [],
      queue: [],
      queuePaused: false,
      compactCooldown: false,
      compactTurns: 0,
    };
    this.live.set(sessionId, record);
    return record;
  }

  isBusy(sessionId: string): boolean {
    const record = this.live.get(sessionId);
    return Boolean(record?.turnOpen);
  }

  /** Boot the PTY ahead of the first prompt so the terminal drawer has output. */
  ensure(sessionId: string): void {
    const session = this.store.getSession(sessionId);
    if (!session) return;
    const record = this.ensureLive(sessionId);
    if (record.term || record.child) return;
    if (session.execMode !== 'interactive') return;
    try {
      this.spawnTerm(record, session);
    } catch (error) {
      this.hooks.emit(sessionId, {
        t: 'toast',
        level: 'error',
        message: `Could not start ${session.agentId}: ${describeError(error)}`,
      });
    }
  }

  private spawnTerm(record: Live, session: Session): IPty {
    const settings = this.store.getSettings();
    const definition = getAgent(session.agentId, settings.agentCommands, settings.customAgents);
    if (!definition) throw new Error(`Unknown agent "${session.agentId}"`);

    if (!commandAvailable(definition.command)) {
      return this.spawnInstallHint(record, session, definition);
    }

    const args = buildArgs(definition, session.model);
    const commandLine = buildCommandLine(definition, args);

    const term = nodePty.spawn(shellCommand(), ['/d', '/s', '/c', commandLine], {
      name: 'xterm-256color',
      cols: record.cols,
      rows: record.rows,
      cwd: session.workspacePath,
      env: {
        ...(process.env as Record<string, string>),
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        MIHRCODE_MCP_SERVERS: JSON.stringify(
          settings.mcpServers.filter((server) => server.enabled),
        ),
        MIHRCODE_PLUGINS: JSON.stringify(settings.customPlugins),
        ...definition.env,
      },
      useConpty: true,
    });

    record.term = term;
    record.spawnedAt = Date.now();

    term.onData((data) => this.handleChunk(record, data));
    term.onExit(() => {
      record.term = null;
      if (record.stopped) return;
      if (record.turnOpen) {
        void this.finalize(record, 'exit');
      } else {
        this.setStatus(record.sessionId, 'idle');
      }
    });

    return term;
  }

  /**
   * Missing CLI: open a small shell that prints the exact install one-liner
   * instead of a raw "'x' is not recognized" wall of text.
   */
  private spawnInstallHint(
    record: Live,
    session: Session,
    definition: NonNullable<ReturnType<typeof getAgent>>,
  ): IPty {
    const hint = definition.installHint ?? `Install ${definition.command}, then restart the session.`;
    const text = `${definition.label} is not installed.\n\nInstall with:\n  ${hint}\n`;

    const ptyOptions = {
      name: 'xterm-256color',
      cols: record.cols,
      rows: record.rows,
      cwd: session.workspacePath,
      env: {
        ...(process.env as Record<string, string>),
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
      },
      useConpty: true,
    };

    let term: IPty;
    if (process.platform === 'win32') {
      const script = text
        .split('\n')
        .map((line) => `Write-Host '${line.replace(/'/g, "''")}'`)
        .join('; ');
      term = nodePty.spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NoExit', '-Command', script], ptyOptions);
    } else {
      const encoded = Buffer.from(text, 'utf8').toString('base64');
      term = nodePty.spawn(
        'bash',
        ['-lc', `sleep 0.3; printf '%s' '${encoded}' | base64 -d; exec bash`],
        ptyOptions,
      );
    }

    record.term = term;
    record.spawnedAt = Date.now();
    term.onData((data) => this.handleChunk(record, data));
    term.onExit(() => {
      record.term = null;
      if (!record.stopped) this.setStatus(record.sessionId, 'idle');
    });
    return term;
  }

  /** Kill the agent process but keep the session record. */
  stop(sessionId: string): void {
    const record = this.live.get(sessionId);
    if (!record) return;
    this.killProcess(record);
    if (record.turnOpen) void this.finalize(record, 'interrupt');
  }

  /** Terminate the whole PTY tree but keep the session history in SQLite. */
  kill(sessionId: string): void {
    const record = this.live.get(sessionId);
    if (record) {
      record.stopped = true;
      this.dispose(sessionId);
    }
    this.setStatus(sessionId, 'stopped');
  }

  /** Remove all state for a session (used when it is deleted). */
  dispose(sessionId: string): void {
    const record = this.live.get(sessionId);
    if (!record) return;
    this.clearTimers(record);
    this.killProcess(record);
    try {
      record.headless.dispose();
    } catch {
      /* already disposed */
    }
    this.live.delete(sessionId);
  }

  disposeAll(): void {
    for (const id of [...this.live.keys()]) this.dispose(id);
  }

  private killProcess(record: Live): void {
    if (record.child) {
      const pid = record.child.pid;
      try {
        if (process.platform === 'win32' && pid) {
          treeKill(pid, 'SIGKILL', () => undefined);
        } else {
          record.child.kill();
        }
      } catch {
        /* already gone */
      }
      record.child = null;
    }
    if (record.term) {
      const term = record.term;
      record.term = null;
      const pid = term.pid;
      try {
        if (process.platform === 'win32' && pid) {
          // node-pty on Windows leaves conhost/OpenConsole children behind
          // when only the pty handle is killed, so take down the whole tree.
          treeKill(pid, 'SIGKILL', () => undefined);
        } else {
          term.kill();
        }
      } catch {
        try {
          term.kill();
        } catch {
          /* already gone */
        }
      }
    }
  }

  private clearTimers(record: Live): void {
    if (record.idleTimer) {
      clearTimeout(record.idleTimer);
      record.idleTimer = null;
    }
    if (record.flushTimer) {
      clearTimeout(record.flushTimer);
      record.flushTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  /** Send a chat prompt, or queue it when the agent is already busy. */
  async prompt(
    sessionId: string,
    rawText: string,
    options: PromptOptions = {},
  ): Promise<PromptResult> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error('Session not found');

    let text = rawText.trim();
    if (!text) return { queued: false };

    const early = this.ensureLive(sessionId);
    const busy = early.turnOpen || session.status === 'running';
    if (busy && !options.force) {
      const item = this.enqueue(sessionId, {
        text,
        source: options.source ?? 'desktop',
        attachments: options.attachments,
      });
      return { queued: true, itemId: item.id, position: early.queue.length };
    }

    const files = (options.attachments ?? []).filter(Boolean);
    if (files.length > 0) {
      const missing = files.filter((file) => !text.includes(file));
      if (missing.length > 0) {
        text = `${text}

Attached file${missing.length > 1 ? 's' : ''}: ${missing
          .map((file) => `"${file}"`)
          .join(', ')}`;
      }
    }

    const record = early;
    if (record.turnOpen) await this.finalize(record, 'superseded');

    // Captured *before* the new message is persisted, otherwise the recap
    // contains the prompt we are about to send.
    const recap = session.agentId === 'powershell' ? '' : this.recap(sessionId);

    const message = this.store.addMessage(sessionId, 'user', text);
    this.hooks.emit(sessionId, { t: 'message', sessionId, message });
    this.autoTitle(sessionId);

    record.before = await readNumstat(session.workspacePath);
    // The session may have been killed while git was reading: never revive a
    // stopped PTY by continuing this prompt.
    if (record.stopped || !this.live.has(sessionId)) return { queued: false };
    record.turnBaseline = this.renderedLines(record);
    record.rawBuffer = '';
    record.carry = '';
    record.lastEmitted = '';
    record.promptEcho = text;
    record.sawPrompt = false;
    record.detectedPrompt = undefined;
    record.turnOpen = true;
    record.turnStartedAt = Date.now();
    record.finalizing = false;

    this.setStatus(sessionId, 'running');

    if (session.execMode === 'headless') {
      this.runHeadless(record, session, text);
      return { queued: false };
    }

    let term = record.term;
    let respawned = false;
    if (!term) {
      term = this.spawnTerm(record, session);
      respawned = true;
    }

    if (respawned) {
      const wait = BOOT_MS - (Date.now() - record.spawnedAt);
      if (wait > 0) await sleep(wait);
    }

    // A fresh process has no memory of the conversation. Replay a compact
    // recap *inside* the same prompt so it is one turn, not a stray command.
    const payload = respawned && recap ? `Context from earlier in this session:\n${recap}\n\n${text}` : text;

    try {
      await this.writePrompt(record, payload);
    } catch (error) {
      await this.finalize(record, 'error', describeError(error));
    }
    return { queued: false };
  }

  // -------------------------------------------------------------------------
  // Prompt queue
  // -------------------------------------------------------------------------

  getQueue(sessionId: string): QueuedPrompt[] {
    const record = this.live.get(sessionId);
    return record ? [...record.queue] : [];
  }

  isQueuePaused(sessionId: string): boolean {
    return Boolean(this.live.get(sessionId)?.queuePaused);
  }

  enqueue(
    sessionId: string,
    input: {
      text: string;
      source?: 'desktop' | 'telegram';
      attachments?: string[];
      front?: boolean;
    },
  ): QueuedPrompt {
    const record = this.ensureLive(sessionId);
    const item: QueuedPrompt = {
      id: randomUUID(),
      text: input.text,
      source: input.source ?? 'desktop',
      attachments: input.attachments,
      createdAt: Date.now(),
    };
    if (input.front) record.queue.unshift(item);
    else record.queue.push(item);
    this.emitQueue(record);
    return item;
  }

  removeQueued(sessionId: string, itemId: string): boolean {
    const record = this.live.get(sessionId);
    if (!record) return false;
    const before = record.queue.length;
    record.queue = record.queue.filter((item) => item.id !== itemId);
    if (record.queue.length === before) return false;
    this.emitQueue(record);
    return true;
  }

  reorderQueued(sessionId: string, itemId: string, direction: 'up' | 'down'): boolean {
    const record = this.live.get(sessionId);
    if (!record) return false;
    const index = record.queue.findIndex((item) => item.id === itemId);
    if (index === -1) return false;
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= record.queue.length) return false;
    const [item] = record.queue.splice(index, 1);
    record.queue.splice(target, 0, item);
    this.emitQueue(record);
    return true;
  }

  setQueuePaused(sessionId: string, paused?: boolean): boolean {
    const record = this.ensureLive(sessionId);
    record.queuePaused = paused ?? !record.queuePaused;
    this.emitQueue(record);
    if (!record.queuePaused) void this.afterTurn(record);
    return record.queuePaused;
  }

  clearQueue(sessionId: string): void {
    const record = this.live.get(sessionId);
    if (!record) return;
    record.queue = [];
    this.emitQueue(record);
  }

  private emitQueue(record: Live): void {
    this.hooks.emit(record.sessionId, {
      t: 'queue:update',
      sessionId: record.sessionId,
      queue: [...record.queue],
      paused: record.queuePaused,
    });
  }

  /**
   * Manual compact ("Compact now"): prepend it when busy so it happens before
   * queued prompts, otherwise run it immediately.
   */
  async compactNow(sessionId: string): Promise<{ queued: boolean }> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error('Session not found');
    const command = this.compactCommandFor(session);
    if (!command) return { queued: false };
    const record = this.ensureLive(sessionId);
    if (record.turnOpen || session.status === 'running') {
      this.enqueue(sessionId, { text: command, source: 'desktop', front: true });
      return { queued: true };
    }
    await this.prompt(sessionId, command, { force: true, source: 'desktop' });
    return { queued: false };
  }

  private compactCommandFor(session: Session): string | undefined {
    if (session.agentId === 'powershell') return undefined;
    const agent = getAgent(session.agentId, this.store.getSettings().agentCommands, this.store.getSettings().customAgents);
    return agent?.compactCommand ?? COMPACT_FALLBACK;
  }

  // -------------------------------------------------------------------------
  // Queue dispatch + autocompact
  // -------------------------------------------------------------------------

  private async afterTurn(record: Live): Promise<void> {
    if (record.finalizing) return;
    const session = this.store.getSession(record.sessionId);
    if (!session) return;

    // A y/n permission prompt is a real stop: let the human answer first.
    if (session.status === 'waiting' || record.turnOpen) return;
    if (this.shouldAutoCompact(record, session)) {
      await this.runAutoCompact(record, session);
      return;
    }
    await this.dispatchNext(record);
  }

  private contextPercent(session: Session): number {
    if (!session.contextTotal) return 0;
    return (session.contextUsed / session.contextTotal) * 100;
  }

  private shouldAutoCompact(record: Live, session: Session): boolean {
    const settings = this.store.getSettings();
    if (!settings.autoCompact || session.agentId === 'powershell') return false;
    const threshold = settings.autoCompactThreshold || 95;
    const pct = this.contextPercent(session);

    if (record.compactCooldown) {
      record.compactTurns += 1;
      if (pct < threshold - 15 || record.compactTurns >= 3) {
        record.compactCooldown = false;
        record.compactTurns = 0;
      }
      return false;
    }
    return pct >= threshold;
  }

  private async runAutoCompact(record: Live, session: Session): Promise<void> {
    record.compactCooldown = true;
    record.compactTurns = 0;
    const pct = Math.round(this.contextPercent(session));
    this.hooks.emit(session.id, {
      t: 'toast',
      level: 'info',
      message: `Auto-compacting context (${pct}% used)…`,
    });

    const agent = getAgent(session.agentId, this.store.getSettings().agentCommands, this.store.getSettings().customAgents);
    try {
      if (agent?.compactCommand) {
        await this.prompt(session.id, agent.compactCommand, {
          force: true,
          source: 'desktop',
        });
        return;
      }

      // No native /compact: summarize recent context with the background worker
      // and inject that handoff as the next prompt.
      const recent = this.store
        .listMessages(session.id)
        .filter((message) => message.role !== 'system')
        .slice(-14)
        .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
        .join('\n\n');
      const summary = await runBackendTask(
        this.store,
        'Condense this coding session into a concise handoff summary: progress, decisions, open issues and modified files. Keep it under 200 words.\n\n' +
          recent,
        { cwd: session.workspacePath, timeoutMs: 12000 },
      );
      if (!summary) throw new Error('background worker returned no summary');
      await this.prompt(
        session.id,
        `Context handoff summary (auto-compacted):\n\n${summary}\n\nContinue from here.`,
        { force: true, source: 'desktop' },
      );
    } catch (error) {
      record.compactCooldown = false;
      this.hooks.emit(session.id, {
        t: 'toast',
        level: 'error',
        message: `Autocompact failed: ${describeError(error)}`,
      });
    }
  }

  private async dispatchNext(record: Live): Promise<void> {
    if (record.queuePaused || record.queue.length === 0) return;
    const session = this.store.getSession(record.sessionId);
    if (!session) return;
    if (record.turnOpen || session.status === 'waiting') return;

    const item = record.queue.shift();
    if (!item) return;
    this.emitQueue(record);

    await sleep(300);

    const attachments = item.attachments?.filter(Boolean) ?? [];
    const payload = attachments.length
      ? `${item.text}\n\nAttached file${attachments.length > 1 ? 's' : ''}: ${attachments
          .map((file) => `"${file}"`)
          .join(', ')}`
      : item.text;

    try {
      await this.prompt(session.id, payload, {
        force: true,
        source: item.source,
        attachments,
      });
    } catch (error) {
      this.hooks.emit(session.id, {
        t: 'toast',
        level: 'error',
        message: `Queued prompt failed: ${describeError(error)}`,
      });
    }
  }

  /**
   * Submit text to an interactive TUI without half-fired prompts.
   *
   * A single line is written, then `\r` lands on the next tick (30ms) because
   * Ink/Bubble-Tea renderers debounce a paste immediately followed by Enter and
   * drop the submit. Multi-line text is wrapped in a bracketed paste so its
   * newlines arrive as one block; Enter follows 50ms later.
   */
  private async writePrompt(record: Live, payload: string): Promise<void> {
    const term = record.term;
    if (!term) return;

    if (payload.includes('\n')) {
      term.write(`\x1b[200~${payload}\x1b[201~`);
      await sleep(50);
      term.write('\r');
      return;
    }

    term.write(payload);
    await sleep(30);
    term.write('\r');
  }

  /** Public PTY bridge for the Telegram file pipeline and other server callers. */
  async inject(sessionId: string, payload: string): Promise<void> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error('Session not found');
    const record = this.ensureLive(sessionId);
    if (session.execMode === 'headless') return;
    if (!record.term) {
      this.spawnTerm(record, session);
      const wait = BOOT_MS - (Date.now() - record.spawnedAt);
      if (wait > 0) await sleep(wait);
    }
    await this.writePrompt(record, payload);
  }

  /** Raw keystrokes from the xterm drawer. */
  write(sessionId: string, data: string): void {
    const session = this.store.getSession(sessionId);
    if (!session) return;
    const record = this.ensureLive(sessionId);

    if (session.execMode === 'headless') return;

    if (!record.term) {
      try {
        this.spawnTerm(record, session);
      } catch (error) {
        this.hooks.emit(sessionId, {
          t: 'toast',
          level: 'error',
          message: describeError(error),
        });
        return;
      }
      record.spawnedAt = Date.now() - BOOT_MS;
    }

    if (!record.turnOpen && /[\r\n]/.test(data)) {
      // Only an actual Enter in the terminal opens a turn; arrow keys, Tab and
      // resize repaints must never create phantom turns.
      void this.beginManualTurn(record, session);
    }

    record.term?.write(data);
  }

  private async beginManualTurn(record: Live, session: Session): Promise<void> {
    record.turnBaseline = this.renderedLines(record);
    record.rawBuffer = '';
    record.carry = '';
    record.lastEmitted = '';
    record.promptEcho = '';
    record.sawPrompt = false;
    record.detectedPrompt = undefined;
    record.turnOpen = true;
    record.turnStartedAt = Date.now();
    record.finalizing = false;
    this.setStatus(record.sessionId, 'running');
    record.before = await readNumstat(session.workspacePath);
  }

  /** Raw history for a newly attached xterm.js (empty when nothing spawned yet). */
  replay(sessionId: string): string {
    return this.live.get(sessionId)?.rawHistory ?? '';
  }

  info(sessionId: string): { pid: number | null; cols: number; rows: number; alive: boolean } | null {
    const record = this.live.get(sessionId);
    if (!record) return null;
    return {
      pid: record.term?.pid ?? record.child?.pid ?? null,
      cols: record.cols,
      rows: record.rows,
      alive: Boolean(record.term || record.child),
    };
  }

  /** Kill and respawn the agent in the same session with a cleared scrollback. */
  restart(sessionId: string): boolean {
    const session = this.store.getSession(sessionId);
    if (!session) return false;
    this.dispose(sessionId);
    const record = this.ensureLive(sessionId);
    this.setStatus(sessionId, 'idle');
    if (session.execMode === 'interactive') {
      try {
        this.spawnTerm(record, session);
      } catch (error) {
        this.hooks.emit(sessionId, {
          t: 'toast',
          level: 'error',
          message: `Could not restart ${session.agentId}: ${describeError(error)}`,
        });
        return false;
      }
    }
    return true;
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const record = this.live.get(sessionId);
    if (!record) return;
    record.cols = Math.max(20, Math.min(400, Math.floor(cols)));
    record.rows = Math.max(8, Math.min(200, Math.floor(rows)));
    try {
      record.term?.resize(record.cols, record.rows);
    } catch {
      /* pty already gone */
    }
    try {
      record.headless.resize(record.cols, record.rows);
    } catch {
      /* headless already disposed */
    }
  }

  async interrupt(sessionId: string): Promise<void> {
    const record = this.live.get(sessionId);
    if (!record) return;

    if (record.child) {
      try {
        record.child.kill();
      } catch {
        /* ignore */
      }
    }

    if (record.term) {
      try {
        record.term.write('\x03');
      } catch {
        /* ignore */
      }
      await sleep(220);
    }

    if (record.turnOpen) await this.finalize(record, 'interrupt');
    else this.setStatus(sessionId, 'idle');
  }

  // -------------------------------------------------------------------------
  // Output handling
  // -------------------------------------------------------------------------

  private handleChunk(record: Live, data: string): void {
    // Mirror first: idle TUI repaints still update the virtual screen so the
    // next reply extraction sees the true rendered state.
    try {
      record.headless.write(data);
    } catch {
      /* headless disposed */
    }

    record.rawHistory += data;
    if (record.rawHistory.length > REPLAY_LIMIT) {
      record.rawHistory = record.rawHistory.slice(-REPLAY_LIMIT);
    }

    this.hooks.emit(record.sessionId, { t: 'raw', sessionId: record.sessionId, data });

    const [body, carry] = splitTrailingEscape(record.carry + data);
    record.carry = carry;

    if (!record.turnOpen) return;

    record.rawBuffer += body;
    if (record.rawBuffer.length > MAX_BUFFER) {
      record.rawBuffer = record.rawBuffer.slice(-MAX_BUFFER);
    }

    this.scheduleFlush(record);
    this.resetIdle(record);
  }

  private scheduleFlush(record: Live): void {
    if (record.flushTimer) return;
    record.flushTimer = setTimeout(() => {
      record.flushTimer = null;
      this.flush(record);
    }, FLUSH_MS);
  }

  private resetIdle(record: Live): void {
    if (record.idleTimer) clearTimeout(record.idleTimer);
    record.idleTimer = setTimeout(() => {
      record.idleTimer = null;
      void this.finalize(record, 'idle');
    }, IDLE_MS);
  }

  private flush(record: Live): void {
    const cleaned = cleanOutput(record.rawBuffer);
    const text = this.stripEcho(record, polishForChat(cleaned));
    if (text === record.lastEmitted) return;
    record.lastEmitted = text;

    this.hooks.emit(record.sessionId, {
      t: 'chunk',
      sessionId: record.sessionId,
      text,
    });

    const rendered = this.renderedLines(record).slice(-14).join('\n');
    const prompt = detectPrompt(rendered) ?? detectPrompt(text);
    if (prompt) {
      record.sawPrompt = true;
      record.detectedPrompt = prompt;
      this.hooks.emit(record.sessionId, {
        t: 'status',
        sessionId: record.sessionId,
        status: 'waiting',
        prompt,
      });
    }
  }

  private stripEcho(record: Live, text: string): string {
    let out = text;
    const echo = record.promptEcho.trim();
    if (echo) {
      const index = out.indexOf(echo);
      if (index !== -1 && index <= 900) {
        out = out.slice(0, index) + out.slice(index + echo.length);
      }
    }
    return stripShellChrome(out);
  }

  // -------------------------------------------------------------------------
  // Headless mode
  // -------------------------------------------------------------------------

  private runHeadless(record: Live, session: Session, prompt: string): void {
    const settings = this.store.getSettings();
    const definition = getAgent(session.agentId, settings.agentCommands, settings.customAgents);
    if (!definition) {
      void this.finalize(record, 'error', `Unknown agent "${session.agentId}"`);
      return;
    }

    const context = this.recap(session.id);
    const fullPrompt = context ? `${context}\n\n---\n\n${prompt}` : prompt;
    // cmd.exe treats %, CR/LF and NUL specially; keep prompts on one safe line.
    const safePrompt = fullPrompt
      .replace(/[\r\n\0]/g, ' ')
      .replace(/%/g, ' percent ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const args = definition.headless ? definition.headless(safePrompt) : [safePrompt];
    const commandLine = buildCommandLine(definition, args);

    let child: ChildProcess;
    try {
      // Use cmd.exe explicitly so .cmd shims work without Node's shell:true.
      child = spawn(shellCommand(), ['/d', '/s', '/c', commandLine], {
        cwd: session.workspacePath,
        shell: false,
        windowsHide: true,
        env: { ...process.env, ...definition.env },
      });
    } catch (error) {
      void this.finalize(record, 'error', describeError(error));
      return;
    }

    record.child = child;

    child.stdout?.on('data', (buffer: Buffer) => this.handleChunk(record, buffer.toString('utf8')));
    child.stderr?.on('data', (buffer: Buffer) => this.handleChunk(record, buffer.toString('utf8')));

    child.on('error', (error) => {
      void this.finalize(record, 'error', describeError(error));
    });

    child.on('close', () => {
      record.child = null;
      if (record.turnOpen) void this.finalize(record, 'exit');
    });
  }

  // -------------------------------------------------------------------------
  // Turn closing
  // -------------------------------------------------------------------------

  private async finalize(record: Live, reason: TurnEnd, error?: string): Promise<void> {
    if (!record.turnOpen || record.finalizing) return;
    record.finalizing = true;
    record.turnOpen = false;
    this.clearTimers(record);

    const sessionId = record.sessionId;
    const session = this.store.getSession(sessionId);
    if (!session) {
      this.live.delete(sessionId);
      return;
    }

    try {
      this.flush(record);

      const rendered = extractReply(
        this.renderedLines(record),
        record.promptEcho,
        record.turnBaseline,
      );
      const cleanedRaw = this.stripEcho(
        record,
        polishForChat(cleanOutput(record.rawBuffer)),
      ).trim();
      const text = (rendered === '(Done — check terminal)' ? cleanedRaw : rendered).trim();
      const interrupted = reason === 'interrupt';
      const body = text || (error ? `Agent error: ${error}` : '');

      if (!body) {
        this.setStatus(sessionId, record.sawPrompt ? 'waiting' : 'idle');
        record.rawBuffer = '';
        record.lastEmitted = '';
        return;
      }

      let changes: FileChange[] = [];
      let diff: string | undefined;
      try {
        const after = await readNumstat(session.workspacePath);
        changes = diffNumstat(record.before, after);
        if (changes.length > 0) diff = await readDiff(session.workspacePath);
      } catch {
        changes = [];
      }

      const content = interrupted ? `${body}\n\n_(interrupted)_` : body;
      const meta: MessageMeta = {
        changes: changes.length > 0 ? changes : undefined,
        diff,
        raw: record.rawBuffer.slice(-MAX_RAW_META),
        durationMs: Math.max(0, Date.now() - record.turnStartedAt),
        tokens: estimateTokens(content),
        agent: session.agentId,
      };

      const message = this.store.addMessage(sessionId, 'assistant', content, meta);
      if (changes.length > 0) this.store.addArtifacts(sessionId, changes);

      const contextUsed = Math.min(
        session.contextTotal,
        session.contextUsed + estimateTokens(content) + 400,
      );

      const status = record.sawPrompt && !interrupted ? 'waiting' : 'idle';
      const updated = this.store.updateSession(sessionId, { contextUsed, status });

      this.hooks.emit(sessionId, { t: 'message', sessionId, message });
      this.hooks.emit(sessionId, { t: 'session', session: updated });
      this.hooks.emit(sessionId, {
        t: 'status',
        sessionId,
        status,
        prompt: status === 'waiting' ? record.detectedPrompt : undefined,
      });
      this.hooks.emitAll({ t: 'sessions' });

      if (session.workspacePath) {
        try {
          const git = await readGitInfo(session.workspacePath);
          this.hooks.emit(sessionId, { t: 'git', sessionId, git });
        } catch {
          /* not a repo */
        }
      }

      this.hooks.onAssistantMessage?.(updated, message);
    } catch (caught) {
      this.hooks.emit(sessionId, {
        t: 'toast',
        level: 'error',
        message: `Failed to close turn: ${describeError(caught)}`,
      });
      this.setStatus(sessionId, 'idle');
    } finally {
      record.rawBuffer = '';
      record.carry = '';
      record.lastEmitted = '';
      record.promptEcho = '';
      record.sawPrompt = false;
      record.detectedPrompt = undefined;
      record.finalizing = false;
      // Let the persisted status settle before compacting or dispatching.
      setTimeout(() => void this.afterTurn(record), 0);
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** Read the rendered screen (visible rows plus a little scrollback). */
  private renderedLines(record: Live): string[] {
    try {
      const buffer = record.headless.buffer.active;
      const start = Math.max(0, buffer.baseY - 60);
      const end = Math.min(buffer.length, buffer.baseY + record.rows);
      const lines: string[] = [];
      for (let index = start; index < end; index += 1) {
        lines.push(buffer.getLine(index)?.translateToString(true) ?? '');
      }
      return lines;
    } catch {
      return [];
    }
  }

  /** Clean reply for the just-finished turn (used by the Telegram bridge). */
  finalReply(
    sessionId: string,
    promptText?: string,
  ): { text: string; elapsedMs: number } {
    const record = this.live.get(sessionId);
    if (!record) return { text: '(Done — check terminal)', elapsedMs: 0 };
    const prompt = (promptText ?? record.promptEcho ?? '').trim();
    return {
      text: extractReply(this.renderedLines(record), prompt, record.turnBaseline),
      elapsedMs: record.turnStartedAt ? Math.max(0, Date.now() - record.turnStartedAt) : 0,
    };
  }

  /** Cleaned partial answer for live Telegram edits; null until real output exists. */
  previewReply(sessionId: string, promptText?: string): string | null {
    const record = this.live.get(sessionId);
    if (!record) return null;
    const prompt = (promptText ?? record.promptEcho ?? '').trim();
    const text = extractReply(this.renderedLines(record), prompt, record.turnBaseline);
    return text === '(Done — check terminal)' ? null : text;
  }

  private setStatus(sessionId: string, status: Session['status']): void {
    const session = this.store.getSession(sessionId);
    if (!session) return;
    if (session.status !== status) {
      this.store.updateSession(sessionId, { status });
      this.hooks.emitAll({ t: 'sessions' });
    }
    this.hooks.emit(sessionId, { t: 'status', sessionId, status });
  }

  private recap(sessionId: string): string {
    const messages = this.store.listMessages(sessionId).slice(-6);
    if (messages.length === 0) return '';

    const parts: string[] = [];
    let budget = 1800;
    for (const message of messages) {
      const label = message.role === 'user' ? 'User' : message.role === 'system' ? 'System' : 'Assistant';
      const slice = message.content.replace(/\s+/g, ' ').slice(0, Math.max(80, budget));
      parts.push(`${label}: ${slice}`);
      budget -= slice.length;
      if (budget <= 0) break;
    }
    return parts.join('\n');
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
