import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api, type CreateSessionInput } from './lib/api';
import type {
  AgentInfo,
  Effort,
  GitInfo,
  Message,
  PermissionMode,
  QueuedPrompt,
  RemoteState,
  ServerEvent,
  Session,
  SessionStatus,
  Settings,
  Workspace,
} from '../shared/types';

export type View = 'chat' | 'code';

export interface UiState {
  sidebar: boolean;
  inspector: boolean;
  terminal: boolean;
  stage: 'terminal' | 'files';
  gitView: boolean;
  preview: boolean;
  search: boolean;
  settings: boolean;
  plugins: boolean;
  artifacts: boolean;
  view: View;
}

export interface Toast {
  id: string;
  level: 'info' | 'error';
  message: string;
}

export interface Draft {
  workspaceId: string | null;
  agentId: string;
  model: string;
  effort: Effort;
  permission: PermissionMode;
}

interface Nav {
  items: string[];
  index: number;
}

export interface PreviewReload {
  /** Increments on every workspace write so consumers can react. */
  tick: number;
  /** Files that triggered the latest reload. */
  files: string[];
  at: number;
}

export interface AppValue {
  ready: boolean;
  connected: boolean;
  sessions: Session[];
  workspaces: Workspace[];
  settings: Settings | null;
  agents: AgentInfo[];
  remote: Record<string, RemoteState>;
  activeId: string | null;
  activeSession: Session | null;
  messages: Message[];
  streaming: string;
  status: SessionStatus;
  prompt?: string;
  git: GitInfo | null;
  /** Latest workspace write for the active session (drive preview reloads). */
  previewReload: PreviewReload;
  /** Prompts waiting behind the active turn. */
  queue: QueuedPrompt[];
  queuePaused: boolean;
  ui: UiState;
  toasts: Toast[];
  draft: Draft;
  canGoBack: boolean;
  canGoForward: boolean;

  selectSession(id: string | null): void;
  goBack(): void;
  goForward(): void;
  createSession(input?: Partial<CreateSessionInput>): Promise<void>;
  send(text: string): Promise<void>;
  stop(): Promise<void>;
  patchSession(id: string, patch: Partial<Session>): Promise<void>;
  renameSession(id: string, title: string): Promise<void>;
  duplicateSession(id: string): Promise<void>;
  deleteSession(id: string): Promise<void>;
  togglePin(id: string): Promise<void>;
  setRemote(id: string, on: boolean): Promise<void>;
  addWorkspace(path: string): Promise<void>;
  removeWorkspace(id: string): Promise<void>;
  saveSettings(patch: Partial<Settings>): Promise<void>;
  refreshSessions(): Promise<void>;
  setUi(patch: Partial<UiState>): void;
  setDraft(patch: Partial<Draft>): void;
  toast(message: string, level?: 'info' | 'error'): void;
  dismissToast(id: string): void;
  subscribeRaw(fn: (data: string) => void): () => void;
  requestReplay(): void;
  sendInput(data: string): void;
  removeQueued(sessionId: string, itemId: string): Promise<void>;
  reorderQueued(sessionId: string, itemId: string, direction: 'up' | 'down'): Promise<void>;
  setQueuePaused(sessionId: string, paused?: boolean): Promise<void>;
  clearQueue(sessionId: string): Promise<void>;
  sendQueuedNow(sessionId: string, itemId: string): Promise<void>;
  compactNow(sessionId: string): Promise<void>;
  resizeTerminal(cols: number, rows: number): void;
}

const AppContext = createContext<AppValue | null>(null);

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside <AppProvider>');
  return value;
}

