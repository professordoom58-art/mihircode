import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppIcon } from './ui/AppIcon';
import { useApp } from '../store';
import { cn } from '../lib/format';
import { Dropdown, IconButton, MenuItem, MenuLabel, MenuSeparator } from './ui';
import { CaretRight, Globe, MagnifyingGlass, Terminal } from '@phosphor-icons/react';
import { api, type FsEntry } from '../lib/api';
import { ConfirmDialog, RenameDialog } from './dialogs';

const THEMES = [
  { id: 'bento-ui', label: 'Bento' },
  { id: 'matrix-ui', label: 'Matrix' },
  { id: 'neo-brutalism', label: 'Neo-Brutalism' },
  { id: 'liquid-glass', label: 'Liquid Glass' },
] as const;

type ThemeId = (typeof THEMES)[number]['id'];

function WindowControls() {
  const bridge = window.hfcode;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    void bridge.isMaximized().then(setMaximized).catch(() => undefined);
    return bridge.onWindowState((state) => setMaximized(state.maximized));
  }, [bridge]);

  const base = 'window-control no-drag flex h-full w-[44px] items-center justify-center text-muted transition-colors';

  return (
    <div className="window-controls no-drag ml-2 flex h-full items-stretch border-l border-edge">
      <button
        type="button"
        aria-label="Minimize"
        onClick={() => bridge?.minimize()}
        className={cn(base, 'hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]')}
      >
        <AppIcon name="minus" size={16} />
      </button>
      <button
        type="button"
        aria-label="Maximize"
        onClick={() => bridge?.maximize()}
        className={cn(base, 'hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]')}
      >
        <AppIcon name={maximized ? 'cornersIn' : 'square'} size={16} />
      </button>
      <button
        type="button"
        aria-label="Close"
        onClick={() => bridge?.close()}
        className={cn(base, 'window-control-close rounded-tr-[21px] hover:bg-[var(--danger-bg)] hover:text-[var(--danger-fg)]')}
      >
        <AppIcon name="xmark" size={16} />
      </button>
    </div>
  );
}

