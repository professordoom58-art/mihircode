import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon } from './ui/AppIcon';
import { AgentIcon } from './AgentIcon';
import { useApp } from '../store';
import { cn, timeAgo } from '../lib/format';
import { Dropdown, IconButton, MenuItem, MenuSeparator } from './ui';
import { ConfirmDialog, RenameDialog } from './dialogs';
import WorkspaceContextMenu, { type WorkspaceMenuAction } from './WorkspaceContextMenu';
import { api } from '../lib/api';
import { getFsClipboard, setFsClipboard } from '../lib/fsClipboard';
import type { Session, Workspace } from '../../shared/types';


export default function Sidebar() {
  const app = useApp();
  const {
    sessions,
    workspaces,
    activeId,
    activeSession,
    draft,
    setDraft,
    setUi,
    ui,
    agents,
    createSession,
    removeWorkspace,
    sendInput,
    toast,
  } = app;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [renameTarget, setRenameTarget] = useState<Session | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null);
  const [version, setVersion] = useState('');
  const [wsMenu, setWsMenu] = useState<{ x: number; y: number; workspace: Workspace } | null>(null);
  const [wsPrompt, setWsPrompt] = useState<{
    kind: 'file' | 'folder';
    workspace: Workspace;
    value: string;
  } | null>(null);
  const [wsBusy, setWsBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void window.hfcode
      ?.info()
      .then((info) => {
        if (!cancelled) setVersion(info.version);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = useMemo(() => {
    return workspaces
      .map((workspace) => ({
        workspace,
        sessions: sessions
          .filter((session) => session.workspaceId === workspace.id)
          .sort((a, b) => b.updatedAt - a.updatedAt),
      }))
      .sort((a, b) => {
        const aTime = Math.max(a.workspace.lastUsedAt, a.sessions[0]?.updatedAt ?? 0);
        const bTime = Math.max(b.workspace.lastUsedAt, b.sessions[0]?.updatedAt ?? 0);
        return bTime - aTime;
      });
  }, [workspaces, sessions]);

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const joinPath = (base: string, name: string) =>
    `${base.replace(/[\\/]+$/, '')}${base.includes('\\') ? '\\' : '/'}${name}`;

  const runWorkspaceAction = async (action: WorkspaceMenuAction) => {
    if (!wsMenu) return;
    const workspace = wsMenu.workspace;
    switch (action) {
      case 'new-file':
      case 'new-folder':
        setWsPrompt({ kind: action === 'new-file' ? 'file' : 'folder', workspace, value: '' });
        break;
      case 'reveal':
        await api.fsReveal(workspace.path).catch((error: Error) => toast(error.message, 'error'));
        break;
      case 'open-terminal':
        setUi({ stage: 'terminal' });
        await createSession({ workspaceId: workspace.id, agentId: 'powershell' });
        window.setTimeout(() => sendInput(`cd "${workspace.path}"\r`), 1000);
        break;
      case 'paste': {
        const clipboard = getFsClipboard();
        if (!clipboard) break;
        try {
          await api.fsCopy(clipboard.path, workspace.path, clipboard.mode);
          if (clipboard.mode === 'cut') setFsClipboard(null);
          window.dispatchEvent(new CustomEvent('hfcode:fs-refresh'));
        } catch (error) {
          toast(`Paste failed: ${(error as Error).message}`, 'error');
        }
        break;
      }
      case 'copy-path':
        try {
          await navigator.clipboard.writeText(workspace.path);
          toast('Path copied.', 'info');
        } catch {
          toast('Copy failed.', 'error');
        }
        break;
      case 'add-chat':
        window.dispatchEvent(
          new CustomEvent('hfcode:composer-insert', { detail: workspace.path }),
        );
        break;
      case 'remove':
        await removeWorkspace(workspace.id);
        break;
    }
  };

  const submitWorkspacePrompt = async () => {
    if (!wsPrompt || wsBusy) return;
    const name = wsPrompt.value.trim();
    if (!name) return;
    setWsBusy(true);
    try {
      const targetPath = joinPath(wsPrompt.workspace.path, name);
      await api.fsCreate(targetPath, wsPrompt.kind === 'file' ? 'file' : 'folder');
      setUi({ stage: 'files' });
      if (activeSession?.workspaceId !== wsPrompt.workspace.id) {
        await createSession({ workspaceId: wsPrompt.workspace.id, agentId: 'powershell' });
      }
      const openFile = wsPrompt.kind === 'file';
      setWsPrompt(null);
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent(openFile ? 'hfcode:open-file' : 'hfcode:fs-refresh', {
            detail: openFile ? targetPath : undefined,
          }),
        );
      }, openFile ? 900 : 400);
    } catch (error) {
      toast(`Create failed: ${(error as Error).message}`, 'error');
    } finally {
      setWsBusy(false);
    }
  };

  const query = searchQuery.trim().toLowerCase();
  const workspaceMatches = (workspace: Workspace) =>
    workspace.name.toLowerCase().includes(query) || workspace.path.toLowerCase().includes(query);
  const sessionMatches = (session: Session) =>
    session.title.toLowerCase().includes(query) || session.agentId.toLowerCase().includes(query);
  const visibleGroups = query
    ? groups
        .map((group) => {
          const workspaceHit = workspaceMatches(group.workspace);
          const matchingSessions = group.sessions.filter(sessionMatches);
          if (!workspaceHit && matchingSessions.length === 0) return null;
          return { ...group, sessions: workspaceHit ? group.sessions : matchingSessions };
        })
        .filter((group): group is (typeof groups)[number] => group !== null)
    : groups;

  return (
    <aside className="flex w-[250px] shrink-0 flex-col gap-3">
      {/* unified launcher: search/new + agents + utility dock */}
      <div className="flex shrink-0 flex-col gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="new-session-row flex w-full items-center gap-2 overflow-hidden">
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-2.5 transition-all duration-200 ease-out focus-within:border-[color:var(--border-subtle)]">
            <AppIcon name="search" size={16} />
            <input
              ref={searchInput}
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setSearchQuery('');
                  event.currentTarget.blur();
                }
              }}
              placeholder="Search"
              className="neo-search-input w-full min-w-0 border-0 bg-transparent text-[13px] font-medium text-[var(--text-primary)] shadow-none outline-none placeholder:text-[var(--text-muted)]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchQuery('');
                  searchInput.current?.focus();
                }}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
              >
                <AppIcon name="xmark" size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            title="New session"
            onClick={() => app.selectSession(null)}
            className={cn(
              'new-session-button flex h-10 shrink-0 items-center justify-center overflow-hidden whitespace-nowrap rounded-xl bg-[var(--accent-primary)] font-semibold text-[var(--accent-primary-fg)] shadow-sm transition-all duration-200 ease-out hover:bg-[var(--accent-primary-hover)]',
              searchFocused || searchQuery.length > 0
                ? 'w-10 gap-0 px-0'
                : 'w-[86px] gap-1.5 px-3',
            )}
          >
            <AppIcon name="plus" size={16} color="var(--accent-primary-fg)" />
            <span
              className={cn(
                'overflow-hidden transition-all duration-200 ease-out',
                searchFocused || searchQuery.length > 0
                  ? 'max-w-0 opacity-0'
                  : 'max-w-[40px] opacity-100',
              )}
            >
              New
            </span>
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[14px] font-semibold text-[var(--text-primary)]">Agents</span>
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
              Double-click to start
            </span>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2">
            {agents.map((agent, index) => {
              const selected = agent.id === draft.agentId;
              const name = agent.id === 'powershell' ? 'shell' : agent.label;
              const oddLast = agents.length % 2 === 1 && index === agents.length - 1;
              return (
                <button
                  key={agent.id}
                  type="button"
                  title={`${name}${agent.available ? '' : ' — not on PATH'} · double-click to launch`}
                  onClick={() => setDraft({ agentId: agent.id, model: 'default' })}
                  onDoubleClick={() => {
                    const workspaceId =
                      activeSession?.workspaceId ??
                      draft.workspaceId ??
                      workspaces[0]?.id;
                    if (!workspaceId) {
                      app.toast('Choose a workspace folder first.', 'error');
                      return;
                    }
                    setDraft({ agentId: agent.id, model: 'default' });
                    void createSession({ workspaceId, agentId: agent.id });
                  }}
                  className={
                    'agent-tile flex h-10 min-w-0 select-none items-center gap-2 rounded-xl px-2.5 text-[13px] transition-colors ' +
                    (oddLast ? 'col-span-2 ' : '') +
                    (selected
                      ? 'border border-[color:var(--border-subtle)] bg-[var(--bg-control-active)] font-semibold text-[var(--text-primary)]'
                      : 'border border-[color:var(--border-subtle)] bg-[var(--bg-control)] font-medium text-[var(--text-primary)] hover:border-[color:var(--border-subtle)] hover:bg-[var(--bg-control-active)]')
                  }
                >
                  <AgentIcon agentId={agent.id} size={16} />
                  <span className="min-w-0 truncate">{name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="launcher-dock signal-dock grid grid-cols-3 gap-1 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] p-1">
          <button
            type="button"
            onClick={() => setUi({ artifacts: true })}
            data-active={ui.artifacts || undefined}
            className="launcher-dock-button flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
          >
            <AppIcon name="files" size={15} />
            Files
          </button>
          <button
            type="button"
            onClick={() => setUi({ plugins: true })}
            data-active={ui.plugins || undefined}
            className="launcher-dock-button flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
          >
            <AppIcon name="plug" size={14} />
            MCP
          </button>
          <Dropdown
            side="down"
            width={190}
            className="w-full"
            trigger={
              <button
                type="button"
                className="launcher-dock-button flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
              >
                <AppIcon name="moreH" size={14} />
                More
              </button>
            }
          >
            <MenuItem icon={<AppIcon motion="settings" size={12} />} onClick={() => setUi({ settings: true })}>
              Settings
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<AppIcon motion="refresh" size={12} />} onClick={() => window.location.reload()}>
              Reload window
            </MenuItem>
          </Dropdown>
        </div>
      </div>

      {/* workspace / session tree */}
      <div className="tile flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between px-3.5 pb-1.5 pt-3">
          <span className="text-[13px] font-medium text-[var(--text-secondary)]">Workspaces</span>
          <span className="text-[12px] tabular-nums text-[var(--text-muted)]">{workspaces.length}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {query && visibleGroups.length === 0 && (
            <div className="px-3 py-8 text-center text-[12px] font-medium leading-relaxed text-[var(--text-muted)]">
              No matching workspaces or sessions.
            </div>
          )}

          {groups.length === 0 && (
            <div className="px-3 py-8 text-center text-[12px] leading-relaxed text-[var(--text-secondary)]">
              No workspaces yet.
              <br />
              Add a folder to begin.
            </div>
          )}

          {visibleGroups.map(({ workspace, sessions: list }) => {
            const isCollapsed = collapsed.has(workspace.id);
            const selected = workspace.id === (draft.workspaceId ?? workspaces[0]?.id);
            return (
              <div key={workspace.id} className="mb-0.5">
                <button
                  type="button"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setWsMenu({ x: event.clientX, y: event.clientY, workspace });
                  }}
                  onClick={() => {
                    toggle(workspace.id);
                    setDraft({ workspaceId: workspace.id });
                  }}
                  className={cn(
                    'flex w-full items-center gap-1.5 rounded-md px-3 py-2 text-left transition-colors hover:bg-[var(--bg-control-active)]',
                    selected && !isCollapsed && 'workspace-header-active bg-[var(--bg-control-hover)]',
                  )}
                  title={workspace.path}
                >
                  <AppIcon
                    motion="arrowDown"
                    size={12}
                    active={!isCollapsed}
                    interaction="click-toggle"
                  />
                  {isCollapsed ? (
                    <AppIcon name="folder" size={14} />
                  ) : (
                    <AppIcon name="folderOpen" size={14} />
                  )}
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--text-primary)]">
                    {workspace.name}
                  </span>
                  <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-muted)]">
                    {list.length || ''}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="mb-1 ml-[15px] border-l border-[color:var(--border-subtle)] pl-1.5">
                    {list.length === 0 && (
                      <div className="px-2 py-1.5 text-[12px] text-[var(--text-muted)]">No sessions</div>
                    )}

                    {list.map((session) => {
                      const active = session.id === activeId;
                      const workspaceName =
                        workspaces.find((workspace) => workspace.id === session.workspaceId)?.name ??
                        'Workspace';
                      const cliTitle =
                        session.title.toLowerCase() === session.agentId.toLowerCase() ||
                        session.title === 'New session';
                      return (
                        <div
                          key={session.id}
                          onClick={() => app.selectSession(session.id)}
                          className={cn(
                            'group flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 transition-colors',
                            active ? 'bg-[var(--bg-control-active)]' : 'hover:bg-[var(--bg-control-active)]',
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className={cn(
                                'truncate text-[14px] leading-snug',
                                active ? 'text-[var(--text-primary)]' : 'text-[var(--text-primary)]',
                              )}
                            >
                              {session.title}
                            </div>
                            <div className="mt-[1px] truncate text-[12px] leading-snug text-[var(--text-muted)]">
                              {timeAgo(session.updatedAt)} · {cliTitle ? workspaceName : session.agentId}
                            </div>
                          </div>

                          {session.pinned && <AppIcon name="pin" size={10} />}

                          <div
                            className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <Dropdown
                              align="right"
                              width={184}
                              trigger={
                                <IconButton title="Session actions" size="sm">
                                  <AppIcon name="moreH" size={13} />
                                </IconButton>
                              }
                            >
                              <MenuItem
                                icon={<AppIcon name="pencil" size={12} />}
                                onClick={() => setRenameTarget(session)}
                              >
                                Rename
                              </MenuItem>
                              <MenuItem
                                icon={<AppIcon name="pin" size={12} />}
                                onClick={() => void app.togglePin(session.id)}
                              >
                                {session.pinned ? 'Unpin' : 'Pin'}
                              </MenuItem>
                              <MenuSeparator />
                              <MenuItem
                                icon={<AppIcon motion="trash2" size={12} />}
                                danger
                                onClick={() => setDeleteTarget(session)}
                              >
                                Delete
                              </MenuItem>
                            </Dropdown>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* daemon */}
      <Dropdown
        side="up"
        width={220}
        trigger={
          <button
            type="button"
            className="signal-dock tile flex w-full shrink-0 items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:border-[color:var(--border-active)]"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] text-[var(--text-primary)]">Local daemon</div>
              <div className="mt-[1px] truncate text-[12px] text-[var(--text-secondary)]">
                Online{version ? ` · v${version}` : ''}
              </div>
            </div>
            <AppIcon motion="settings" size={14} />
          </button>
        }
      >
        <MenuItem icon={<AppIcon motion="settings" size={12} />} onClick={() => setUi({ settings: true })}>
          Settings
        </MenuItem>
        <MenuItem icon={<AppIcon name="search" size={12} />} shortcut="Ctrl K" onClick={() => searchInput.current?.focus()}>
          Search sessions
        </MenuItem>
        <MenuItem
          icon={<AppIcon name="folderOpen" size={12} />}
          onClick={async () => {
            const picked = await window.hfcode?.pickFolder();
            if (picked) await app.addWorkspace(picked);
          }}
        >
          Add workspace folder…
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<AppIcon motion="refresh" size={12} />} onClick={() => window.location.reload()}>
          Reload window
        </MenuItem>
      </Dropdown>

      {wsMenu && (
        <WorkspaceContextMenu
          x={wsMenu.x}
          y={wsMenu.y}
          name={wsMenu.workspace.name}
          hasClipboard={Boolean(getFsClipboard())}
          onClose={() => setWsMenu(null)}
          onAction={(action) => void runWorkspaceAction(action)}
        />
      )}

      {wsPrompt && (
        <div
          className="modal-overlay fixed inset-0 z-[60] flex items-center justify-center bg-[var(--bg-canvas)]/80 p-6"
          onClick={() => !wsBusy && setWsPrompt(null)}
        >
          <div
            className="w-[330px] rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">
              {wsPrompt.kind === 'file' ? 'New file' : 'New folder'}
            </div>
            <div className="mt-1 text-[12px] font-medium text-[var(--text-muted)]">
              in {wsPrompt.workspace.name}
            </div>
            <input
              autoFocus
              value={wsPrompt.value}
              onChange={(event) =>
                setWsPrompt((current) => (current ? { ...current, value: event.target.value } : current))
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submitWorkspacePrompt();
                if (event.key === 'Escape') setWsPrompt(null);
              }}
              placeholder="Name"
              className="mt-3 h-9 w-full rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-3 text-[13px] font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[color:var(--border-subtle)]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={wsBusy}
                onClick={() => setWsPrompt(null)}
                className="h-8 rounded-lg px-3 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={wsBusy || !wsPrompt.value.trim()}
                onClick={() => void submitWorkspacePrompt()}
                className="h-8 rounded-lg bg-[var(--accent-primary)] px-3 text-[12.5px] font-semibold text-[var(--accent-primary-fg)] transition-colors hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      <RenameDialog
        open={renameTarget !== null}
        initial={renameTarget?.title ?? ''}
        onClose={() => setRenameTarget(null)}
        onSubmit={(value) => {
          if (renameTarget) void app.renameSession(renameTarget.id, value);
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete session"
        message={`“${deleteTarget?.title ?? ''}” and its chat history will be removed. The workspace files are not touched.`}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void app.deleteSession(deleteTarget.id);
        }}
      />
    </aside>
  );
}
