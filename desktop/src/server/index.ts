/**
 * HFCode daemon.
 *
 * Runs as a plain Node process (spawned by Electron, or `npm run server`).
 * Serves the REST API, the WebSocket event stream, the mobile page and — in
 * production — the built renderer.
 */

import './env';

import express, { type Request, type Response } from 'express';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { WebSocketServer, type WebSocket } from 'ws';
import { listOpencodeModels } from './backendWorker';

import { Store } from './db';
import { SessionManager, type SessionHooks } from './sessionManager';
import { RemoteBridge } from './remoteBridge';
import { getAgent, listAgents, commandAvailable } from './agentAdapters';
import { listSkills } from './skills';
import { readDiff, readGitInfo } from './gitTracker';
import { mobilePage } from './mobile';
import {
  contentTypeFor,
  discoverServers,
  findStaticEntry,
  liveReloadScript,
  WorkspaceWatcher,
  type PreviewTarget,
} from './preview';
import { contextWindowFor } from '../shared/context';
import type {
  Bootstrap,
  ClientEvent,
  CustomAgent,
  CustomPluginSetting,
  FileChange,
  McpServerSetting,
  Message,
  MessageMeta,
  RemoteState,
  ServerEvent,
  Session,
  Settings,
} from '../shared/types';

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

const PORT = Number(process.env.HFCODE_PORT || process.env.PORT || 8787);
const HOST = process.env.HFCODE_HOST || '0.0.0.0';

const store = new Store();

const appVersion = (() => {
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

interface Client {
  id: string;
  socket: WebSocket;
  sessionId: string | null;
  /** Session whose workspace this client wants live-reload events for. */
  previewSessionId: string | null;
  alive: boolean;
}

const clients = new Set<Client>();

function send(socket: WebSocket, event: ServerEvent): void {
  if (socket.readyState !== socket.OPEN) return;
  try {
    socket.send(JSON.stringify(event));
  } catch {
    /* socket died mid-write */
  }
}

function broadcast(sessionId: string, event: ServerEvent): void {
  for (const client of clients) {
    if (client.sessionId === sessionId) send(client.socket, event);
  }
}

function broadcastAll(event: ServerEvent): void {
  for (const client of clients) send(client.socket, event);
}

function broadcastPreview(sessionId: string, event: ServerEvent): void {
  for (const client of clients) {
    if (client.previewSessionId === sessionId || client.sessionId === sessionId) {
      send(client.socket, event);
    }
  }
}

// ---------------------------------------------------------------------------
// Live preview watchers (one per workspace root, reference counted)
// ---------------------------------------------------------------------------

interface WatcherEntry {
  watcher: WorkspaceWatcher;
  sessions: Set<string>;
}

const watcherEntries = new Map<string, WatcherEntry>();

function workspaceRootOf(sessionId: string): string | null {
  const session = store.getSession(sessionId);
  return session?.workspacePath ?? null;
}

function watchWorkspace(sessionId: string): void {
  const root = workspaceRootOf(sessionId);
  if (!root) return;
  let entry = watcherEntries.get(root);
  if (!entry) {
    const watcher = new WorkspaceWatcher(root, (files) => {
      const current = watcherEntries.get(root);
      if (!current) return;
      for (const watched of current.sessions) {
        broadcastPreview(watched, { t: 'preview:reload', sessionId: watched, files });
      }
    });
    watcher.start();
    entry = { watcher, sessions: new Set() };
    watcherEntries.set(root, entry);
  }
  entry.sessions.add(sessionId);
}

function unwatchWorkspace(sessionId: string): void {
  const root = workspaceRootOf(sessionId);
  if (!root) return;
  const entry = watcherEntries.get(root);
  if (!entry) return;
  entry.sessions.delete(sessionId);
  if (entry.sessions.size === 0) {
    entry.watcher.stop();
    watcherEntries.delete(root);
  }
}

function releasePreviewWatchers(sessionId: string | null): void {
  if (!sessionId) return;
  unwatchWorkspace(sessionId);
}

let remote: RemoteBridge | undefined;

const hooks: SessionHooks = {
  emit: (sessionId, event) => {
    broadcast(sessionId, event);
    remote?.onEvent(sessionId, event);
  },
  emitAll: (event) => broadcastAll(event),
};

const runner = new SessionManager(store, hooks);
remote = new RemoteBridge(store, runner, { emit: broadcast, emitAll: broadcastAll });

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

const CORS_ORIGINS = (port: number | string): string[] => [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
  // The mobile page is served from the LAN address, so its own origin must be
  // allowed too or /ws upgrades from a phone would be rejected.
  `http://${lanAddress()}:${port}`,
  // No 'null' (a sandboxed iframe on any website sends it) and no 'file://'
  // either: dev is localhost:5173 and the packaged window loads this daemon's
  // own http://127.0.0.1:<port> origin.
];

/** API-safe settings: auth tokens are masked, never sent to a renderer or phone. */
function maskSettings(settings: Settings): Settings {
  const mask = (value: string) => (value ? `••••••••${value.slice(-4)}` : '');
  return {
    ...settings,
    telegramToken: mask(settings.telegramToken),
    telegramTokenSet: Boolean(settings.telegramToken),
    hasTelegramToken: Boolean(settings.telegramToken),
    hasRemoteToken: Boolean(settings.remoteToken),
    remoteToken: mask(settings.remoteToken),
  };
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowed = CORS_ORIGINS(PORT);
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,x-hfcode-token');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

/** Loopback is trusted (the desktop renderer); everything else needs the token. */
function isAuthorized(req: Request): boolean {
  const ip = req.socket.remoteAddress ?? '';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (loopback) return true;
  const token = String(req.query.token ?? req.headers['x-hfcode-token'] ?? '');
  const expected = store.getSettings().remoteToken;
  return Boolean(token) && token === expected;
}

app.use('/api', (req, res, next) => {
  if (isAuthorized(req)) {
    next();
    return;
  }
  res.status(401).json({ error: 'unauthorized' });
});

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function asyncRoute(
  handler: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response) => void {
  return (req, res) => {
    handler(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (!res.headersSent) res.status(500).json({ error: message });
    });
  };
}

function addSystem(sessionId: string, content: string, meta?: MessageMeta): Message {
  const message = store.addMessage(sessionId, 'system', content, meta);
  broadcast(sessionId, { t: 'message', sessionId, message });
  return message;
}

function changesSummary(changes: FileChange[]): string {
  return changes
    .slice(0, 12)
    .map((change) => `${change.path} +${change.added} -${change.removed}`)
    .join('\n');
}

// --- health / bootstrap ----------------------------------------------------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, version: appVersion, uptime: process.uptime(), platform: process.platform });
});