export default function TitleBar() {
  const app = useApp();
  const {
    ui,
    setUi,
    activeSession,
    activeId,
    workspaces,
    draft,
    sessions,
    connected,
    setDraft,
    selectSession,
    createSession,
  } = app;
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = window.localStorage.getItem('hfcode.theme');
    if (saved === 'verdant') return 'matrix-ui';
    if (saved === 'matrix-ui' || saved === 'neo-brutalism' || saved === 'liquid-glass') return saved;
    return 'bento-ui';
  });
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [fileHits, setFileHits] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [version, setVersion] = useState('1.0.0');
  const [brandPos, setBrandPos] = useState({ left: 16, top: 56 });
  const searchWrap = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const brandButton = useRef<HTMLButtonElement>(null);
  const brandMenu = useRef<HTMLDivElement>(null);
  const themeMenu = useRef<HTMLDivElement>(null);
  const [searchPos, setSearchPos] = useState({ left: 0, top: 0 });

  const searchWorkspace =
    activeSession?.workspacePath ??
    workspaces.find((item) => item.id === (draft.workspaceId ?? activeSession?.workspaceId))?.path;

  const openSearch = () => {
    setUi({ search: true });
    setSearchOpen(true);
    window.requestAnimationFrame(() => searchInput.current?.focus());
  };

  const closeSearch = () => {
    setUi({ search: false });
    setSearchOpen(false);
    setQuery('');
    searchInput.current?.blur();
  };

  useEffect(() => {
    if (ui.search) openSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.search]);

  useEffect(() => {
    if (!searchOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Element;
      if (
        searchWrap.current &&
        !searchWrap.current.contains(target as Node) &&
        !target.closest('.search-results')
      ) {
        closeSearch();
      }
    };
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const place = () => {
      const rect = searchWrap.current?.getBoundingClientRect();
      if (!rect) return;
      setSearchPos({
        left: Math.max(8, Math.min(rect.left + rect.width / 2 - 180, window.innerWidth - 368)),
        top: rect.bottom + 8,
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [searchOpen]);

  useEffect(() => {
    const q = query.trim();
    if (!q || !searchWorkspace) {
      setFileHits([]);
      setScanning(false);
      return;
    }
    let cancelled = false;
    setScanning(true);
    const timer = window.setTimeout(() => {
      const hits: string[] = [];
      const scan = async (directory: string, depth: number) => {
        if (cancelled || hits.length >= 24 || depth > 2) return;
        try {
          const result = await api.fsTree(directory);
          const directories: FsEntry[] = [];
          for (const entry of result.entries) {
            if (cancelled) return;
            if (entry.dir) directories.push(entry);
            else if (entry.name.toLowerCase().includes(q.toLowerCase())) hits.push(entry.path);
            if (hits.length >= 24) break;
          }
          for (const directoryEntry of directories.slice(0, 8)) {
            await scan(directoryEntry.path, depth + 1);
          }
        } catch {
          /* unreadable directory */
        }
      };
      void scan(searchWorkspace, 0).finally(() => {
        if (!cancelled) {
          setFileHits([...hits]);
          setScanning(false);
        }
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, searchWorkspace]);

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

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('hfcode.theme', theme);
    window.dispatchEvent(new CustomEvent('hfcode:theme', { detail: theme }));
  }, [theme]);

  useEffect(() => {
    if (!aboutOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAboutOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aboutOpen]);

  useEffect(() => {
    if (!brandOpen) return;
    setThemeOpen(false);
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        !brandButton.current?.contains(target) &&
        !brandMenu.current?.contains(target) &&
        !themeMenu.current?.contains(target)
      ) {
        setBrandOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBrandOpen(false);
        setThemeOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [brandOpen]);

  const openBrandMenu = () => {
    const rect = brandButton.current?.getBoundingClientRect();
    if (rect) setBrandPos({ left: Math.max(8, rect.left), top: rect.bottom + 6 });
    setBrandOpen((open) => !open);
  };

  const q = query.trim().toLowerCase();
  const sessionHits = q
    ? sessions
        .filter(
          (session) =>
            session.title.toLowerCase().includes(q) ||
            session.agentId.toLowerCase().includes(q),
        )
        .slice(0, 6)
    : [];
  const workspaceHits = q
    ? workspaces
        .filter(
          (workspace) =>
            workspace.name.toLowerCase().includes(q) ||
            workspace.path.toLowerCase().includes(q),
        )
        .slice(0, 4)
    : [];
  const hasResults = sessionHits.length + workspaceHits.length + fileHits.length > 0;

  const jumpToWorkspace = (workspaceId: string) => {
    setDraft({ workspaceId });
    const first = sessions
      .filter((session) => session.workspaceId === workspaceId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    selectSession(first?.id ?? null);
    closeSearch();
  };

  const jumpToFile = async (pathValue: string) => {
    setUi({ stage: 'files' });
    closeSearch();
    if (
      !activeSession ||
      !searchWorkspace ||
      !pathValue.toLowerCase().startsWith(searchWorkspace.toLowerCase())
    ) {
      const workspace = workspaces.find((item) =>
        pathValue.toLowerCase().startsWith(item.path.toLowerCase()),
      );
      if (!workspace) return;
      await createSession({ workspaceId: workspace.id, agentId: 'powershell' });
    }
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('hfcode:open-file', { detail: pathValue }));
    }, 900);
  };

  const workName =
    workspaces.find((item) => item.id === (activeSession?.workspaceId ?? draft.workspaceId))?.name ??
    'Workspace';
  const title = activeSession?.title ?? (activeSession?.agentId === 'powershell' ? 'shell' : activeSession?.agentId ?? 'Shell');
  const workspacePath =
    activeSession?.workspacePath ?? workspaces.find((item) => item.id === draft.workspaceId)?.path;

  return (
    <header className="titlebar drag relative z-40 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center rounded-bento border border-edge bg-tile">
      {/* brand */}
      <div className="no-drag flex min-w-0 items-center justify-self-start pl-4 pr-3">
        <button
          ref={brandButton}
          type="button"
          aria-label="mihircode menu"
          onClick={openBrandMenu}
          className="flex items-baseline gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[var(--bg-control)]"
        >
          <span className="text-[15px] font-semibold leading-none tracking-[-0.02em] text-[var(--text-primary)]">
            mihircode
          </span>
          <span className="text-[13px] leading-none text-[var(--text-muted)]">/</span>
          <span className="text-[12px] leading-none text-[var(--text-secondary)]">Agent Station</span>
        </button>
      </div>

      {/* true-centered session identity */}
      <div className="flex max-w-[52vw] min-w-0 items-center justify-center justify-self-center px-3 text-center">
        <Dropdown
          width={250}
          trigger={
            <button
              type="button"
              className="center-switcher inline-flex min-w-0 items-center gap-2 rounded-chip px-2 py-1 text-center transition-colors hover:bg-subtile"
            >
              <span className="block max-w-[44vw] truncate text-[14px] font-semibold leading-tight text-[var(--text-primary)]">
                {workName} <span className="text-[var(--text-muted)]">/</span> {title}
              </span>
              <AppIcon name="chevronDown" size={12} />
            </button>
          }
        >
          <MenuLabel>Session</MenuLabel>
          <MenuItem icon={<AppIcon name="pencil" size={12} />} onClick={() => setRenameOpen(true)} disabled={!activeId}>
            Rename
          </MenuItem>
          <MenuItem
            icon={<AppIcon motion="copy" size={12} />}
            onClick={() => activeId && void app.duplicateSession(activeId)}
            disabled={!activeId}
          >
            Duplicate
          </MenuItem>
          <MenuItem
            icon={<AppIcon name="pin" size={12} />}
            onClick={() => activeId && void app.togglePin(activeId)}
            disabled={!activeId}
          >
            {activeSession?.pinned ? 'Unpin' : 'Pin'}
          </MenuItem>
          <MenuItem icon={<AppIcon name="search" size={12} />} shortcut="Ctrl K" onClick={openSearch}>
            Search sessions
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<AppIcon motion="trash2" size={12} />}
            danger
            disabled={!activeId}
            onClick={() => setDeleteOpen(true)}
          >
            Delete
          </MenuItem>
        </Dropdown>
        <div ref={searchWrap} className="relative flex min-w-0 items-center gap-1">
          <button
            type="button"
            aria-label="Search sessions and workspaces"
            title="Search sessions and workspaces"
            onClick={(event) => {
              event.stopPropagation();
              if (searchOpen) closeSearch();
              else openSearch();
            }}
            className={cn(
              'no-drag flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]',
              searchOpen && 'bg-[var(--bg-control-hover)] text-[var(--text-primary)]',
            )}
          >
            <MagnifyingGlass size={16} />
          </button>

          <div
            className={cn(
              'no-drag flex h-8 items-center gap-1.5 overflow-hidden rounded-lg border bg-[var(--bg-recessed)] transition-all duration-200 ease-out',
              searchOpen
                ? 'pointer-events-auto ml-1.5 w-64 border-[color:var(--border-subtle)] px-2.5 opacity-100'
                : 'pointer-events-none ml-0 w-0 border-transparent px-0 opacity-0',
            )}
          >
                <input
                  ref={searchInput}
                  tabIndex={searchOpen ? 0 : -1}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') closeSearch();
                    if (event.key === 'Enter') {
                      if (sessionHits[0]) {
                        selectSession(sessionHits[0].id);
                        closeSearch();
                      } else if (workspaceHits[0]) {
                        jumpToWorkspace(workspaceHits[0].id);
                      } else if (fileHits[0]) {
                        void jumpToFile(fileHits[0]);
                      }
                    }
                  }}
                  placeholder="Search sessions, folders, files"
                  className="min-w-0 flex-1 bg-transparent text-[12.5px] font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
                  >
                    <AppIcon name="xmark" size={11} />
                  </button>
                )}
              </div>

              {createPortal(
                <div
                  className={cn(
                    'search-results glass-menu fixed z-[80] max-h-[360px] w-[360px] origin-top overflow-y-auto rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 text-left shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)] transition-all duration-150 ease-out',
                    searchOpen && q
                      ? 'pointer-events-auto scale-100 opacity-100'
                      : 'pointer-events-none scale-95 opacity-0',
                  )}
                  style={{ left: searchPos.left, top: searchPos.top }}
                >
                  {sessionHits.length > 0 && (
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                      Sessions
                    </div>
                  )}
                  {sessionHits.map((session) => (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => {
                        selectSession(session.id);
                        closeSearch();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
                    >
                      <AppIcon name="terminal" size={13} />
                      <span className="min-w-0 flex-1 truncate">{session.title}</span>
                      <span className="max-w-[90px] shrink-0 truncate text-[11.5px] text-[var(--text-muted)]">
                        {session.agentId}
                      </span>
                    </button>
                  ))}

                  {workspaceHits.length > 0 && (
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                      Workspaces
                    </div>
                  )}
                  {workspaceHits.map((workspace) => (
                    <button
                      key={workspace.id}
                      type="button"
                      onClick={() => jumpToWorkspace(workspace.id)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
                    >
                      <AppIcon name="folder" size={13} />
                      <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                      <span className="max-w-[160px] shrink-0 truncate text-[11.5px] text-[var(--text-muted)]">
                        {workspace.path}
                      </span>
                    </button>
                  ))}

                  {fileHits.length > 0 && (
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                      Files
                    </div>
                  )}
                  {fileHits.map((pathValue) => (
                    <button
                      key={pathValue}
                      type="button"
                      onClick={() => void jumpToFile(pathValue)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
                    >
                      <AppIcon name="files" size={13} />
                      <span className="min-w-0 flex-1 truncate">
                        {pathValue.split(/[\\/]/).pop()}
                      </span>
                      <span className="max-w-[190px] shrink-0 truncate text-[11.5px] text-[var(--text-muted)]">
                        {pathValue.replace(searchWorkspace ?? '', '').replace(/^[\\/]+/, '')}
                      </span>
                    </button>
                  ))}

                  {q && !hasResults && (
                    <div className="px-3 py-3 text-[12.5px] font-medium text-[var(--text-muted)]">
                      {scanning ? 'Searching files…' : 'No matches found.'}
                    </div>
                  )}
                </div>,
                document.body,
              )}
          </div>
        </div>

      {/* utilities + window controls */}
      <div className="no-drag flex h-full items-stretch justify-self-end pr-1">
        <div className="titlebar-actions flex items-center gap-0.5 px-2">
          <button
            type="button"
            title={ui.stage === 'preview' ? 'Back to terminal' : 'Web preview'}
            aria-label="Web preview"
            onClick={() =>
              setUi({ stage: ui.stage === 'preview' ? 'terminal' : 'preview' })
            }
            className="titlebar-action no-drag flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] focus:outline-none data-[active=true]:bg-[var(--bg-control)] data-[active=true]:text-[var(--text-primary)]"
            data-active={ui.stage === 'preview'}
            style={
              ui.stage === 'preview'
                ? { background: 'var(--bg-control)', color: 'var(--text-primary)' }
                : undefined
            }
          >
            <Globe size={16} />
          </button>
          <button
            type="button"
            title="Terminal"
            aria-label="Terminal"
            onClick={() => {
              setUi({ stage: 'terminal' });
              if (!activeId) {
                void app.createSession({
                  workspaceId: activeSession?.workspaceId ?? workspaces[0]?.id,
                  agentId: 'powershell',
                });
              }
            }}
            className="titlebar-action no-drag flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] focus:outline-none data-[active=true]:bg-[var(--bg-control)] data-[active=true]:text-[var(--text-primary)]"
            data-active={ui.stage === 'terminal'}
            style={ui.stage === 'terminal' ? { background: 'var(--bg-control)', color: 'var(--text-primary)' } : undefined}
          >
            <Terminal size={16} />
          </button>
          <IconButton
            title="Toggle sidebar"
            className="titlebar-action"
            active={ui.sidebar}
            onClick={() => setUi({ sidebar: !ui.sidebar })}
          >
            <AppIcon name="sidebarLeft" size={15} />
          </IconButton>
          <IconButton
            title="Toggle inspector"
            className="titlebar-action"
            active={ui.inspector}
            onClick={() => setUi({ inspector: !ui.inspector })}
          >
            <AppIcon name="sidebarRight" size={15} />
          </IconButton>

          <Dropdown
            align="right"
            width={214}
            trigger={
              <IconButton title="More" className="titlebar-action">
                <AppIcon name="moreH" size={16} />
              </IconButton>
            }
          >
            <MenuItem icon={<AppIcon name="gitCompare" size={12} />} onClick={() => setUi({ gitView: !ui.gitView })}>
              Git diff
            </MenuItem>
            <MenuItem
              icon={<AppIcon name="folder" size={12} />}
              onClick={() => {
                if (workspacePath) void window.hfcode?.openPath(workspacePath);
              }}
            >
              Open workspace folder
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<AppIcon motion="settings" size={12} />} onClick={() => setUi({ settings: true })}>
              Settings
            </MenuItem>
            <MenuItem icon={<AppIcon motion="refresh" size={12} />} onClick={() => window.location.reload()}>
              Reload window
            </MenuItem>
          </Dropdown>
        </div>

        <WindowControls />
      </div>

      {brandOpen &&
        createPortal(
          <div
            ref={brandMenu}
            role="menu"
            style={{ left: brandPos.left, top: brandPos.top }}
            className="glass-menu fixed z-50 w-52 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 text-[13px] font-medium text-[var(--text-primary)] shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              onMouseEnter={() => setThemeOpen(true)}
              onClick={() => setThemeOpen((open) => !open)}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
            >
              <span>Theme</span>
              <CaretRight size={13} weight="regular" className="text-[var(--text-muted)]" />
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setUi({ settings: true });
                setBrandOpen(false);
              }}
              className="flex w-full items-center px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
            >
              Settings
            </button>

            <div className="my-1 border-t border-[color:var(--border-subtle)]" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setAboutOpen(true);
                setBrandOpen(false);
              }}
              className="flex w-full items-center px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
            >
              About mihircode
            </button>
          </div>,
          document.body,
        )}

      {brandOpen &&
        themeOpen &&
        createPortal(
          <div
            ref={themeMenu}
            role="menu"
            className="glass-menu fixed z-50 w-48 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 shadow-lg"
            style={{ left: brandPos.left + 212, top: brandPos.top }}
          >
            {THEMES.map((option) => (
              <button
                key={option.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setTheme(option.id);
                  setBrandOpen(false);
                  setThemeOpen(false);
                }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-control-active)]"
              >
                <span>{option.label}</span>
                {theme === option.id && <AppIcon name="checkmark" size={12} />}
              </button>
            ))}
          </div>,
          document.body,
        )}

      {aboutOpen &&
        createPortal(
        <div
          className="modal-overlay fixed inset-0 z-[70] flex items-center justify-center bg-[var(--bg-canvas)]/80 p-6"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          onClick={() => setAboutOpen(false)}
        >
          <div
            className="modal-surface w-[340px] rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="text-[17px] font-semibold text-[var(--text-primary)]">mihircode</div>
            <div className="mt-0.5 text-[13px] font-medium text-[var(--text-secondary)]">Agent Station</div>
            <div className="mt-4 flex items-center justify-between border-t border-[color:var(--border-subtle)] pt-3 text-[12.5px] font-medium">
              <span className="text-[var(--text-muted)]">Version</span>
              <span className="tabular-nums text-[var(--text-primary)]">v{version}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[12.5px] font-medium">
              <span className="text-[var(--text-muted)]">Local daemon</span>
              <span className={connected ? 'text-[var(--accent-success)]' : 'text-[var(--text-muted)]'}>
                {connected ? 'Online' : 'Offline'}
              </span>
            </div>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setAboutOpen(false);
              }}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="mt-5 h-8 w-full cursor-pointer rounded-lg bg-[var(--bg-control)] text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
            >
              Close
            </button>
          </div>
        </div>,
        document.body,
      )}

      <RenameDialog
        open={renameOpen}
        initial={activeSession?.title ?? ''}
        onClose={() => setRenameOpen(false)}
        onSubmit={(value) => {
          if (activeId) void app.renameSession(activeId, value);
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="Delete session"
        message={`“${title}” and its chat history will be removed. The workspace files are not touched.`}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => {
          if (activeId) void app.deleteSession(activeId);
        }}
      />
    </header>
  );
}
