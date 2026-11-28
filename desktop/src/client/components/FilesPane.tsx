import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import { AppIcon } from './ui/AppIcon';
import { useApp } from '../store';
import { api, type FsEntry, type FsFile } from '../lib/api';
import { cn } from '../lib/format';
import FileContextMenu, { type FileMenuAction } from './FileContextMenu';
import { getFsClipboard, setFsClipboard } from '../lib/fsClipboard';

function fileAccent(name: string, dir: boolean): string {
  if (dir) return 'var(--text-primary)';
  const lower = name.toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.')) return 'var(--accent-success)';
  if (lower.endsWith('.json')) return 'var(--accent-warning)';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'var(--accent-info)';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) return '#F3DD9A';
  if (lower.endsWith('.md')) return '#93C5FD';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return '#C678DD';
  if (lower.endsWith('.html') || lower.endsWith('.svg')) return 'var(--danger-fg)';
  if (lower.endsWith('.log')) return 'var(--text-muted)';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return '#56B6C2';
  return 'var(--text-secondary)';
}

function parentOf(value: string): string {
  const normalized = value.replace(/[\\/]+$/, '');
  const index = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  return index > 0 ? normalized.slice(0, index) : normalized;
}

function joinPath(base: string, name: string): string {
  const separator = base.includes('\\') ? '\\' : '/';
  return `${base.replace(/[\\/]+$/, '')}${separator}${name}`;
}

function relativePath(pathValue: string, root: string): string {
  return pathValue
    .slice(root.replace(/[\\/]+$/, '').length)
    .replace(/^[\\/]+/, '')
    .replace(/\\/g, '/');
}

function TreeEntry({
  entry,
  depth,
  selected,
  refreshNonce,
  renamingPath,
  onSelect,
  onContext,
  onShortcut,
  onCommitRename,
  onCancelRename,
}: {
  entry: FsEntry;
  depth: number;
  selected?: string;
  refreshNonce: number;
  renamingPath: string;
  onSelect: (entry: FsEntry) => void;
  onContext: (event: React.MouseEvent, entry: FsEntry) => void;
  onShortcut: (entry: FsEntry, action: 'rename' | 'delete' | 'copy' | 'cut' | 'paste') => void;
  onCommitRename: (entry: FsEntry, name: string) => void;
  onCancelRename: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<FsEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const renaming = renamingPath === entry.path;
  const [renameValue, setRenameValue] = useState(entry.name);
  const renameInput = useRef<HTMLInputElement>(null);

  const loadChildren = async () => {
    setLoading(true);
    try {
      const result = await api.fsTree(entry.path);
      setChildren(result.entries);
      setError('');
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (refreshNonce > 0 && open) void loadChildren();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce]);

  useEffect(() => {
    if (!renaming) return;
    setRenameValue(entry.name);
    const frame = window.requestAnimationFrame(() => {
      renameInput.current?.focus();
      renameInput.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [renaming, entry.name]);

  const toggle = async () => {
    if (!entry.dir) {
      onSelect(entry);
      return;
    }
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (children || loading) return;
    await loadChildren();
  };

  return (
    <>
      {renaming ? (
        <div
          className="flex h-7 min-w-0 items-center gap-1.5"
          style={{ paddingLeft: 6 + depth * 12 }}
        >
          <span className="w-[11px] shrink-0" />
          <input
            ref={renameInput}
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                const next = renameValue.trim();
                if (next && next !== entry.name) onCommitRename(entry, next);
                else onCancelRename();
              }
              if (event.key === 'Escape') onCancelRename();
            }}
            onBlur={() => {
              const next = renameValue.trim();
              if (next && next !== entry.name) onCommitRename(entry, next);
              else onCancelRename();
            }}
            className="h-6 min-w-0 flex-1 rounded-md border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-1.5 text-[12.5px] font-medium text-[var(--text-primary)] outline-none"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void toggle()}
          onContextMenu={(event) => onContext(event, entry)}
          onKeyDown={(event) => {
            const mod = event.ctrlKey || event.metaKey;
            if (event.key === 'F2') {
              event.preventDefault();
              onShortcut(entry, 'rename');
            } else if (event.key === 'Delete') {
              event.preventDefault();
              onShortcut(entry, 'delete');
            } else if (mod && event.key.toLowerCase() === 'c') {
              event.preventDefault();
              onShortcut(entry, 'copy');
            } else if (mod && event.key.toLowerCase() === 'x') {
              event.preventDefault();
              onShortcut(entry, 'cut');
            } else if (mod && event.key.toLowerCase() === 'v') {
              event.preventDefault();
              onShortcut(entry, 'paste');
            }
          }}
          className={cn(
            'flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-1.5 text-left text-[12.5px] font-medium transition-colors focus:outline-none',
            selected === entry.path
              ? 'border border-[color:var(--border-active)] bg-[var(--bg-control-active)] text-[var(--accent-success)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]',
          )}
          style={{ paddingLeft: 6 + depth * 12 }}
          title={entry.path}
        >
          {entry.dir ? (
            <CaretRight
              size={11}
              weight="bold"
              className={cn('shrink-0 text-[var(--text-muted)] transition-transform', open && 'rotate-90')}
            />
          ) : (
            <span className="w-[11px] shrink-0" />
          )}
          <AppIcon
            name={entry.dir ? (open ? 'folderOpen' : 'folder') : 'fileCode'}
            size={14}
            color={fileAccent(entry.name, entry.dir)}
          />
          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        </button>
      )}

      {open && entry.dir && (
        <div>
          {loading && (
            <div
              className="py-1 text-[11.5px] font-medium text-[var(--text-muted)]"
              style={{ paddingLeft: 26 + depth * 12 }}
            >
              Loading…
            </div>
          )}
          {error && (
            <div
              className="py-1 pr-2 text-[11.5px] font-medium text-[var(--danger-fg)]"
              style={{ paddingLeft: 26 + depth * 12 }}
            >
              {error}
            </div>
          )}
          {children?.map((child) => (
            <TreeEntry
              key={child.path}
              entry={child}
              depth={depth + 1}
              selected={selected}
              refreshNonce={refreshNonce}
              renamingPath={renamingPath}
              onSelect={onSelect}
              onContext={onContext}
              onShortcut={onShortcut}
              onCommitRename={onCommitRename}
              onCancelRename={onCancelRename}
            />
          ))}
          {children?.length === 0 && !loading && (
            <div
              className="py-1 text-[11.5px] font-medium text-[var(--text-muted)]"
              style={{ paddingLeft: 26 + depth * 12 }}
            >
              Empty folder
            </div>
          )}
        </div>
      )}
    </>
  );
}