app.get(
  '/api/bootstrap',
  asyncRoute(async (_req, res) => {
    const settings = store.getSettings();
    const sessions = store.listSessions();
    const remoteStates: Record<string, RemoteState> = {};
    for (const session of sessions) {
      remoteStates[session.id] = remote
        ? await remote.state(session.id)
        : { on: false, bound: false };
    }

    const payload: Bootstrap = {
      workspaces: store.listWorkspaces(),
      sessions,
      settings: maskSettings(settings),
      agents: listAgents(settings.agentCommands, settings.customAgents, settings.customModels),
      remote: remoteStates,
      version: appVersion,
      platform: process.platform,
      rootDir: settings.rootDir,
    };
    res.json(payload);
  }),
);

// --- live preview ----------------------------------------------------------

/**
 * Everything the Preview pane needs: running dev servers for this session plus
 * the static workspace entry point, ready to load in an iframe.
 */
app.get(
  '/api/preview/targets',
  asyncRoute(async (req, res) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    const session = sessionId ? store.getSession(sessionId) : undefined;
    if (!session) {
      fail(res, 404, 'session not found');
      return;
    }

    const known = typeof req.query.known === 'string' && req.query.known.trim()
      ? req.query.known.split(',').map((value) => value.trim()).filter(Boolean)
      : [];
    const transcript = runner.replay(session.id).slice(-24_000);
    // Never offer the daemon itself, nor the Vite dev server that serves this
    // very renderer when the app runs with HFCODE_DEV=1.
    const exclude = [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`];
    if (process.env.HFCODE_DEV === '1') {
      exclude.push('http://localhost:5173', 'http://127.0.0.1:5173');
    }
    const servers = await discoverServers({ text: transcript, known, exclude });

    const targets: PreviewTarget[] = [...servers];
    const entry = findStaticEntry(session.workspacePath);
    if (entry) {
      targets.push({
        url: `/p/${session.id}/${entry.split(path.sep).join('/')}`,
        source: 'static',
        label: `workspace · ${entry}`,
        live: true,
      });
    }

    res.json({ sessionId: session.id, targets, staticEntry: entry });
  }),
);

/**
 * Static workspace serving for `/p/<sessionId>/<relative path>`.
 * Relative asset URLs resolve under the same prefix, so a plain HTML project
 * previews without a build step. HTML gets the live-reload hook injected.
 */
app.get(
  '/p/:id/*',
  asyncRoute(async (req, res) => {
    // The daemon binds 0.0.0.0 for the LAN mobile page, so this route needs the
    // same gate as /api: loopback or the remote token.
    if (!isAuthorized(req)) {
      fail(res, 401, 'unauthorized');
      return;
    }

    const session = store.getSession(req.params.id!);
    if (!session) {
      fail(res, 404, 'session not found');
      return;
    }

    const root = realish(path.resolve(session.workspacePath));
    const insideRoot = (target: string): boolean => {
      const value = target.toLowerCase();
      const prefix = root.toLowerCase();
      return value === prefix || value.startsWith(prefix + path.sep);
    };

    const requested = String((req.params as Record<string, string>)[0] ?? '');
    let relative = requested;
    try {
      relative = decodeURIComponent(requested);
    } catch {
      /* keep the raw value */
    }

    let absolute = realish(path.resolve(root, relative || 'index.html'));
    if (!insideRoot(absolute)) {
      fail(res, 403, 'path is outside the workspace');
      return;
    }

    try {
      const stat = await fs.promises.stat(absolute);
      if (stat.isDirectory()) absolute = path.join(absolute, 'index.html');
    } catch {
      const entry = findStaticEntry(root);
      if (!relative || relative === 'index.html') {
        if (!entry) {
          fail(res, 404, 'no index.html in this workspace');
          return;
        }
        absolute = path.join(root, entry);
      } else {
        // A build may reference `/assets/...` absolutely; retry inside the root.
        absolute = realish(path.join(root, relative.replace(/^[\/]+/, '')));
        if (!insideRoot(absolute)) {
          fail(res, 403, 'path is outside the workspace');
          return;
        }
      }
    }

    try {
      const stat = await fs.promises.stat(absolute);
      if (!stat.isFile()) {
        fail(res, 404, 'not a file');
        return;
      }
      const type = contentTypeFor(absolute);
      if (type.startsWith('text/html')) {
        const html = await fs.promises.readFile(absolute, 'utf8');
        const script = liveReloadScript(session.id, PORT);
        const injected = html.includes('</body>')
          ? html.replace('</body>', `${script}</body>`)
          : `${html}${script}`;
        res.type('text/html; charset=utf-8').send(injected);
        return;
      }
      res.type(type);
      res.sendFile(absolute);
    } catch (error) {
      fail(res, 404, `Could not read ${relative || 'index.html'}: ${(error as Error).message}`);
    }
  }),
);

// --- filesystem explorer ---------------------------------------------------

/**
 * Resolve junctions/symlinks so a link inside a workspace cannot point the file
 * API at something outside it (e.g. a junction to C:\Users\<name>\.ssh).
 *
 * A path that does not exist yet (new file/dir) is resolved through its nearest
 * existing ancestor and the remaining segments are appended, so the prefix
 * check still compares real paths.
 */
function realish(target: string): string {
  const missing: string[] = [];
  let probe = target;
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      const real = fs.realpathSync.native(probe);
      return missing.length > 0 ? path.join(real, ...missing.reverse()) : real;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      missing.push(path.basename(probe));
      probe = parent;
    }
  }
  return target;
}

function fsRoots(): string[] {
  const roots = new Set<string>();
  const settings = store.getSettings();
  if (settings.rootDir) roots.add(realish(path.resolve(settings.rootDir)));
  for (const workspace of store.listWorkspaces()) {
    roots.add(realish(path.resolve(workspace.path)));
  }
  return [...roots];
}

function authorizeFsPath(raw: string): string | null {
  if (!raw.trim()) return null;
  const absolute = realish(path.resolve(raw.trim()));
  const normalized = absolute.toLowerCase();
  for (const root of fsRoots()) {
    const prefix = root.toLowerCase();
    if (normalized === prefix || normalized.startsWith(prefix + path.sep)) {
      return absolute;
    }
  }
  return null;
}

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.svgz', '.pdf',
  '.zip', '.gz', '.7z', '.rar', '.exe', '.dll', '.bin', '.mp4', '.mov', '.mp3',
  '.wav', '.woff', '.woff2', '.ttf', '.otf', '.db', '.sqlite',
]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

app.get(
  '/api/fs/tree',
  asyncRoute(async (req, res) => {
    const requested = typeof req.query.path === 'string' ? req.query.path : '';
    const absolute = authorizeFsPath(requested);
    if (!absolute) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    try {
      const entries = await fs.promises.readdir(absolute, { withFileTypes: true });
      const visible = entries.filter(
        (entry) => entry.name !== 'node_modules' && entry.name !== '.git',
      );
      const items = await Promise.all(
        visible.map(async (entry) => {
          const entryPath = path.join(absolute, entry.name);
          let size = 0;
          try {
            const stat = await fs.promises.stat(entryPath);
            size = stat.size;
          } catch {
            /* unreadable entry still listed */
          }
          return {
            name: entry.name,
            path: entryPath,
            dir: entry.isDirectory(),
            size,
          };
        }),
      );
      items.sort((a, b) => {
        if (a.dir !== b.dir) return a.dir ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });
      res.json({ path: absolute, entries: items });
    } catch (error) {
      fail(res, 400, `Could not read folder: ${(error as Error).message}`);
    }
  }),
);

app.get(
  '/api/fs/file',
  asyncRoute(async (req, res) => {
    const requested = typeof req.query.path === 'string' ? req.query.path : '';
    const absolute = authorizeFsPath(requested);
    if (!absolute) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    try {
      const stat = await fs.promises.stat(absolute);
      if (!stat.isFile()) {
        fail(res, 400, 'not a file');
        return;
      }
      const extension = path.extname(absolute).toLowerCase();
      if (BINARY_EXTENSIONS.has(extension)) {
        res.json({ path: absolute, size: stat.size, binary: true, tooLarge: false, content: '' });
        return;
      }
      if (stat.size > MAX_FILE_BYTES) {
        res.json({ path: absolute, size: stat.size, binary: false, tooLarge: true, content: '' });
        return;
      }
      const buffer = await fs.promises.readFile(absolute);
      const binary = buffer.includes(0);
      res.json({
        path: absolute,
        size: stat.size,
        binary,
        tooLarge: false,
        content: binary ? '' : buffer.toString('utf8'),
      });
    } catch (error) {
      fail(res, 400, `Could not read file: ${(error as Error).message}`);
    }
  }),
);

app.put(
  '/api/fs/file',
  asyncRoute(async (req, res) => {
    const body = req.body ?? {};
    const absolute = authorizeFsPath(typeof body.path === 'string' ? body.path : '');
    if (!absolute) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    if (typeof body.content !== 'string') {
      fail(res, 400, 'content is required');
      return;
    }
    if (Buffer.byteLength(body.content, 'utf8') > MAX_FILE_BYTES) {
      fail(res, 413, 'file is too large to save');
      return;
    }
    try {
      await fs.promises.writeFile(absolute, body.content, 'utf8');
      const stat = await fs.promises.stat(absolute);
      res.json({ ok: true, path: absolute, size: stat.size });
    } catch (error) {
      fail(res, 400, `Could not save file: ${(error as Error).message}`);
    }
  }),
);

app.post(
  '/api/fs/create',
  asyncRoute(async (req, res) => {
    const body = req.body ?? {};
    const absolute = authorizeFsPath(typeof body.targetPath === 'string' ? body.targetPath : '');
    if (!absolute) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    const kind = body.type === 'folder' ? 'folder' : body.type === 'file' ? 'file' : '';
    if (!kind) {
      fail(res, 400, 'type must be file or folder');
      return;
    }
    if (fs.existsSync(absolute)) {
      fail(res, 409, 'an item with that name already exists');
      return;
    }
    try {
      if (kind === 'folder') {
        await fs.promises.mkdir(absolute, { recursive: true });
      } else {
        await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
        await fs.promises.writeFile(absolute, '', { flag: 'wx' });
      }
      res.json({ ok: true, path: absolute });
    } catch (error) {
      fail(res, 400, `Could not create: ${(error as Error).message}`);
    }
  }),
);

app.post(
  '/api/fs/rename',
  asyncRoute(async (req, res) => {
    const body = req.body ?? {};
    const oldPath = authorizeFsPath(typeof body.oldPath === 'string' ? body.oldPath : '');
    const newPath = authorizeFsPath(typeof body.newPath === 'string' ? body.newPath : '');
    if (!oldPath || !newPath) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    if (oldPath === newPath) {
      res.json({ ok: true, path: newPath });
      return;
    }
    if (fs.existsSync(newPath)) {
      fail(res, 409, 'an item with that name already exists');
      return;
    }
    try {
      await fs.promises.rename(oldPath, newPath);
      res.json({ ok: true, path: newPath });
    } catch (error) {
      fail(res, 400, `Could not rename: ${(error as Error).message}`);
    }
  }),
);

app.post(
  '/api/fs/delete',
  asyncRoute(async (req, res) => {
    const absolute = authorizeFsPath(
      typeof req.body?.targetPath === 'string' ? req.body.targetPath : '',
    );
    if (!absolute) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    try {
      await fs.promises.rm(absolute, { recursive: true, force: true });
      res.json({ ok: true });
    } catch (error) {
      fail(res, 400, `Could not delete: ${(error as Error).message}`);
    }
  }),
);

async function uniqueDestination(directory: string, name: string): Promise<string> {
  const extension = path.extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  let candidate = path.join(directory, name);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    const label = counter === 1 ? ' copy' : ` copy ${counter}`;
    candidate = path.join(directory, `${stem}${label}${extension}`);
    counter += 1;
  }
  return candidate;
}

app.post(
  '/api/fs/copy',
  asyncRoute(async (req, res) => {
    const body = req.body ?? {};
    const source = authorizeFsPath(typeof body.sourcePath === 'string' ? body.sourcePath : '');
    const destDir = authorizeFsPath(typeof body.destDir === 'string' ? body.destDir : '');
    if (!source || !destDir) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    try {
      const destStat = await fs.promises.stat(destDir);
      if (!destStat.isDirectory()) {
        fail(res, 400, 'destination is not a folder');
        return;
      }
      const target = await uniqueDestination(destDir, path.basename(source));
      if (path.resolve(source) === path.resolve(target)) {
        fail(res, 400, 'source and destination are the same');
        return;
      }
      if (body.mode === 'cut') {
        await fs.promises.rename(source, target);
      } else {
        await fs.promises.cp(source, target, { recursive: true });
      }
      res.json({ ok: true, path: target });
    } catch (error) {
      fail(res, 400, `Could not paste: ${(error as Error).message}`);
    }
  }),
);

app.post(
  '/api/fs/reveal',
  asyncRoute(async (req, res) => {
    const absolute = authorizeFsPath(
      typeof req.body?.targetPath === 'string' ? req.body.targetPath : '',
    );
    if (!absolute) {
      fail(res, 403, 'path is outside the workspace roots');
      return;
    }
    if (process.platform === 'win32') {
      spawn('explorer.exe', [`/select,${absolute}`], { shell: false, detached: true }).unref();
    }
    res.json({ ok: true });
  }),
);

// --- workspaces ------------------------------------------------------------

app.get('/api/workspaces', (_req, res) => {
  res.json(store.listWorkspaces());
});

app.get('/api/agents', (_req, res) => {
  {
    const settings = store.getSettings();
    res.json(listAgents(settings.agentCommands, settings.customAgents, settings.customModels));
  }
});

app.post(
  '/api/workspaces',
  asyncRoute(async (req, res) => {
    const target = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    if (!target) {
      fail(res, 400, 'path is required');
      return;
    }
    const workspace = store.addWorkspace(target);
    broadcastAll({ t: 'workspaces' });
    res.json(workspace);
  }),
);

app.delete(
  '/api/workspaces/:id',
  asyncRoute(async (req, res) => {
    const workspace = store.getWorkspace(req.params.id!);
    if (!workspace) {
      fail(res, 404, 'workspace not found');
      return;
    }
    const sessions = store.listSessions().filter((session) => session.workspaceId === workspace.id);
    for (const session of sessions) {
      runner.dispose(session.id);
      await remote?.disable(session.id);
    }
    store.db.prepare('DELETE FROM workspaces WHERE id = ?').run(workspace.id);
    broadcastAll({ t: 'workspaces' });
    broadcastAll({ t: 'sessions' });
    res.json({ ok: true });
  }),
);

// --- sessions --------------------------------------------------------------

app.get('/api/sessions', (_req, res) => {
  res.json(store.listSessions());
});

app.post(
  '/api/sessions',
  asyncRoute(async (req, res) => {
    const body = req.body ?? {};
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : '';
    if (!store.getWorkspace(workspaceId)) {
      fail(res, 400, 'unknown workspaceId');
      return;
    }
    const agentId = typeof body.agentId === 'string' ? body.agentId : 'opencode';
    const settings = store.getSettings();
    const agent = getAgent(agentId, settings.agentCommands, settings.customAgents);
    if (!agent) {
      fail(res, 400, `unknown agent "${agentId}"`);
      return;
    }

    const requestedModel = typeof body.model === 'string' ? body.model : 'default';
    if (!/^[a-zA-Z0-9._:/-]{1,120}$/.test(requestedModel)) {
      fail(res, 400, 'invalid model identifier');
      return;
    }

    const session = store.createSession({
      workspaceId,
      agentId,
      title:
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : agent.label,
      model: requestedModel,
      mode: body.mode === 'chat' ? 'chat' : 'code',
      effort: body.effort === 'low' || body.effort === 'high' ? body.effort : 'medium',
      permission:
        body.permission === 'auto' || body.permission === 'plan' ? body.permission : 'ask',
      execMode: body.execMode === 'headless' ? 'headless' : 'interactive',
    });

    broadcastAll({ t: 'sessions' });
    res.json(session);
  }),
);

function pickSessionPatch(body: Record<string, unknown>): Partial<Session> {
  const patch: Partial<Session> = {};
  if (typeof body.title === 'string') patch.title = body.title.slice(0, 200);
  if (typeof body.agentId === 'string') {
    patch.agentId = body.agentId;
    patch.contextTotal = contextWindowFor(body.agentId);
  }
  if (typeof body.model === 'string' && /^[a-zA-Z0-9._:/-]{1,120}$/.test(body.model)) {
    patch.model = body.model;
  }
  if (body.mode === 'chat' || body.mode === 'code') patch.mode = body.mode;
  if (body.effort === 'low' || body.effort === 'medium' || body.effort === 'high') {
    patch.effort = body.effort;
  }
  if (body.permission === 'auto' || body.permission === 'ask' || body.permission === 'plan') {
    patch.permission = body.permission;
  }
  if (body.execMode === 'interactive' || body.execMode === 'headless') {
    patch.execMode = body.execMode;
  }
  if (typeof body.pinned === 'boolean') patch.pinned = body.pinned;
  return patch;
}

app.patch(
  '/api/sessions/:id',
  asyncRoute(async (req, res) => {
    const id = req.params.id!;
    if (!store.getSession(id)) {
      fail(res, 404, 'session not found');
      return;
    }
    const previous = store.getSession(id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.model === 'string' && !/^[a-zA-Z0-9._:/-]{1,120}$/.test(body.model)) {
      fail(res, 400, 'invalid model identifier');
      return;
    }
    const patch = pickSessionPatch(body);
    // A title edited by the user is authoritative: stop auto-titling forever.
    if (typeof patch.title === 'string') patch.titleLocked = true;
    const session = store.updateSession(id, patch);
    // A different CLI means a different binary: never keep the old PTY alive,
    // or its output bleeds into the new agent's session.
    if (previous && patch.agentId && patch.agentId !== previous.agentId) {
      runner.dispose(id);
    }
    broadcastAll({ t: 'sessions' });
    broadcast(id, { t: 'session', session });
    res.json(session);
  }),
);

app.delete(
  '/api/sessions/:id',
  asyncRoute(async (req, res) => {
    const id = req.params.id!;
    if (!store.getSession(id)) {
      fail(res, 404, 'session not found');
      return;
    }
    runner.dispose(id);
    await remote?.disable(id);
    store.deleteSession(id);
    broadcastAll({ t: 'sessions' });
    res.json({ ok: true });
  }),
);

app.post(
  '/api/sessions/:id/kill',
  asyncRoute(async (req, res) => {
    const id = req.params.id!;
    if (!store.getSession(id)) {
      fail(res, 404, 'session not found');
      return;
    }
    runner.kill(id);
    await remote?.disable(id);
    const session = store.getSession(id);
    broadcastAll({ t: 'sessions' });
    if (session) broadcast(id, { t: 'session', session });
    res.json({ ok: true, session });
  }),
);

app.post(
  '/api/sessions/:id/duplicate',
  asyncRoute(async (req, res) => {
    const source = store.getSession(req.params.id!);
    if (!source) {
      fail(res, 404, 'session not found');
      return;
    }
    const session = store.createSession({
      workspaceId: source.workspaceId,
      agentId: source.agentId,
      title: `${source.title} copy`.slice(0, 120),
      model: source.model,
      mode: source.mode,
      effort: source.effort,
      permission: source.permission,
      execMode: source.execMode,
    });
    broadcastAll({ t: 'sessions' });
    res.json(session);
  }),
);

app.get('/api/sessions/:id/messages', (req, res) => {
  res.json(store.listMessages(req.params.id!));
});

// --- prompting -------------------------------------------------------------

async function runSlashCommand(session: Session, text: string): Promise<boolean> {
  const [name, ...rest] = text.slice(1).split(/\s+/);
  const arg = rest.join(' ').trim();

  switch (name) {
    case 'clear': {
      store.clearMessages(session.id);
      broadcast(session.id, { t: 'cleared', sessionId: session.id });
      return true;
    }
    case 'diff': {
      const diff = await readDiff(session.workspacePath);
      addSystem(session.id, diff.trim() ? diff : 'No uncommitted changes.', { diff });
      return true;
    }
    case 'git': {
      const git = await readGitInfo(session.workspacePath);
      broadcast(session.id, { t: 'git', sessionId: session.id, git });
      if (!git.isRepo) {
        addSystem(session.id, `Not a git repository: ${session.workspacePath}`);
        return true;
      }
      const lines = [
        `branch ${git.branch}`,
        `+${git.added} -${git.removed} across ${git.files.length} file(s)`,
        git.ahead || git.behind ? `ahead ${git.ahead} · behind ${git.behind}` : '',
        '',
        changesSummary(git.files),
      ].filter(Boolean);
      addSystem(session.id, lines.join('\n'));
      return true;
    }
    case 'kill': {
      await runner.interrupt(session.id);
      return true;
    }
    case 'agent': {
      if (!arg) {
        const agentSettings = store.getSettings();
        const agents = listAgents(agentSettings.agentCommands, agentSettings.customAgents, agentSettings.customModels);
        addSystem(
          session.id,
          agents
            .map((agent) => `${agent.id} — ${agent.description}${agent.available ? '' : ' (not installed)'}`)
            .join('\n'),
        );
        return true;
      }
      if (!getAgent(arg, store.getSettings().agentCommands, store.getSettings().customAgents)) {
        addSystem(session.id, `Unknown agent "${arg}". Try /agent to list them.`);
        return true;
      }
      runner.dispose(session.id);
      const updated = store.updateSession(session.id, {
        agentId: arg,
        contextTotal: contextWindowFor(arg),
      });
      broadcastAll({ t: 'sessions' });
      broadcast(session.id, { t: 'session', session: updated });
      addSystem(session.id, `Switched agent to ${arg}.`);
      return true;
    }
    case 'effort': {
      if (arg !== 'low' && arg !== 'medium' && arg !== 'high') {
        addSystem(session.id, 'Usage: /effort low|medium|high');
        return true;
      }
      const updated = store.updateSession(session.id, { effort: arg });
      broadcast(session.id, { t: 'session', session: updated });
      broadcastAll({ t: 'sessions' });
      return true;
    }
    case 'help': {
      addSystem(
        session.id,
        [
          '/clear — clear this conversation',
          '/diff — show the uncommitted diff',
          '/git — branch and line stats',
          '/agent [id] — show or switch the CLI agent',
          '/effort low|medium|high',
          '/kill — interrupt the running agent',
          '',
          'Agent commands pass straight through (/models, /compact, …).',
          'Prefix with a second slash to force the agent: //clear, //help',
        ].join('\n'),
      );
      return true;
    }
    default:
      return false;
  }
}

app.post(
  '/api/sessions/:id/prompt',
  asyncRoute(async (req, res) => {
    const id = req.params.id!;
    const session = store.getSession(id);
    if (!session) {
      fail(res, 404, 'session not found');
      return;
    }

    const text = String(req.body?.text ?? '').trim();
    if (!text) {
      fail(res, 400, 'text is required');
      return;
    }

    const force = req.body?.force === true;
    const source: 'desktop' | 'telegram' =
      req.body?.source === 'telegram' ? 'telegram' : 'desktop';
    const attachments = Array.isArray(req.body?.attachments)
      ? (req.body.attachments as unknown[]).filter(
          (file): file is string => typeof file === 'string' && file.length > 0,
        )
      : undefined;

    // `//cmd` is the escape hatch: always hand the command to the CLI agent,
    // even when the app has a built-in with the same name (`//clear`, `//help`).
    if (text.startsWith('//')) {
      const result = await runner.prompt(id, text.slice(1), {
        source,
        attachments,
        force,
      });
      res.json({ ok: true, forwarded: true, ...result });
      return;
    }

    if (text.startsWith('/') && (await runSlashCommand(session, text))) {
      res.json({ handled: true });
      return;
    }

    const result = await runner.prompt(id, text, {
      source,
      attachments,
      force,
    });
    res.json({ ok: true, ...result });
  }),
);

