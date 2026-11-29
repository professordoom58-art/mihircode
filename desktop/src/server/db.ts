/**
 * SQLite persistence (better-sqlite3, synchronous, WAL).
 *
 * Stores workspaces, sessions, messages, artifacts and app settings in
 * `desktop/data/hfcode.db`. Nothing leaves the machine.
 */

import Database from 'better-sqlite3';
import { randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  type Artifact,
  type Effort,
  type ExecMode,
  type FileChange,
  type Message,
  type MessageMeta,
  type PermissionMode,
  type Session,
  type Settings,
  type Workspace,
} from '../shared/types';
import { CONTEXT_WINDOWS, contextWindowFor } from '../shared/context';

const DATA_DIR = process.env.HFCODE_DATA_DIR
  ? path.resolve(process.env.HFCODE_DATA_DIR)
  : path.join(process.cwd(), 'data');

const DB_PATH = path.join(DATA_DIR, 'hfcode.db');

function now(): number {
  return Date.now();
}

function defaultRootDir(): string {
  return process.env.HFCODE_ROOT_DIR?.trim() || path.join(os.homedir(), 'Documents');
}

interface WorkspaceRow {
  id: string;
  path: string;
  name: string;
  created_at: number;
  last_used_at: number;
}

interface SessionRow {
  id: string;
  title: string;
  workspace_id: string;
  agent_id: string;
  model: string;
  mode: string;
  effort: string;
  permission: string;
  exec_mode: string;
  remote: number;
  status: string;
  pinned: number;
  title_locked: number;
  context_used: number;
  context_total: number;
  created_at: number;
  updated_at: number;
  workspace_path?: string;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: string;
  content: string;
  meta: string | null;
  created_at: number;
}

