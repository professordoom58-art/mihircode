import type {
  AgentInfo,
  Artifact,
  Bootstrap,
  Effort,
  GitInfo,
  Message,
  PermissionMode,
  PreviewTargetsResponse,
  RemoteState,
  QueuedPrompt,
  Session,
  Settings,
  Workspace,
} from '../../shared/types';

export const DAEMON_ORIGIN = 'http://127.0.0.1:8787';
const BASE = DAEMON_ORIGIN;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) detail = body.error;
    } catch {
      /* non-JSON error */
    }
    throw new Error(detail);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export interface SearchHit {
  id: string;
  sessionId: string;
  role: string;
  title: string;
  createdAt: number;
  snippet: string;
}

export interface PluginEntry {
  id: string;
  name: string;
  kind: string;
  status: string;
  detail: string;
}

export interface CreateSessionInput {
  workspaceId: string;
  agentId: string;
  model?: string;
  mode?: 'chat' | 'code';
  effort?: Effort;
  permission?: PermissionMode;
  execMode?: 'interactive' | 'headless';
  title?: string;
}

export interface FsEntry {
  name: string;
  path: string;
  dir: boolean;
  size: number;
}

export interface FsFile {
  path: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
  content: string;
}

export const api = {
  bootstrap: () => request<Bootstrap>('/api/bootstrap'),
  health: () => request<{ ok: boolean; version: string }>('/api/health'),

  fsTree: (path: string) =>
    request<{ path: string; entries: FsEntry[] }>(`/api/fs/tree?path=${encodeURIComponent(path)}`),
  fsFile: (path: string) => request<FsFile>(`/api/fs/file?path=${encodeURIComponent(path)}`),
  fsWrite: (path: string, content: string) =>
    request<{ ok: boolean; path: string; size: number }>('/api/fs/file', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, content }),
    }),
  fsCreate: (targetPath: string, type: 'file' | 'folder') =>
    post<{ ok: boolean; path: string }>('/api/fs/create', { targetPath, type }),
  fsRename: (oldPath: string, newPath: string) =>
    post<{ ok: boolean; path: string }>('/api/fs/rename', { oldPath, newPath }),
  fsDelete: (targetPath: string) => post<{ ok: boolean }>('/api/fs/delete', { targetPath }),
  fsCopy: (sourcePath: string, destDir: string, mode: 'copy' | 'cut') =>
    post<{ ok: boolean; path: string }>('/api/fs/copy', { sourcePath, destDir, mode }),
  fsReveal: (targetPath: string) => post<{ ok: boolean }>('/api/fs/reveal', { targetPath }),

  sessions: () => request<Session[]>('/api/sessions'),
  messages: (id: string) => request<Message[]>(`/api/sessions/${id}/messages`),
  createSession: (input: CreateSessionInput) => post<Session>('/api/sessions', input),
  patchSession: (id: string, patch: Partial<Session>) =>
    request<Session>(`/api/sessions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteSession: (id: string) => request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),
  duplicateSession: (id: string) => post<Session>(`/api/sessions/${id}/duplicate`),
  killSession: (id: string) => post<{ ok: boolean; session: Session }>(`/api/sessions/${id}/kill`),

  prompt: (
    id: string,
    text: string,
    options?: { force?: boolean; attachments?: string[] },
  ) =>
    post<{ ok?: boolean; handled?: boolean; queued?: boolean; position?: number }>(
      `/api/sessions/${id}/prompt`,
      { text, ...options },
    ),
  input: (id: string, data: string) => post<{ ok: boolean }>(`/api/sessions/${id}/input`, { data }),
  resize: (id: string, cols: number, rows: number) =>
    post<{ ok: boolean }>(`/api/sessions/${id}/resize`, { cols, rows }),
  interrupt: (id: string) => post<{ ok: boolean }>(`/api/sessions/${id}/interrupt`),
  clear: (id: string) => post<{ ok: boolean }>(`/api/sessions/${id}/clear`),
  restart: (id: string) => post<{ ok: boolean }>(`/api/sessions/${id}/restart`),
  queue: (id: string) =>
    request<{ queue: QueuedPrompt[]; paused: boolean }>(`/api/sessions/${id}/queue`),
  removeQueued: (id: string, itemId: string) =>
    post<{ ok: boolean }>(`/api/sessions/${id}/queue/${itemId}/remove`),
  reorderQueued: (id: string, itemId: string, direction: 'up' | 'down') =>
    post<{ ok: boolean }>(`/api/sessions/${id}/queue/reorder`, { itemId, direction }),
  pauseQueue: (id: string, paused?: boolean) =>
    post<{ paused: boolean }>(`/api/sessions/${id}/queue/pause`, { paused }),
  clearQueue: (id: string) =>
    post<{ ok: boolean }>(`/api/sessions/${id}/queue/clear`),
  compactNow: (id: string) =>
    post<{ queued: boolean }>(`/api/sessions/${id}/compact`),
  ptyInfo: (id: string) =>
    request<{ pid: number | null; cols: number; rows: number; alive: boolean }>(
      `/api/sessions/${id}/pty`,
    ),

  git: (id: string) => request<GitInfo>(`/api/sessions/${id}/git`),
  diff: (id: string) => request<{ diff: string }>(`/api/sessions/${id}/diff`),
  previewTargets: (id: string, known: string[] = []) => {
    const query = new URLSearchParams({ sessionId: id });
    if (known.length > 0) query.set('known', known.join(','));
    return request<PreviewTargetsResponse>(`/api/preview/targets?${query.toString()}`);
  },
  artifacts: (id?: string) =>
    request<Artifact[]>(id ? `/api/sessions/${id}/artifacts` : '/api/artifacts'),

  remote: (id: string) => request<RemoteState>(`/api/sessions/${id}/remote`),
  setRemote: (id: string, on: boolean) => post<RemoteState>(`/api/sessions/${id}/remote`, { on }),

  settings: () => request<Settings>('/api/settings'),
  saveSettings: (patch: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  workspaces: () => request<Workspace[]>('/api/workspaces'),
  addWorkspace: (path: string) => post<Workspace>('/api/workspaces', { path }),
  removeWorkspace: (id: string) => request<{ ok: boolean }>(`/api/workspaces/${id}`, { method: 'DELETE' }),

  search: (query: string) =>
    request<SearchHit[]>(`/api/search?q=${encodeURIComponent(query)}`),
  plugins: () => request<PluginEntry[]>('/api/plugins'),
  agents: () => request<AgentInfo[]>('/api/agents'),
  opencodeModels: () =>
    request<{ models: string[] }>('/api/agents/opencode/models'),
};