// --- prompt queue ---------------------------------------------------------

app.get('/api/sessions/:id/queue', (req, res) => {
  res.json({
    queue: runner.getQueue(req.params.id!),
    paused: runner.isQueuePaused(req.params.id!),
  });
});

app.post('/api/sessions/:id/queue/:itemId/remove', (req, res) => {
  const ok = runner.removeQueued(req.params.id!, req.params.itemId!);
  res.json({ ok });
});

app.post('/api/sessions/:id/queue/reorder', (req, res) => {
  const itemId = String(req.body?.itemId ?? '');
  const direction = req.body?.direction === 'up' ? 'up' : 'down';
  const ok = runner.reorderQueued(req.params.id!, itemId, direction);
  res.json({ ok });
});

app.post('/api/sessions/:id/queue/pause', (req, res) => {
  const paused =
    typeof req.body?.paused === 'boolean' ? Boolean(req.body.paused) : undefined;
  res.json({ paused: runner.setQueuePaused(req.params.id!, paused) });
});

app.post('/api/sessions/:id/queue/clear', (req, res) => {
  runner.clearQueue(req.params.id!);
  res.json({ ok: true });
});

app.post(
  '/api/sessions/:id/compact',
  asyncRoute(async (req, res) => {
    if (!store.getSession(req.params.id!)) {
      fail(res, 404, 'session not found');
      return;
    }
    res.json(await runner.compactNow(req.params.id!));
  }),
);