export class Store {
  readonly db: Database.Database;
  readonly dbPath = DB_PATH;
  /** Hot copy of the settings row set; invalidated by saveSettings(). */
  private cachedSettings: Settings | null = null;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    this.db = new Database(DB_PATH);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
    this.seed();
    this.syncContextWindows();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'default',
        mode TEXT NOT NULL DEFAULT 'code',
        effort TEXT NOT NULL DEFAULT 'medium',
        permission TEXT NOT NULL DEFAULT 'ask',
        exec_mode TEXT NOT NULL DEFAULT 'interactive',
        remote INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'idle',
        pinned INTEGER NOT NULL DEFAULT 0,
        title_locked INTEGER NOT NULL DEFAULT 0,
        context_used INTEGER NOT NULL DEFAULT 0,
        context_total INTEGER NOT NULL DEFAULT 1000000,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        meta TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        added INTEGER NOT NULL DEFAULT 0,
        removed INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_artifacts_session ON artifacts(session_id, created_at);
    `);

    // Existing databases need the new column; safe to run repeatedly.
    const columns = this.db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'title_locked')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN title_locked INTEGER NOT NULL DEFAULT 0');
    }
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  getSettings(): Settings {
    if (this.cachedSettings) return this.cachedSettings;
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const map = new Map(rows.map((row) => [row.key, row.value]));

    const agentCommands = (() => {
      try {
        return JSON.parse(map.get('agentCommands') ?? '{}') as Record<string, string>;
      } catch {
        return {};
      }
    })();
    const customAgents = (() => {
      try {
        return JSON.parse(map.get('customAgents') ?? '[]') as Settings['customAgents'];
      } catch {
        return [];
      }
    })();
    const customModels = (() => {
      try {
        return JSON.parse(map.get('customModels') ?? '{}') as Record<string, string[]>;
      } catch {
        return {};
      }
    })();
    const mcpServers = (() => {
      try {
        return JSON.parse(map.get('mcpServers') ?? '[]') as Settings['mcpServers'];
      } catch {
        return [];
      }
    })();
    const customPlugins = (() => {
      try {
        return JSON.parse(map.get('customPlugins') ?? '[]') as Settings['customPlugins'];
      } catch {
        return [];
      }
    })();

    const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
    const envUser = process.env.ALLOWED_USER_ID?.trim() || '';

    const settings: Settings = {
      // Explicit non-empty environment values win over stale SQLite rows.
      telegramToken: envToken || map.get('telegramToken') || '',
      allowedUserId: envUser || map.get('allowedUserId') || '',
      rootDir: process.env.HFCODE_ROOT_DIR?.trim() || map.get('rootDir') || defaultRootDir(),
      agentCommands,
      customAgents,
      customModels,
      mcpServers,
      customPlugins,
      remoteToken: map.get('remoteToken') ?? this.ensureRemoteToken(),
      autoCompact: (map.get('autoCompact') ?? 'true') === 'true',
      autoCompactThreshold: Number(map.get('autoCompactThreshold') ?? 95) || 95,
      backendModel:
        map.get('backendModel') ?? 'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    };

    this.cachedSettings = settings;
    return settings;
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const current = this.getSettings();
    const next: Settings = { ...current, ...patch };
    const statement = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    const write = this.db.transaction(() => {
      statement.run('telegramToken', next.telegramToken);
      statement.run('allowedUserId', next.allowedUserId);
      statement.run('rootDir', next.rootDir);
      statement.run('agentCommands', JSON.stringify(next.agentCommands));
      statement.run('customAgents', JSON.stringify(next.customAgents ?? []));
      statement.run('customModels', JSON.stringify(next.customModels ?? {}));
      statement.run('mcpServers', JSON.stringify(next.mcpServers ?? []));
      statement.run('customPlugins', JSON.stringify(next.customPlugins ?? []));
      statement.run('remoteToken', next.remoteToken);
      statement.run('autoCompact', next.autoCompact ? 'true' : 'false');
      statement.run('autoCompactThreshold', String(next.autoCompactThreshold));
      if (next.backendModel) statement.run('backendModel', next.backendModel);
    });
    write();
    this.cachedSettings = next;
    return next;
  }

  private ensureRemoteToken(): string {
    const token = randomBytes(16).toString('hex');
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING')
      .run('remoteToken', token);
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('remoteToken') as
      | { value: string }
      | undefined;
    return row?.value ?? token;
  }

  // -------------------------------------------------------------------------
  // Workspaces
  // -------------------------------------------------------------------------

  listWorkspaces(): Workspace[] {
    const rows = this.db
      .prepare('SELECT * FROM workspaces ORDER BY last_used_at DESC')
      .all() as WorkspaceRow[];
    return rows.map((row) => ({
      id: row.id,
      path: row.path,
      name: row.name,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    }));
  }

  getWorkspace(id: string): Workspace | undefined {
    return this.listWorkspaces().find((workspace) => workspace.id === id);
  }

  addWorkspace(rawPath: string): Workspace {
    const resolved = path.resolve(rawPath);
    const existing = this.db
      .prepare('SELECT * FROM workspaces WHERE path = ?')
      .get(resolved) as WorkspaceRow | undefined;

    if (existing) {
      this.db.prepare('UPDATE workspaces SET last_used_at = ? WHERE id = ?').run(now(), existing.id);
      return {
        id: existing.id,
        path: existing.path,
        name: existing.name,
        createdAt: existing.created_at,
        lastUsedAt: now(),
      };
    }

    fs.mkdirSync(resolved, { recursive: true });
    const workspace: Workspace = {
      id: randomUUID(),
      path: resolved,
      name: path.basename(resolved) || resolved,
      createdAt: now(),
      lastUsedAt: now(),
    };

    this.db
      .prepare(
        'INSERT INTO workspaces (id, path, name, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(workspace.id, workspace.path, workspace.name, workspace.createdAt, workspace.lastUsedAt);

    return workspace;
  }

  touchWorkspace(id: string): void {
    this.db.prepare('UPDATE workspaces SET last_used_at = ? WHERE id = ?').run(now(), id);
  }

  /** Replace the old blanket 1M default with each agent's real window. */
  private syncContextWindows(): void {
    const update = this.db.prepare(
      'UPDATE sessions SET context_total = ? WHERE agent_id = ? AND context_total <> ?',
    );
    for (const [agentId, window] of Object.entries(CONTEXT_WINDOWS)) {
      update.run(window, agentId, window);
    }
  }

  private seed(): void {
    const count = this.db.prepare('SELECT COUNT(*) as n FROM workspaces').get() as { n: number };
    if (count.n > 0) return;

    const root = defaultRootDir();
    try {
      this.addWorkspace(root);
    } catch {
      /* root may not exist yet */
    }

    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return;
    }

    const folders = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      .slice(0, 8);

    for (const folder of folders) {
      try {
        this.addWorkspace(path.join(root, folder.name));
      } catch {
        /* ignore unreadable folders */
      }
    }
  }

  // -------------------------------------------------------------------------
  // Sessions
  // -------------------------------------------------------------------------

  private mapSession(row: SessionRow): Session {
    return {
      id: row.id,
      title: row.title,
      workspaceId: row.workspace_id,
      workspacePath: row.workspace_path ?? '',
      agentId: row.agent_id,
      model: row.model,
      mode: row.mode as Session['mode'],
      effort: row.effort as Effort,
      permission: row.permission as PermissionMode,
      execMode: row.exec_mode as ExecMode,
      remote: Boolean(row.remote),
      status: row.status as Session['status'],
      pinned: Boolean(row.pinned),
      titleLocked: Boolean(row.title_locked),
      contextUsed: row.context_used,
      contextTotal: row.context_total,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listSessions(): Session[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, w.path as workspace_path
         FROM sessions s JOIN workspaces w ON w.id = s.workspace_id
         ORDER BY s.pinned DESC, s.updated_at DESC`,
      )
      .all() as SessionRow[];
    return rows.map((row) => this.mapSession(row));
  }

  getSession(id: string): Session | undefined {
    const row = this.db
      .prepare(
        `SELECT s.*, w.path as workspace_path
         FROM sessions s JOIN workspaces w ON w.id = s.workspace_id
         WHERE s.id = ?`,
      )
      .get(id) as SessionRow | undefined;
    return row ? this.mapSession(row) : undefined;
  }

  createSession(input: {
    workspaceId: string;
    agentId: string;
    title?: string;
    model?: string;
    mode?: Session['mode'];
    effort?: Effort;
    permission?: PermissionMode;
    execMode?: ExecMode;
    contextTotal?: number;
  }): Session {
    const id = randomUUID();
    const timestamp = now();
    this.db
      .prepare(
        `INSERT INTO sessions
          (id, title, workspace_id, agent_id, model, mode, effort, permission, exec_mode,
           remote, status, pinned, context_used, context_total, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'idle', 0, 0, ?, ?, ?)`,
      )
      .run(
        id,
        input.title ?? input.agentId,
        input.workspaceId,
        input.agentId,
        input.model ?? 'default',
        input.mode ?? 'code',
        input.effort ?? 'medium',
        input.permission ?? 'ask',
        input.execMode ?? 'interactive',
        input.contextTotal ?? contextWindowFor(input.agentId),
        timestamp,
        timestamp,
      );

    this.touchWorkspace(input.workspaceId);
    const session = this.getSession(id);
    if (!session) throw new Error('Failed to create session');
    return session;
  }

  updateSession(id: string, patch: Partial<Session>): Session {
    const current = this.getSession(id);
    if (!current) throw new Error('Session not found');
    const next = { ...current, ...patch, updatedAt: now() };

    this.db
      .prepare(
        `UPDATE sessions SET
           title = ?, agent_id = ?, model = ?, mode = ?, effort = ?, permission = ?,
           exec_mode = ?, remote = ?, status = ?, pinned = ?, title_locked = ?,
           context_used = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.title,
        next.agentId,
        next.model,
        next.mode,
        next.effort,
        next.permission,
        next.execMode,
        next.remote ? 1 : 0,
        next.status,
        next.pinned ? 1 : 0,
        next.titleLocked ? 1 : 0,
        next.contextUsed,
        next.updatedAt,
        id,
      );

    return next;
  }

  deleteSession(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  listMessages(sessionId: string): Message[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as MessageRow[];

    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      role: row.role as Message['role'],
      content: row.content,
      meta: row.meta ? (JSON.parse(row.meta) as MessageMeta) : undefined,
      createdAt: row.created_at,
    }));
  }

  addMessage(sessionId: string, role: Message['role'], content: string, meta?: MessageMeta): Message {
    const message: Message = {
      id: randomUUID(),
      sessionId,
      role,
      content,
      meta,
      createdAt: now(),
    };

    this.db
      .prepare('INSERT INTO messages (id, session_id, role, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        message.id,
        sessionId,
        role,
        content,
        meta ? JSON.stringify(meta) : null,
        message.createdAt,
      );

    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(message.createdAt, sessionId);
    return message;
  }

  clearMessages(sessionId: string): void {
    this.db.prepare('DELETE FROM messages WHERE session_id = ?').run(sessionId);
  }

  // -------------------------------------------------------------------------
  // Artifacts
  // -------------------------------------------------------------------------

  listArtifacts(sessionId?: string): Artifact[] {
    const rows = sessionId
      ? (this.db
          .prepare('SELECT * FROM artifacts WHERE session_id = ? ORDER BY created_at DESC')
          .all(sessionId) as Array<{
          id: string;
          session_id: string;
          path: string;
          added: number;
          removed: number;
          created_at: number;
        }>)
      : (this.db.prepare('SELECT * FROM artifacts ORDER BY created_at DESC LIMIT 200').all() as Array<{
          id: string;
          session_id: string;
          path: string;
          added: number;
          removed: number;
          created_at: number;
        }>);

    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      path: row.path,
      added: row.added,
      removed: row.removed,
      createdAt: row.created_at,
    }));
  }

  addArtifacts(sessionId: string, changes: FileChange[]): void {
    const statement = this.db.prepare(
      'INSERT INTO artifacts (id, session_id, path, added, removed, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const timestamp = now();
    const write = this.db.transaction(() => {
      for (const change of changes) {
        statement.run(randomUUID(), sessionId, change.path, change.added, change.removed, timestamp);
      }
    });
    write();
  }

  close(): void {
    this.db.close();
  }
}