function uid(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [remote, setRemoteMap] = useState<Record<string, RemoteState>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState('');
  const [status, setStatus] = useState<SessionStatus>('idle');
  const [prompt, setPrompt] = useState<string | undefined>(undefined);
  const [git, setGit] = useState<GitInfo | null>(null);
  const [previewReload, setPreviewReload] = useState<PreviewReload>({ tick: 0, files: [], at: 0 });
  const [queues, setQueues] = useState<Record<string, QueuedPrompt[]>>({});
  const [queuePausedMap, setQueuePausedMap] = useState<Record<string, boolean>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [nav, setNav] = useState<Nav>({ items: [], index: -1 });

  const [ui, setUiState] = useState<UiState>({
    sidebar: true,
    inspector: true,
    terminal: false,
    stage: 'terminal',
    gitView: false,
    preview: false,
    search: false,
    settings: false,
    plugins: false,
    artifacts: false,
    view: 'chat',
  });

  const [draft, setDraftState] = useState<Draft>({
    workspaceId: null,
    agentId: 'opencode',
    model: 'default',
    effort: 'medium',
    permission: 'ask',
  });

  const wsRef = useRef<WebSocket | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const sessionsRef = useRef<Session[]>([]);
  const loadToken = useRef(0);
  const rawSubscribers = useRef(new Set<(data: string) => void>());
  const toastTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // -------------------------------------------------------------------------
  // Toasts
  // -------------------------------------------------------------------------

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
    const timer = toastTimers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.current.delete(id);
    }
  }, []);

  const toast = useCallback(
    (message: string, level: 'info' | 'error' = 'info') => {
      const id = uid();
      setToasts((prev) => [...prev.slice(-3), { id, level, message }]);
      const timer = setTimeout(() => dismissToast(id), level === 'error' ? 8000 : 4500);
      toastTimers.current.set(id, timer);
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // -------------------------------------------------------------------------
  // Data loading
  // -------------------------------------------------------------------------

  const refreshSessions = useCallback(async () => {
    try {
      const next = await api.sessions();
      setSessions(next);
      sessionsRef.current = next;
    } catch {
      /* daemon restarting */
    }
  }, []);

  const refreshAgents = useCallback(async () => {
    try {
      setAgents(await api.agents());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const boot = await api.bootstrap();
        if (cancelled) return;
        setSessions(boot.sessions);
        sessionsRef.current = boot.sessions;
        setWorkspaces(boot.workspaces);
        setSettings(boot.settings);
        setAgents(boot.agents);
        setRemoteMap(boot.remote);
        setDraftState((prev) => ({
          ...prev,
          workspaceId: prev.workspaceId ?? boot.workspaces[0]?.id ?? null,
        }));
        setReady(true);
      } catch (error) {
        if (cancelled) return;
        toast(`Cannot reach the daemon: ${(error as Error).message}`, 'error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  // -------------------------------------------------------------------------
  // WebSocket
  // -------------------------------------------------------------------------

  useEffect(() => {
    let closed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;

    const connect = () => {
      socket = new WebSocket('ws://127.0.0.1:8787/ws');
      wsRef.current = socket;

      socket.onopen = () => {
        attempt = 0;
        setConnected(true);
        if (activeIdRef.current) {
          socket?.send(JSON.stringify({ t: 'subscribe', sessionId: activeIdRef.current, raw: true }));
        }
      };

      socket.onclose = () => {
        setConnected(false);
        if (closed) return;
        attempt += 1;
        retry = setTimeout(connect, Math.min(4000, 300 * attempt));
      };

      socket.onerror = () => {
        setConnected(false);
      };

      socket.onmessage = (event: MessageEvent<string>) => {
        let data: ServerEvent;
        try {
          data = JSON.parse(event.data) as ServerEvent;
        } catch {
          return;
        }

        const isActive = 'sessionId' in data && data.sessionId === activeIdRef.current;

        switch (data.t) {
          case 'ready':
            setConnected(true);
            break;
          case 'sessions':
            void refreshSessions();
            break;
          case 'workspaces':
            void api.workspaces().then(setWorkspaces).catch(() => undefined);
            break;
          case 'settings':
            setSettings(data.settings);
            void refreshAgents();
            break;
          case 'message':
            if (!isActive) break;
            if (data.message.role === 'assistant') setStreaming('');
            setMessages((prev) =>
              prev.some((message) => message.id === data.message.id) ? prev : [...prev, data.message],
            );
            break;
          case 'chunk':
            if (isActive) setStreaming(data.text);
            break;
          case 'status':
            if (isActive) {
              setStatus(data.status);
              setPrompt(data.prompt);
            }
            break;
          case 'session':
            setSessions((prev) => {
              const next = prev.map((session) =>
                session.id === data.session.id ? data.session : session,
              );
              sessionsRef.current = next;
              return next;
            });
            break;
          case 'git':
            if (isActive) setGit(data.git);
            break;
          case 'remote':
            setRemoteMap((prev) => ({ ...prev, [data.sessionId]: data.remote }));
            break;
          case 'cleared':
            if (isActive) {
              setMessages([]);
              setStreaming('');
              setPrompt(undefined);
            }
            break;
          case 'toast':
            toast(data.message, data.level);
            break;
          case 'queue:update':
            setQueues((prev) => ({ ...prev, [data.sessionId]: data.queue }));
            setQueuePausedMap((prev) => ({ ...prev, [data.sessionId]: data.paused }));
            break;
          case 'preview:reload':
            if (!isActive) break;
            setPreviewReload((prev) => ({
              tick: prev.tick + 1,
              files: data.files,
              at: Date.now(),
            }));
            break;
          case 'raw':
          case 'pty:replay':
            // Sessions are strictly isolated: a replay or live chunk for a
            // session the user has already left must never reach xterm.
            if (!isActive) break;
            for (const subscriber of rawSubscribers.current) subscriber(data.data);
            break;
          default:
            break;
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
      wsRef.current = null;
    };
  }, [refreshAgents, refreshSessions, toast]);

  const subscribeRaw = useCallback((fn: (data: string) => void) => {
    rawSubscribers.current.add(fn);
    return () => {
      rawSubscribers.current.delete(fn);
    };
  }, []);

  const requestReplay = useCallback(() => {
    const socket = wsRef.current;
    const sessionId = activeIdRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || !sessionId) return;
    socket.send(JSON.stringify({ t: 'pty:replay', sessionId }));
  }, []);

  // Live preview only watches the workspace while a preview is actually open.
  const previewSubscription = useRef<string | null>(null);
  useEffect(() => {
    if (!connected) {
      previewSubscription.current = null;
      return;
    }
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const wanted = ui.preview ? activeId : null;
    if (previewSubscription.current === wanted) return;
    socket.send(JSON.stringify({ t: 'preview:subscribe', sessionId: wanted }));
    previewSubscription.current = wanted;
  }, [activeId, connected, ui.preview]);

  const sendInput = useCallback((data: string) => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ t: 'input', sessionId: activeIdRef.current, data }));
  }, []);

  const resizeTerminal = useCallback((cols: number, rows: number) => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ t: 'resize', sessionId: activeIdRef.current, cols, rows }));
  }, []);

  // -------------------------------------------------------------------------
  // Session selection + history
  // -------------------------------------------------------------------------

  const applySession = useCallback(
    (id: string | null) => {
      activeIdRef.current = id;
      setActiveId(id);
      setMessages([]);
      setStreaming('');
      setPrompt(undefined);
      setGit(null);

      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ t: 'subscribe', sessionId: id, raw: true }));
      }

      if (!id) {
        setStatus('idle');
        return;
      }

      const known = sessionsRef.current.find((session) => session.id === id);
      setStatus(known?.status ?? 'idle');

      const token = ++loadToken.current;
      void (async () => {
        try {
          const [history, info] = await Promise.all([
            api.messages(id),
            api.git(id).catch(() => null),
          ]);
          if (token !== loadToken.current) return;
          setMessages(history);
          if (info) setGit(info);
        } catch (error) {
          if (token === loadToken.current) {
            toast(`Could not load the session: ${(error as Error).message}`, 'error');
          }
        }
      })();
    },
    [toast],
  );

  const selectSession = useCallback(
    (id: string | null) => {
      if (!id) {
        applySession(null);
        return;
      }
      setNav((prev) => {
        const items = prev.items.slice(0, prev.index + 1);
        if (items[items.length - 1] !== id) items.push(id);
        return { items, index: items.length - 1 };
      });
      applySession(id);
      const session = sessionsRef.current.find((item) => item.id === id);
      if (session) {
        setUiState((prev) => (prev.view === session.mode ? prev : { ...prev, view: session.mode }));
      }
    },
    [applySession],
  );

  const goBack = useCallback(() => {
    setNav((prev) => {
      if (prev.index <= 0) return prev;
      const index = prev.index - 1;
      applySession(prev.items[index] ?? null);
      return { ...prev, index };
    });
  }, [applySession]);

  const goForward = useCallback(() => {
    setNav((prev) => {
      if (prev.index >= prev.items.length - 1) return prev;
      const index = prev.index + 1;
      applySession(prev.items[index] ?? null);
      return { ...prev, index };
    });
  }, [applySession]);

  // -------------------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------------------

  const createSession = useCallback(
    async (input?: Partial<CreateSessionInput>) => {
      const workspaceId = input?.workspaceId ?? draft.workspaceId ?? workspaces[0]?.id;
      if (!workspaceId) {
        toast('Choose a workspace folder first.', 'error');
        return;
      }
      try {
        const session = await api.createSession({
          workspaceId,
          agentId: input?.agentId ?? draft.agentId,
          model: input?.model ?? draft.model,
          effort: draft.effort,
          permission: draft.permission,
          mode: ui.view,
          execMode: 'interactive',
          title: input?.title,
        });
        setSessions((prev) => [session, ...prev]);
        selectSession(session.id);
      } catch (error) {
        toast(`Could not create the session: ${(error as Error).message}`, 'error');
      }
    },
    [draft, selectSession, toast, ui.view, workspaces],
  );

  const send = useCallback(
    async (text: string) => {
      const id = activeIdRef.current;
      if (!id) return;

      const session = sessionsRef.current.find((item) => item.id === id);
      if (session && session.title === 'New session') {
        const fallback = session.agentId === 'powershell' ? 'shell' : session.agentId;
        const title = text.replace(/\s+/g, ' ').slice(0, 64) || fallback;
        void api
          .patchSession(id, { title })
          .then((updated) => {
            setSessions((prev) => prev.map((item) => (item.id === id ? updated : item)));
          })
          .catch(() => undefined);
      }

      try {
        await api.prompt(id, text);
      } catch (error) {
        toast(`Prompt failed: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const stop = useCallback(async () => {
    const id = activeIdRef.current;
    if (!id) return;
    try {
      await api.interrupt(id);
    } catch (error) {
      toast(`Interrupt failed: ${(error as Error).message}`, 'error');
    }
  }, [toast]);

  const patchSession = useCallback(
    async (id: string, patch: Partial<Session>) => {
      try {
        const updated = await api.patchSession(id, patch);
        setSessions((prev) => prev.map((session) => (session.id === id ? updated : session)));
      } catch (error) {
        toast(`Update failed: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const renameSession = useCallback(
    async (id: string, title: string) => {
      const clean = title.trim();
      if (!clean) return;
      await patchSession(id, { title: clean.slice(0, 120) });
    },
    [patchSession],
  );

  const duplicateSession = useCallback(
    async (id: string) => {
      try {
        const copy = await api.duplicateSession(id);
        await refreshSessions();
        selectSession(copy.id);
      } catch (error) {
        toast(`Duplicate failed: ${(error as Error).message}`, 'error');
      }
    },
    [refreshSessions, selectSession, toast],
  );

  const deleteSession = useCallback(
    async (id: string) => {
      try {
        await api.deleteSession(id);
        setSessions((prev) => prev.filter((session) => session.id !== id));
        if (activeIdRef.current === id) applySession(null);
      } catch (error) {
        toast(`Delete failed: ${(error as Error).message}`, 'error');
      }
    },
    [applySession, toast],
  );

  const togglePin = useCallback(
    async (id: string) => {
      const session = sessionsRef.current.find((item) => item.id === id);
      if (!session) return;
      await patchSession(id, { pinned: !session.pinned });
    },
    [patchSession],
  );

  const setRemote = useCallback(
    async (id: string, on: boolean) => {
      try {
        const state = await api.setRemote(id, on);
        setRemoteMap((prev) => ({ ...prev, [id]: state }));
        setSessions((prev) =>
          prev.map((session) => (session.id === id ? { ...session, remote: on } : session)),
        );
      } catch (error) {
        toast(`Remote control failed: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const removeWorkspace = useCallback(
    async (id: string) => {
      try {
        await api.removeWorkspace(id);
        setWorkspaces((prev) => prev.filter((workspace) => workspace.id !== id));
        await refreshSessions();
      } catch (error) {
        toast(`Could not remove workspace: ${(error as Error).message}`, 'error');
      }
    },
    [refreshSessions, toast],
  );

  const addWorkspace = useCallback(
    async (path: string) => {
      try {
        const workspace = await api.addWorkspace(path);
        setWorkspaces((prev) => [workspace, ...prev.filter((item) => item.id !== workspace.id)]);
        setDraftState((prev) => ({ ...prev, workspaceId: workspace.id }));
      } catch (error) {
        toast(`Could not add the folder: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const saveSettings = useCallback(
    async (patch: Partial<Settings>) => {
      try {
        const next = await api.saveSettings(patch);
        setSettings(next);
        void refreshAgents();
        toast('Settings saved.');
      } catch (error) {
        toast(`Could not save settings: ${(error as Error).message}`, 'error');
      }
    },
    [refreshAgents, toast],
  );

  const setUi = useCallback((patch: Partial<UiState>) => {
    setUiState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setDraft = useCallback((patch: Partial<Draft>) => {
    setDraftState((prev) => ({ ...prev, ...patch }));
  }, []);

  // -------------------------------------------------------------------------
  // Derived
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Prompt queue
  // -------------------------------------------------------------------------

  const removeQueued = useCallback(
    async (sessionId: string, itemId: string) => {
      setQueues((prev) => ({
        ...prev,
        [sessionId]: (prev[sessionId] ?? []).filter((item) => item.id !== itemId),
      }));
      try {
        await api.removeQueued(sessionId, itemId);
      } catch (error) {
        toast(`Could not remove the queued prompt: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const reorderQueued = useCallback(
    async (sessionId: string, itemId: string, direction: 'up' | 'down') => {
      try {
        await api.reorderQueued(sessionId, itemId, direction);
      } catch (error) {
        toast(`Could not reorder the queue: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const setQueuePaused = useCallback(
    async (sessionId: string, paused?: boolean) => {
      try {
        const result = await api.pauseQueue(sessionId, paused);
        setQueuePausedMap((prev) => ({ ...prev, [sessionId]: result.paused }));
      } catch (error) {
        toast(`Could not update the queue: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const clearQueue = useCallback(
    async (sessionId: string) => {
      setQueues((prev) => ({ ...prev, [sessionId]: [] }));
      try {
        await api.clearQueue(sessionId);
      } catch (error) {
        toast(`Could not clear the queue: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const sendQueuedNow = useCallback(
    async (sessionId: string, itemId: string) => {
      const item = (queues[sessionId] ?? []).find((entry) => entry.id === itemId);
      if (!item) return;
      await removeQueued(sessionId, itemId);
      try {
        await api.prompt(sessionId, item.text, { force: true, attachments: item.attachments });
      } catch (error) {
        toast(`Could not send the queued prompt: ${(error as Error).message}`, 'error');
      }
    },
    [queues, removeQueued, toast],
  );

  const compactNow = useCallback(
    async (sessionId: string) => {
      try {
        const result = await api.compactNow(sessionId);
        toast(result.queued ? 'Compact command queued.' : 'Compacting context…', 'info');
      } catch (error) {
        toast(`Could not compact: ${(error as Error).message}`, 'error');
      }
    },
    [toast],
  );

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeId) ?? null,
    [sessions, activeId],
  );

  const value = useMemo<AppValue>(
    () => ({
      ready,
      connected,
      sessions,
      workspaces,
      settings,
      agents,
      remote,
      activeId,
      activeSession,
      messages,
      streaming,
      status,
      prompt,
      git,
      previewReload,
      queue: activeId ? queues[activeId] ?? [] : [],
      queuePaused: Boolean(activeId && queuePausedMap[activeId]),
      ui,
      toasts,
      draft,
      canGoBack: nav.index > 0,
      canGoForward: nav.index >= 0 && nav.index < nav.items.length - 1,
      selectSession,
      goBack,
      goForward,
      createSession,
      send,
      stop,
      patchSession,
      renameSession,
      duplicateSession,
      deleteSession,
      togglePin,
      setRemote,
      addWorkspace,
      removeWorkspace,
      saveSettings,
      refreshSessions,
      setUi,
      setDraft,
      toast,
      dismissToast,
      subscribeRaw,
      requestReplay,
      sendInput,
      resizeTerminal,
      removeQueued,
      reorderQueued,
      setQueuePaused,
      clearQueue,
      sendQueuedNow,
      compactNow,
    }),
    [
      ready,
      connected,
      sessions,
      workspaces,
      settings,
      agents,
      remote,
      activeId,
      activeSession,
      messages,
      streaming,
      status,
      prompt,
      git,
      queues,
      previewReload,
      queuePausedMap,
      ui,
      toasts,
      draft,
      nav,
      selectSession,
      goBack,
      goForward,
      createSession,
      send,
      stop,
      patchSession,
      renameSession,
      duplicateSession,
      deleteSession,
      togglePin,
      setRemote,
      addWorkspace,
      removeWorkspace,
      saveSettings,
      refreshSessions,
      setUi,
      setDraft,
      toast,
      dismissToast,
      subscribeRaw,
      requestReplay,
      sendInput,
      resizeTerminal,
      removeQueued,
      reorderQueued,
      setQueuePaused,
      clearQueue,
      sendQueuedNow,
      compactNow,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