app.get('/api/sessions/:id/pty', (req, res) => {
  const id = req.params.id!;
  if (!store.getSession(id)) {
    fail(res, 404, 'session not found');
    return;
  }
  res.json(runner.info(id) ?? { pid: null, cols: 120, rows: 32, alive: false });
});

app.post(
  '/api/sessions/:id/restart',
  asyncRoute(async (req, res) => {
    const id = req.params.id!;
    if (!store.getSession(id)) {
      fail(res, 404, 'session not found');
      return;
    }
    const ok = runner.restart(id);
    const session = store.getSession(id) ?? null;
    if (session) {
      broadcastAll({ t: 'sessions' });
      broadcast(id, { t: 'session', session });
      broadcast(id, { t: 'status', sessionId: id, status: session.status });
    }
    res.json({ ok });
  }),
);

app.post('/api/sessions/:id/input', (req, res) => {
  const id = req.params.id!;
  if (!store.getSession(id)) {
    fail(res, 404, 'session not found');
    return;
  }
  const data = String(req.body?.data ?? '');
  if (!data) {
    fail(res, 400, 'data is required');
    return;
  }
  runner.write(id, data);
  res.json({ ok: true });
});

app.post('/api/sessions/:id/resize', (req, res) => {
  const id = req.params.id!;
  const cols = Number(req.body?.cols ?? 0);
  const rows = Number(req.body?.rows ?? 0);
  if (!Number.isFinite(cols) || !Number.isFinite(rows)) {
    fail(res, 400, 'cols and rows are required');
    return;
  }
  runner.resize(id, cols, rows);
  res.json({ ok: true });
});