type PromptState =
  | { kind: 'create-file' | 'create-folder'; target: FsEntry; value: string }
  | { kind: 'delete'; target: FsEntry; value: '' };

export default function FilesPane({ rootPath }: { rootPath: string }) {
  const { activeSession, createSession, sendInput, toast } = useApp();
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [treeError, setTreeError] = useState('');
  const [loadingTree, setLoadingTree] = useState(false);
  const [file, setFile] = useState<FsFile | null>(null);
  const [draft, setDraft] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [renamingPath, setRenamingPath] = useState('');
  const [clipboard, setClipboardState] = useState<{ path: string; mode: 'copy' | 'cut' } | null>(
    getFsClipboard,
  );
  const setClipboard = (next: { path: string; mode: 'copy' | 'cut' } | null) => {
    setFsClipboard(next);
    setClipboardState(next);
  };
  const [menu, setMenu] = useState<{ x: number; y: number; target: FsEntry } | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [promptBusy, setPromptBusy] = useState(false);
  const lineRef = useRef<HTMLPreElement>(null);

  const rootEntry = useMemo<FsEntry>(
    () => ({ name: rootPath.split(/[\\/]/).filter(Boolean).pop() ?? 'Workspace', path: rootPath, dir: true, size: 0 }),
    [rootPath],
  );

  const loadTree = async () => {
    if (!rootPath) return;
    setLoadingTree(true);
    try {
      const result = await api.fsTree(rootPath);
      setEntries(result.entries);
      setTreeError('');
    } catch (caught) {
      setTreeError((caught as Error).message);
    } finally {
      setLoadingTree(false);
    }
  };

  useEffect(() => {
    setFile(null);
    setDraft('');
    setFileError('');
  }, [rootPath]);

  useEffect(() => {
    void loadTree();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootPath, refreshNonce]);

  const refreshTree = () => setRefreshNonce((value) => value + 1);

  const openFilePath = async (pathValue: string) => {
    setLoadingFile(true);
    setFileError('');
    try {
      const next = await api.fsFile(pathValue);
      setFile(next);
      setDraft(next.content);
    } catch (caught) {
      setFile(null);
      setFileError((caught as Error).message);
    } finally {
      setLoadingFile(false);
    }
  };

  const openFile = async (entry: FsEntry) => {
    if (entry.dir) return;
    await openFilePath(entry.path);
  };

  useEffect(() => {
    const openRequested = (event: Event) => {
      const pathValue = (event as CustomEvent<string>).detail;
      if (pathValue) void openFilePath(pathValue);
    };
    const refreshRequested = () => refreshTree();
    window.addEventListener('hfcode:open-file', openRequested);
    window.addEventListener('hfcode:fs-refresh', refreshRequested);
    return () => {
      window.removeEventListener('hfcode:open-file', openRequested);
      window.removeEventListener('hfcode:fs-refresh', refreshRequested);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootPath]);

  const save = async () => {
    if (!file || file.binary || file.tooLarge || saving) return;
    setSaving(true);
    try {
      const result = await api.fsWrite(file.path, draft);
      setFile({ ...file, content: draft, size: result.size });
    } catch (caught) {
      setFileError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const closeFile = () => {
    setFile(null);
    setDraft('');
    setFileError('');
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied.`, 'info');
    } catch {
      toast('Copy failed.', 'error');
    }
  };

  const runMenuAction = async (action: FileMenuAction) => {
    if (!menu) return;
    const target = menu.target;
    const directory = target.dir ? target.path : parentOf(target.path);
    switch (action) {
      case 'new-file':
        setPrompt({ kind: 'create-file', target, value: '' });
        break;
      case 'new-folder':
        setPrompt({ kind: 'create-folder', target, value: '' });
        break;
      case 'reveal':
        await api.fsReveal(target.path).catch((error: Error) => toast(error.message, 'error'));
        break;
      case 'open-terminal': {
        window.dispatchEvent(new CustomEvent('hfcode:terminal-mode'));
        if (!activeSession) {
          toast('Open a session first.', 'error');
          break;
        }
        await createSession({ workspaceId: activeSession.workspaceId, agentId: 'powershell' });
        window.setTimeout(() => sendInput(`cd "${directory}"\r`), 1000);
        break;
      }
      case 'cut':
        setClipboard({ path: target.path, mode: 'cut' });
        break;
      case 'copy':
        setClipboard({ path: target.path, mode: 'copy' });
        break;
      case 'paste':
        if (!clipboard) break;
        try {
          await api.fsCopy(clipboard.path, directory, clipboard.mode);
          if (clipboard.mode === 'cut') setClipboard(null);
          refreshTree();
        } catch (error) {
          toast(`Paste failed: ${(error as Error).message}`, 'error');
        }
        break;
      case 'copy-path':
        await copyText(target.path, 'Path');
        break;
      case 'copy-relative':
        await copyText(relativePath(target.path, rootPath), 'Relative path');
        break;
      case 'add-chat':
        window.dispatchEvent(
          new CustomEvent('hfcode:composer-insert', {
            detail: relativePath(target.path, rootPath),
          }),
        );
        break;
      case 'rename':
        setRenamingPath(target.path);
        break;
      case 'delete':
        setPrompt({ kind: 'delete', target, value: '' });
        break;
    }
  };

  const handleShortcut = (
    entry: FsEntry,
    action: 'rename' | 'delete' | 'copy' | 'cut' | 'paste',
  ) => {
    setMenu({ x: 0, y: 0, target: entry });
    void (async () => {
      setMenu(null);
      if (action === 'rename') setRenamingPath(entry.path);
      else if (action === 'delete') setPrompt({ kind: 'delete', target: entry, value: '' });
      else if (action === 'copy') setClipboard({ path: entry.path, mode: 'copy' });
      else if (action === 'cut') setClipboard({ path: entry.path, mode: 'cut' });
      else if (action === 'paste' && clipboard) {
        const directory = entry.dir ? entry.path : parentOf(entry.path);
        try {
          await api.fsCopy(clipboard.path, directory, clipboard.mode);
          if (clipboard.mode === 'cut') setClipboard(null);
          refreshTree();
        } catch (error) {
          toast(`Paste failed: ${(error as Error).message}`, 'error');
        }
      }
    })();
  };

  const commitRename = async (entry: FsEntry, name: string) => {
    setRenamingPath('');
    const nextPath = joinPath(parentOf(entry.path), name);
    try {
      await api.fsRename(entry.path, nextPath);
      if (file?.path === entry.path) await openFilePath(nextPath);
      refreshTree();
    } catch (error) {
      toast(`Rename failed: ${(error as Error).message}`, 'error');
    }
  };

  const submitPrompt = async () => {
    if (!prompt || promptBusy) return;
    const target = prompt.target;
    const directory = target.dir ? target.path : parentOf(target.path);
    setPromptBusy(true);
    try {
      if (prompt.kind === 'delete') {
        await api.fsDelete(target.path);
        if (file && (file.path === target.path || file.path.startsWith(`${target.path}\\`) || file.path.startsWith(`${target.path}/`))) {
          closeFile();
        }
        refreshTree();
        setPrompt(null);
      } else {
        const name = prompt.value.trim();
        if (!name) return;
        const targetPath = joinPath(directory, name);
        await api.fsCreate(targetPath, prompt.kind === 'create-file' ? 'file' : 'folder');
        refreshTree();
        setPrompt(null);
        if (prompt.kind === 'create-file') await openFilePath(targetPath);
      }
    } catch (error) {
      toast(
        `${prompt.kind === 'delete' ? 'Delete' : 'Create'} failed: ${(error as Error).message}`,
        'error',
      );
    } finally {
      setPromptBusy(false);
    }
  };

  const relative = file
    ? relativePath(file.path, rootPath) || file.path.split(/[\\/]/).pop() || file.path
    : '';
  const dirty = Boolean(file && !file.binary && !file.tooLarge && draft !== file.content);
  const lineCount = draft ? draft.split('\n').length : 1;

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div className="flex w-64 shrink-0 flex-col border-r border-[color:var(--border-subtle)]">
        <div
          className="flex h-9 shrink-0 items-center gap-1.5 border-b border-[color:var(--border-subtle)] px-2.5"
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({ x: event.clientX, y: event.clientY, target: rootEntry });
          }}
        >
          <AppIcon name="folderOpen" size={13} />
          <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text-muted)]">
            {rootEntry.name}
          </span>
          <button
            type="button"
            title="Refresh tree"
            onClick={() => void loadTree()}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-control)] hover:text-[var(--text-primary)]"
          >
            <AppIcon motion="refresh" size={12} active={loadingTree} />
          </button>
        </div>

        <div
          className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-1.5 py-2"
          onContextMenu={(event) => {
            event.preventDefault();
            setMenu({ x: event.clientX, y: event.clientY, target: rootEntry });
          }}
        >
          {treeError && (
            <div className="px-2 py-3 text-[12px] font-medium text-[var(--danger-fg)]">{treeError}</div>
          )}
          {!treeError && entries.length === 0 && !loadingTree && (
            <div className="px-2 py-3 text-[12px] font-medium text-[var(--text-muted)]">Folder is empty</div>
          )}
          {entries.map((entry) => (
            <TreeEntry
              key={entry.path}
              entry={entry}
              depth={0}
              selected={file?.path}
              refreshNonce={refreshNonce}
              renamingPath={renamingPath}
              onSelect={(item) => void openFile(item)}
              onContext={(event, target) => {
                event.preventDefault();
                event.stopPropagation();
                setMenu({ x: event.clientX, y: event.clientY, target });
              }}
              onShortcut={handleShortcut}
              onCommitRename={(target, name) => void commitRename(target, name)}
              onCancelRename={() => setRenamingPath('')}
            />
          ))}
        </div>
      </div>

      <div className="glass-surface flex min-w-0 flex-1 flex-col bg-[var(--bg-terminal)]">
        {file ? (
          <>
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-[color:var(--border-subtle)] px-3">
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                {relative}
              </span>
              {dirty && <span className="shrink-0 text-[11.5px] font-medium text-[var(--accent-warning)]">Edited</span>}
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={() => void save()}
                className="flex h-7 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 text-[12px] font-semibold text-[var(--accent-primary-fg)] transition-colors hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <AppIcon name="save" size={12} color="var(--accent-primary-fg)" />
                Save
              </button>
              <button
                type="button"
                aria-label="Close file"
                onClick={closeFile}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-control)] hover:text-[var(--text-primary)]"
              >
                <AppIcon name="xmark" size={13} />
              </button>
            </div>

            {fileError && (
              <div className="border-b border-[color:var(--border-subtle)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] font-medium text-[var(--danger-fg)]">
                {fileError}
              </div>
            )}

            {file.binary || file.tooLarge ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <AppIcon name="fileCode" size={26} color="#7A7A7A" />
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  {file.binary ? 'Binary file' : 'File is too large to preview'}
                </div>
                <div className="text-[12px] font-medium text-[var(--text-muted)]">
                  {file.binary
                    ? 'This file cannot be shown as text.'
                    : `${(file.size / 1024 / 1024).toFixed(1)} MB exceeds the 2 MB editor limit.`}
                </div>
              </div>
            ) : loadingFile ? (
              <div className="flex flex-1 items-center justify-center text-[12.5px] font-medium text-[var(--text-muted)]">
                Loading file…
              </div>
            ) : (
              <div className="no-scrollbar flex min-h-0 flex-1 overflow-auto">
                <pre
                  ref={lineRef}
                  aria-hidden="true"
                  className="shrink-0 select-none py-3 pl-3 pr-3 text-right text-[12px] leading-[1.6] tabular-nums text-[var(--text-muted)]"
                  style={{ fontFamily: "'JetBrains Mono', Consolas, monospace" }}
                >
                  {Array.from({ length: lineCount }, (_, index) => index + 1).join('\n')}
                </pre>
                <textarea
                  value={draft}
                  spellCheck={false}
                  onChange={(event) => setDraft(event.target.value)}
                  onScroll={(event) => {
                    if (lineRef.current) lineRef.current.scrollTop = event.currentTarget.scrollTop;
                  }}
                  className="min-h-full min-w-0 flex-1 resize-none bg-transparent py-3 pr-4 text-[12px] leading-[1.6] text-[var(--text-primary)] outline-none"
                  style={{ fontFamily: "'JetBrains Mono', Consolas, monospace" }}
                />
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center px-8 text-center text-[13px] font-medium text-[var(--text-muted)]">
            Select a file from the folder tree to view or edit
          </div>
        )}
      </div>

      {menu && (
        <FileContextMenu
          x={menu.x}
          y={menu.y}
          target={menu.target}
          hasClipboard={Boolean(clipboard)}
          folderOnly={menu.target.path === rootPath}
          onClose={() => setMenu(null)}
          onAction={(action) => void runMenuAction(action)}
        />
      )}

      {prompt && (
        <div
          className="modal-overlay fixed inset-0 z-[60] flex items-center justify-center bg-[var(--bg-canvas)]/80 p-6"
          onClick={() => !promptBusy && setPrompt(null)}
        >
          <div
            className="w-[330px] rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">
              {prompt.kind === 'delete'
                ? `Delete ${prompt.target.name}?`
                : prompt.kind === 'create-folder'
                  ? 'New folder'
                  : 'New file'}
            </div>
            {prompt.kind === 'delete' ? (
              <p className="mt-1.5 text-[12.5px] font-medium text-[var(--text-secondary)]">
                This removes the item from disk. This cannot be undone.
              </p>
            ) : (
              <input
                autoFocus
                value={prompt.value}
                onChange={(event) =>
                  setPrompt((current) =>
                    current && current.kind !== 'delete'
                      ? { ...current, value: event.target.value }
                      : current,
                  )
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void submitPrompt();
                  if (event.key === 'Escape') setPrompt(null);
                }}
                placeholder="Name"
                className="mt-3 h-9 w-full rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-3 text-[13px] font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[color:var(--border-subtle)]"
              />
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={promptBusy}
                onClick={() => setPrompt(null)}
                className="h-8 rounded-lg px-3 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={promptBusy || (prompt.kind !== 'delete' && !prompt.value.trim())}
                onClick={() => void submitPrompt()}
                className={cn(
                  'h-8 rounded-lg px-3 text-[12.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                  prompt.kind === 'delete'
                    ? 'bg-[var(--danger-bg)] text-[var(--danger-fg)] hover:bg-[var(--danger-bg)]'
                    : 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] hover:bg-[var(--accent-primary-hover)]',
                )}
              >
                {prompt.kind === 'delete' ? 'Delete' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
