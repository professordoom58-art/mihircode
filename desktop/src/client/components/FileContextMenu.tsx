import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/format';
import type { FsEntry } from '../lib/api';

export type FileMenuAction =
  | 'new-file'
  | 'new-folder'
  | 'reveal'
  | 'open-terminal'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'copy-path'
  | 'copy-relative'
  | 'add-chat'
  | 'rename'
  | 'delete';

interface MenuItemProps {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

function MenuItem({ label, shortcut, disabled, danger, onClick }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] font-medium transition-colors',
        disabled
          ? 'cursor-not-allowed text-[var(--text-muted)]'
          : danger
            ? 'cursor-pointer text-[var(--danger-fg)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger-fg)]'
            : 'cursor-pointer text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]',
      )}
    >
      <span className="truncate">{label}</span>
      {shortcut && (
        <span className="ml-4 shrink-0 text-[11.5px] font-medium text-[var(--text-muted)]">{shortcut}</span>
      )}
    </button>
  );
}

export default function FileContextMenu({
  x,
  y,
  target,
  hasClipboard,
  folderOnly = false,
  onClose,
  onAction,
}: {
  x: number;
  y: number;
  target: FsEntry;
  hasClipboard: boolean;
  folderOnly?: boolean;
  onClose: () => void;
  onAction: (action: FileMenuAction) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const node = menu.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const margin = 8;
    setPosition({
      left: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
      top: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
    });
  }, [x, y]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onScroll = () => onClose();
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const run = (action: FileMenuAction) => {
    onClose();
    onAction(action);
  };

  return createPortal(
    <div
      ref={menu}
      role="menu"
      style={{ left: position.left, top: position.top }}
      className="fixed z-50 w-60 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 text-[13px] font-medium text-[var(--text-primary)] shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]"
      onContextMenu={(event) => event.preventDefault()}
    >
      <MenuItem label="New File..." onClick={() => run('new-file')} />
      <MenuItem label="New Folder..." onClick={() => run('new-folder')} />
      <MenuItem label="Reveal in File Explorer" shortcut="Shift+Alt+R" onClick={() => run('reveal')} />
      <MenuItem label="Open in Integrated Terminal" onClick={() => run('open-terminal')} />

      <div className="my-1 border-t border-[color:var(--border-subtle)]" />

      {!folderOnly && (
        <>
          <MenuItem label="Cut" shortcut="Ctrl+X" onClick={() => run('cut')} />
          <MenuItem label="Copy" shortcut="Ctrl+C" onClick={() => run('copy')} />
        </>
      )}
      <MenuItem label="Paste" shortcut="Ctrl+V" disabled={!hasClipboard} onClick={() => run('paste')} />

      <div className="my-1 border-t border-[color:var(--border-subtle)]" />

      <MenuItem label="Copy Path" shortcut="Shift+Alt+C" onClick={() => run('copy-path')} />
      <MenuItem label="Copy Relative Path" onClick={() => run('copy-relative')} />
      <MenuItem label="Add Path to Active Chat" onClick={() => run('add-chat')} />

      <div className="my-1 border-t border-[color:var(--border-subtle)]" />

      {!folderOnly && (
        <>
          <MenuItem label="Rename..." shortcut="F2" onClick={() => run('rename')} />
          <MenuItem label="Delete" shortcut="Delete" danger onClick={() => run('delete')} />
        </>
      )}

      <div className="border-t border-[color:var(--border-subtle)] px-3 pb-0.5 pt-2">
        <span className="block truncate text-[11.5px] font-medium text-[var(--text-muted)]">{target.name}</span>
      </div>
    </div>,
    document.body,
  );
}