app.post(
  '/api/sessions/:id/interrupt',
  asyncRoute(async (req, res) => {
    await runner.interrupt(req.params.id!);
    res.json({ ok: true });
  }),
);

app.post('/api/sessions/:id/clear', (req, res) => {
  const id = req.params.id!;
  store.clearMessages(id);
  broadcast(id, { t: 'cleared', sessionId: id });
  res.json({ ok: true });
});

// --- git / artifacts / remote ---------------------------------------------

app.get(
  '/api/sessions/:id/git',
  asyncRoute(async (req, res) => {
    const session = store.getSession(req.params.id!);
    if (!session) {
      fail(res, 404, 'session not found');
      return;
    }
    res.json(await readGitInfo(session.workspacePath));
  }),
);

app.get(
  '/api/sessions/:id/diff',
  asyncRoute(async (req, res) => {
    const session = store.getSession(req.params.id!);
    if (!session) {
      fail(res, 404, 'session not found');
      return;
    }
    res.json({ diff: await readDiff(session.workspacePath) });
  }),
);

app.get('/api/sessions/:id/artifacts', (req, res) => {
  res.json(store.listArtifacts(req.params.id!));
});

app.get('/api/artifacts', (_req, res) => {
  res.json(store.listArtifacts());
});

app.get(
  '/api/sessions/:id/remote',
  asyncRoute(async (req, res) => {
    if (!remote) {
      res.json({ on: false, bound: false });
      return;
    }
    res.json(await remote.state(req.params.id!));
  }),
);

