/**
 * Shared contract between the daemon and every client (desktop renderer,
 * mobile web view). Keeping this in one file means the WS protocol and the DB
 * shapes can never drift apart.
 */

export type SessionStatus = 'idle' | 'running' | 'waiting' | 'exited' | 'stopped';
export type ExecMode = 'interactive' | 'headless';
export type PermissionMode = 'auto' | 'ask' | 'plan';
export type Effort = 'low' | 'medium' | 'high';
export type ChatMode = 'chat' | 'code';

export interface Workspace {
  id: string;
  path: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
}

export interface Session {
  id: string;
  title: string;
  workspaceId: string;
  workspacePath: string;
  agentId: string;
  model: string;
  mode: ChatMode;
  effort: Effort;
  permission: PermissionMode;
  execMode: ExecMode;
  remote: boolean;
  status: SessionStatus;
  pinned: boolean;
  /** Manual rename wins; auto-titling stops for this session. */
  titleLocked: boolean;
  contextUsed: number;
  contextTotal: number;
  createdAt: number;
  updatedAt: number;
}

export interface FileChange {
  path: string;
  added: number;
  removed: number;
}

export interface MessageMeta {
  changes?: FileChange[];
  diff?: string;
  raw?: string;
  durationMs?: number;
  tokens?: number;
  agent?: string;
}

export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  meta?: MessageMeta;
  createdAt: number;
}

export interface GitInfo {
  isRepo: boolean;
  branch: string;
  added: number;
  removed: number;
  files: FileChange[];
  ahead: number;
  behind: number;
}

export interface AgentInfo {
  id: string;
  label: string;
  command: string;
  args: string[];
  description: string;
  supportsHeadless: boolean;
  available: boolean;
  /** Models offered in the composer; "default" lets the CLI decide. */
  models?: string[];
  /** Human labels for model ids. */
  modelLabels?: Record<string, string>;
  /** Native context-compaction command, when the CLI has one. */
  compactCommand?: string;
  /** One-liner shown when the binary is not installed. */
  installHint?: string;
}

export interface CustomAgent {
  id: string;
  label: string;
  command: string;
  args: string[];
  models?: string[];
  modelFlag?: string;
}

export interface McpServerSetting {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  args: string[];
  url: string;
  enabled: boolean;
}

export interface CustomPluginSetting {
  id: string;
  name: string;
  command: string;
  description: string;
}

export interface Settings {
  /** Masked in API responses; the raw token never leaves the daemon. */
  telegramToken: string;
  telegramTokenSet?: boolean;
  hasTelegramToken?: boolean;
  hasRemoteToken?: boolean;
  allowedUserId: string;
  rootDir: string;
  agentCommands: Record<string, string>;
  /** User-defined CLI agents shown alongside the built-ins. */
  customAgents: CustomAgent[];
  /** Extra model ids offered per agent, including local model names. */
  customModels: Record<string, string[]>;
  /** Shared MCP servers exposed to new CLI sessions. */
  mcpServers: McpServerSetting[];
  /** User-registered plugins shown in Plugins & MCP. */
  customPlugins: CustomPluginSetting[];
  remoteToken: string;
  /** Compact automatically when the context meter crosses the threshold. */
  autoCompact: boolean;
  /** Percentage of the context window that triggers autocompact. */
  autoCompactThreshold: number;
  /** Model used by the background utility worker (opencode run -m). */
  backendModel?: string;
}

export interface QueuedPrompt {
  id: string;
  text: string;
  source: 'desktop' | 'telegram';
  attachments?: string[];
  createdAt: number;
}

export interface RemoteState {
  on: boolean;
  bound: boolean;
  code?: string;
  telegramLink?: string;
  mobileLink?: string;
  qr?: string;
  botUsername?: string;
}

export interface PreviewTarget {
  /** Absolute dev-server URL, or a `/p/<sessionId>/...` path served by the daemon. */
  url: string;
  source: 'server' | 'static';
  label: string;
  live: boolean;
}

export interface PreviewTargetsResponse {
  sessionId: string;
  targets: PreviewTarget[];
  staticEntry: string | null;
}

export interface Artifact {
  id: string;
  sessionId: string;
  path: string;
  added: number;
  removed: number;
  createdAt: number;
}

export interface Bootstrap {
  workspaces: Workspace[];
  sessions: Session[];
  settings: Settings;
  agents: AgentInfo[];
  remote: Record<string, RemoteState>;
  version: string;
  platform: string;
  rootDir: string;
}

// ---------------------------------------------------------------------------
// WebSocket protocol
// ---------------------------------------------------------------------------

export type ClientEvent =
  | { t: 'subscribe'; sessionId: string | null; raw?: boolean }
  | { t: 'input'; sessionId: string; data: string }
  | { t: 'pty:input'; sessionId: string; data: string }
  | { t: 'resize'; sessionId: string; cols: number; rows: number }
  | { t: 'pty:resize'; sessionId: string; cols: number; rows: number }
  | { t: 'pty:replay'; sessionId: string }
  | { t: 'preview:subscribe'; sessionId: string | null }
  | { t: 'interrupt'; sessionId: string }
  | { t: 'ping' };

export type ServerEvent =
  | { t: 'ready'; clientId: string }
  | { t: 'chunk'; sessionId: string; text: string }
  | { t: 'raw'; sessionId: string; data: string }
  | { t: 'pty:replay'; sessionId: string; data: string }
  | { t: 'message'; sessionId: string; message: Message }
  | { t: 'status'; sessionId: string; status: SessionStatus; prompt?: string }
  | { t: 'session'; session: Session }
  | { t: 'sessions' }
  | { t: 'git'; sessionId: string; git: GitInfo }
  | { t: 'remote'; sessionId: string; remote: RemoteState }
  | { t: 'cleared'; sessionId: string }
  | { t: 'workspaces' }
  | { t: 'settings'; settings: Settings }
  | {
      t: 'queue:update';
      sessionId: string;
      queue: QueuedPrompt[];
      paused: boolean;
    }
  | { t: 'preview:reload'; sessionId: string; files: string[] }
  | { t: 'toast'; level: 'info' | 'error'; message: string }
  | { t: 'pong' };

export const DEFAULT_CONTEXT_TOTAL = 1_000_000;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
