import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/format';

export type WorkspaceMenuAction =
  | 'new-file'
  | 'new-folder'
  | 'reveal'
  | 'open-terminal'
  | 'paste'
  | 'copy-path'
  | 'add-chat'
  | 'remove';

function Row({
  label,
  shortcut,
  disabled,
  danger,
  onClick,
}: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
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
            : 'cursor-pointer text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]',
      )}
    >
      <span className="truncate">{label}</span>
      {shortcut && (
        <span className="ml-4 shrink-0 text-[11.5px] font-medium text-[var(--text-muted)]">{shortcut}</span>
      )}
    </button>
  );
}

export default function WorkspaceContextMenu({
  x,
  y,
  name,
  hasClipboard,
  onClose,
  onAction,
}: {
  x: number;
  y: number;
  name: string;
  hasClipboard: boolean;
  onClose: () => void;
  onAction: (action: WorkspaceMenuAction) => void;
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
    const outside = (event: MouseEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const run = (action: WorkspaceMenuAction) => {
    onClose();
    onAction(action);
  };

  return createPortal(
    <div
      ref={menu}
      role="menu"
      style={{ left: position.left, top: position.top }}
      className="fixed z-50 w-60 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 text-[13px] font-medium text-[var(--text-primary)] shadow-lg"
      onContextMenu={(event) => event.preventDefault()}
    >
      <Row label="New File..." onClick={() => run('new-file')} />
      <Row label="New Folder..." onClick={() => run('new-folder')} />
      <Row label="Reveal in File Explorer" shortcut="Shift+Alt+R" onClick={() => run('reveal')} />
      <Row label="Open in Integrated Terminal" onClick={() => run('open-terminal')} />

      <div className="my-1 border-t border-[color:var(--border-subtle)]" />

      <Row label="Paste" shortcut="Ctrl+V" disabled={!hasClipboard} onClick={() => run('paste')} />
      <Row label="Copy Path" shortcut="Shift+Alt+C" onClick={() => run('copy-path')} />
      <Row label="Add Path to Active Chat" onClick={() => run('add-chat')} />

      <div className="my-1 border-t border-[color:var(--border-subtle)]" />

      <Row label="Remove from Workspaces" danger onClick={() => run('remove')} />

      <div className="border-t border-[color:var(--border-subtle)] px-3 pb-0.5 pt-2">
        <span className="block truncate text-[11.5px] font-medium text-[var(--text-muted)]">{name}</span>
      </div>
    </div>,
    document.body,
  );
}