app.post(
  '/api/sessions/:id/remote',
  asyncRoute(async (req, res) => {
    const id = req.params.id!;
    const session = store.getSession(id);
    if (!session) {
      fail(res, 404, 'session not found');
      return;
    }
    if (!remote) {
      fail(res, 503, 'remote bridge unavailable');
      return;
    }

    const on = Boolean(req.body?.on);
    const state = on ? await remote.enable(id) : await remote.disable(id);
    broadcast(id, { t: 'remote', sessionId: id, remote: state });
    const updated = store.getSession(id);
    if (updated) broadcast(id, { t: 'session', session: updated });
    broadcastAll({ t: 'sessions' });
    res.json(state);
  }),
);

// --- search / settings / plugins ------------------------------------------

app.get('/api/search', (req, res) => {
  const query = String(req.query.q ?? '').trim();
  if (query.length < 2) {
    res.json([]);
    return;
  }
  const rows = store.db
    .prepare(
      `SELECT m.id, m.session_id, m.role, m.content, m.created_at, s.title
         FROM messages m JOIN sessions s ON s.id = m.session_id
        WHERE m.content LIKE ?
        ORDER BY m.created_at DESC
        LIMIT 60`,
    )
    .all(`%${query}%`) as Array<{
    id: string;
    session_id: string;
    role: string;
    content: string;
    created_at: number;
    title: string;
  }>;

  res.json(
    rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      role: row.role,
      title: row.title,
      createdAt: row.created_at,
      snippet: row.content.replace(/\s+/g, ' ').slice(0, 240),
    })),
  );
});

app.get('/api/settings', (_req, res) => {
  // Tokens are masked here and in bootstrap/settings broadcasts.
  res.json(maskSettings(store.getSettings()));
});

app.put(
  '/api/settings',
  asyncRoute(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: Partial<Settings> = {};

    if (typeof body.telegramToken === 'string') {
      const token = body.telegramToken.trim();
      // Blank or masked input means "keep the stored token".
      if (token && !token.startsWith('••')) {
        if (!/^\d{5,15}:[A-Za-z0-9_-]{20,}$/.test(token)) {
          fail(res, 400, 'invalid Telegram bot token format');
          return;
        }
        patch.telegramToken = token;
      }
    }
    if (body.clearTelegramToken === true) patch.telegramToken = '';
    if (typeof body.allowedUserId === 'string') {
      const userId = body.allowedUserId.trim();
      if (userId && (!/^\d+$/.test(userId) || Number(userId) <= 0)) {
        fail(res, 400, 'allowedUserId must be a positive numeric Telegram user ID');
        return;
      }
      patch.allowedUserId = userId;
    }
    if (typeof body.rootDir === 'string') patch.rootDir = body.rootDir.trim();
    if (typeof body.autoCompact === 'boolean') patch.autoCompact = body.autoCompact;
    if (typeof body.backendModel === 'string' && body.backendModel.trim()) {
      patch.backendModel = body.backendModel.trim();
    }
    if (body.autoCompactThreshold !== undefined) {
      const threshold = Number(body.autoCompactThreshold);
      if (Number.isFinite(threshold)) {
        patch.autoCompactThreshold = Math.min(99, Math.max(50, Math.round(threshold)));
      }
    }
    if (body.agentCommands && typeof body.agentCommands === 'object') {
      const commands: Record<string, string> = {};
      for (const [key, value] of Object.entries(body.agentCommands as Record<string, unknown>)) {
        if (typeof value === 'string') commands[key] = value;
      }
      patch.agentCommands = commands;
    }
    if (Array.isArray(body.customAgents)) {
      const customAgents: CustomAgent[] = [];
      for (const raw of body.customAgents) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const id = String(item.id ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
        const label = String(item.label ?? '').trim();
        const command = String(item.command ?? '').trim();
        if (!id || !label || !command) continue;
        customAgents.push({
          id: id.startsWith('custom-') ? id : `custom-${id}`,
          label,
          command,
          args: Array.isArray(item.args)
            ? item.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 12)
            : [],
          models: Array.isArray(item.models)
            ? item.models.filter((model): model is string => typeof model === 'string').slice(0, 30)
            : [],
          modelFlag: typeof item.modelFlag === 'string' ? item.modelFlag.trim() : undefined,
        });
      }
      patch.customAgents = customAgents.slice(0, 20);
    }
    if (body.customModels && typeof body.customModels === 'object') {
      const customModels: Record<string, string[]> = {};
      for (const [agentId, value] of Object.entries(body.customModels as Record<string, unknown>)) {
        if (!Array.isArray(value)) continue;
        const models = value
          .filter((model): model is string => typeof model === 'string' && model.trim().length > 0)
          .map((model) => model.trim())
          .slice(0, 40);
        if (models.length) customModels[agentId] = models;
      }
      patch.customModels = customModels;
    }
    if (Array.isArray(body.mcpServers)) {
      const servers: McpServerSetting[] = [];
      for (const raw of body.mcpServers) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const name = String(item.name ?? '').trim();
        const command = String(item.command ?? '').trim();
        const url = String(item.url ?? '').trim();
        if (!name || (!command && !url)) continue;
        const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
        servers.push({
          id: `mcp-${slug}`,
          name,
          transport: url && !command ? 'http' : 'stdio',
          command,
          args: Array.isArray(item.args)
            ? item.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 20)
            : [],
          url,
          enabled: item.enabled !== false,
        });
      }
      patch.mcpServers = servers.slice(0, 30);
    }
    if (Array.isArray(body.customPlugins)) {
      const plugins: CustomPluginSetting[] = [];
      for (const raw of body.customPlugins) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const name = String(item.name ?? '').trim();
        const command = String(item.command ?? '').trim();
        if (!name || !command) continue;
        const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
        plugins.push({
          id: `plugin-${slug}`,
          name,
          command,
          description: String(item.description ?? '').trim(),
        });
      }
      patch.customPlugins = plugins.slice(0, 30);
    }

    const settings = store.saveSettings(patch);
    const safe = maskSettings(settings);
    broadcastAll({ t: 'settings', settings: safe });
    void remote?.reload();
    res.json(safe);
  }),
);

app.get(
  '/api/agents/opencode/models',
  asyncRoute(async (_req, res) => {
    const models = await listOpencodeModels();
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json({ models });
  }),
);

app.get('/api/plugins', (_req, res) => {
  const settings = store.getSettings();
  const agents = listAgents(settings.agentCommands, settings.customAgents, settings.customModels);
  const botOnline = Boolean(remote?.online);

  res.json([
    {
      id: 'filesystem',
      name: 'Filesystem',
      kind: 'local',
      status: 'connected',
      detail: `${store.listWorkspaces().length} workspace(s)`,
    },
    {
      id: 'git',
      name: 'Git',
      kind: 'local',
      status: 'connected',
      detail: 'simple-git · numstat snapshots',
    },
    {
      id: 'telegram',
      name: 'Telegram Bridge',
      kind: 'remote',
      status: botOnline ? 'connected' : 'reconnect',
      detail: botOnline
        ? `bot connected · user ${settings.allowedUserId || 'unset'}`
        : settings.telegramToken.trim()
          ? 'bridge offline · check the daemon log'
          : 'token not set',
    },
    {
      id: 'mobile',
      name: 'Mobile Web View',
      kind: 'remote',
      status: 'connected',
      detail: `http://${lanAddress()}:${PORT}/m`,
    },
    ...settings.customPlugins.map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      kind: 'plugin',
      status: commandAvailable(plugin.command) ? 'connected' : 'reconnect',
      detail: plugin.description || plugin.command,
    })),
    ...settings.mcpServers.map((server) => ({
      id: server.id,
      name: server.name,
      kind: 'mcp',
      status: server.enabled ? 'connected' : 'reconnect',
      detail:
        server.transport === 'http'
          ? server.url
          : [server.command, ...server.args].filter(Boolean).join(' '),
    })),
    ...listSkills().map((skill) => ({
      id: skill.id,
      name: skill.name,
      kind: 'skill',
      status: 'connected',
      detail: skill.description,
    })),
    ...agents.map((agent) => ({
      id: `agent:${agent.id}`,
      name: agent.label,
      kind: 'agent',
      status: agent.available ? 'connected' : 'reconnect',
      detail: agent.available ? agent.description : `${agent.command} not found on PATH`,
    })),
  ]);
});

// --- mobile + static -------------------------------------------------------

// Manrope for the LAN mobile page (the desktop bundle serves its own copy).
const fontDir = path.join(process.cwd(), 'src', 'client', 'assets', 'fonts');
if (fs.existsSync(fontDir)) {
  app.use('/fonts', express.static(fontDir, { maxAge: '7d', fallthrough: false }));
}

app.get('/m', (req, res) => {
  const ip = req.socket.remoteAddress ?? '';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const token = String(req.query.token ?? '');
  if (!loopback && (!token || token !== store.getSettings().remoteToken)) {
    res
      .status(403)
      .type('text')
      .send('Access denied. Open the link or scan the QR code shown in the desktop app.');
    return;
  }
  res.type('html').send(mobilePage());
});

const distDir = path.join(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.type('html').send(
      `<body style="background:#181818;color:#ececec;font-family:Segoe UI,sans-serif;padding:40px">
         <h2>HFCode daemon is running</h2>
         <p style="color:#8e8e8e">The renderer is not built. Run <code>npm run dev</code> for the
         Electron app, or <code>npm run build</code> to serve it from this port.</p>
         <p><a style="color:#3b82f6" href="/m">Mobile view</a></p>
       </body>`,
    );
  });
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

function lanAddress(): string {
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function socketAuthorized(req: http.IncomingMessage): boolean {
  const ip = req.socket.remoteAddress ?? '';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (loopback) return true;
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const token = url.searchParams.get('token') ?? '';
    return Boolean(token) && token === store.getSettings().remoteToken;
  } catch {
    return false;
  }
}

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: (info, done) => {
    const origin = info.req.headers.origin;
    // Browsers always send Origin; native clients (wscat, node) often do not.
    if (origin && !CORS_ORIGINS(PORT).includes(origin)) {
      try {
        const url = new URL(info.req.url ?? '/', 'http://localhost');
        const token = url.searchParams.get('token') ?? '';
        if (token && token === store.getSettings().remoteToken) {
          done(true);
          return;
        }
      } catch {
        /* fall through to reject */
      }
      done(false, 403, 'origin not allowed');
      return;
    }
    done(true);
  },
});

wss.on('connection', (socket, req) => {
  if (!socketAuthorized(req)) {
    socket.close(4001, 'unauthorized');
    return;
  }

  const client: Client = {
    id: randomUUID(),
    socket,
    sessionId: null,
    previewSessionId: null,
    alive: true,
  };
  clients.add(client);
  send(socket, { t: 'ready', clientId: client.id });

  socket.on('pong', () => {
    client.alive = true;
  });

  socket.on('message', (raw) => {
    let event: ClientEvent;
    try {
      event = JSON.parse(String(raw)) as ClientEvent;
    } catch {
      return;
    }

    void (async () => {
      switch (event.t) {
        case 'subscribe': {
          client.sessionId = event.sessionId;
          if (!event.sessionId) return;
          runner.ensure(event.sessionId);
          const session = store.getSession(event.sessionId);
          if (!session) return;
          send(socket, {
            t: 'pty:replay',
            sessionId: session.id,
            data: runner.replay(session.id),
          });
          send(socket, {
            t: 'status',
            sessionId: session.id,
            status: session.status,
          });
          send(socket, {
            t: 'queue:update',
            sessionId: session.id,
            queue: runner.getQueue(session.id),
            paused: runner.isQueuePaused(session.id),
          });
          try {
            const git = await readGitInfo(session.workspacePath);
            send(socket, { t: 'git', sessionId: session.id, git });
          } catch {
            /* not a repo */
          }
          if (remote) {
            send(socket, {
              t: 'remote',
              sessionId: session.id,
              remote: await remote.state(session.id),
            });
          }
          return;
        }
        case 'preview:subscribe': {
          if (client.previewSessionId) unwatchWorkspace(client.previewSessionId);
          client.previewSessionId = event.sessionId;
          if (event.sessionId) watchWorkspace(event.sessionId);
          return;
        }
        case 'input':
        case 'pty:input':
          runner.write(event.sessionId, event.data);
          return;
        case 'resize':
        case 'pty:resize':
          runner.resize(event.sessionId, event.cols, event.rows);
          return;
        case 'pty:replay':
          send(socket, {
            t: 'pty:replay',
            sessionId: event.sessionId,
            data: runner.replay(event.sessionId),
          });
          return;
        case 'interrupt':
          await runner.interrupt(event.sessionId);
          return;
        case 'ping':
          send(socket, { t: 'pong' });
          return;
        default:
          return;
      }
    })();
  });

  socket.on('close', () => {
    releasePreviewWatchers(client.previewSessionId);
    clients.delete(client);
  });

  socket.on('error', () => {
    releasePreviewWatchers(client.previewSessionId);
    clients.delete(client);
  });
});

const heartbeat = setInterval(() => {
  for (const client of clients) {
    if (!client.alive) {
      client.socket.terminate();
      clients.delete(client);
      continue;
    }
    client.alive = false;
    try {
      client.socket.ping();
    } catch {
      clients.delete(client);
    }
  }
}, 30_000);

// ---------------------------------------------------------------------------
// Start / stop
// ---------------------------------------------------------------------------

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[daemon] port ${PORT} is already in use — another HFCode daemon may be running.`);
    process.exit(0);
  }
  console.error('[daemon] server error', error);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const settings = store.getSettings();
  console.log('');
  console.log('  HFCode daemon');
  console.log(`  ├─ local     http://127.0.0.1:${PORT}`);
  console.log(`  ├─ mobile    http://${lanAddress()}:${PORT}/m?token=${settings.remoteToken.slice(0, 8)}…`);
  console.log(`  ├─ database  ${store.dbPath}`);
  console.log(`  ├─ root      ${settings.rootDir}`);
  console.log(`  └─ telegram  ${settings.telegramToken ? 'starting…' : 'not configured'}`);
  console.log('');

  // HFCODE_NO_TELEGRAM=1 keeps a second (test) daemon from polling the same bot,
  // which Telegram would otherwise treat as a conflict for the live instance.
  if (process.env.HFCODE_NO_TELEGRAM === '1') {
    console.log('  └─ telegram  disabled (HFCODE_NO_TELEGRAM=1)');
    console.log('');
  } else {
    void remote?.start();
  }
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[daemon] ${signal} — shutting down`);
  clearInterval(heartbeat);

  try {
    runner.disposeAll();
  } catch {
    /* ignore */
  }

  void remote?.stop().finally(() => {
    try {
      store.close();
    } catch {
      /* ignore */
    }
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGHUP', () => shutdown('SIGHUP'));
