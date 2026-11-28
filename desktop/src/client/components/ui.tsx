import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/format';

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export function IconButton({
  children,
  onClick,
  title,
  active,
  disabled,
  className,
  size = 'md',
}: {
  children: React.ReactNode;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      data-active={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'no-drag inline-flex items-center justify-center rounded-[9px] text-muted transition-colors',
        'hover:bg-subtile hover:text-ink disabled:cursor-not-allowed disabled:opacity-35',
        size === 'sm' ? 'h-7 w-7' : 'h-8 w-8',
        active && 'bg-[var(--bg-control)] text-[var(--text-primary)] hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Button({
  children,
  onClick,
  variant = 'default',
  disabled,
  className,
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'success';
  disabled?: boolean;
  className?: string;
  type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px]',
        'transition-transform hover:-translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'default' && 'border border-[color:var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:bg-[var(--bg-control-active)]',
        variant === 'primary' && 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] font-semibold hover:bg-[var(--accent-primary-hover)]',
        variant === 'ghost' && 'text-muted hover:bg-subtile hover:text-ink',
        variant === 'danger' && 'bg-[var(--danger-bg)] text-[var(--danger-fg)] border border-[color:var(--border-subtle)]',
        variant === 'success' && 'bg-[var(--accent-success)] text-[var(--accent-primary-fg)]',
        className,
      )}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Toggle
// ---------------------------------------------------------------------------

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-on={checked}
      onClick={() => onChange(!checked)}
      className="hw-toggle shrink-0"
    >
      <span />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Dropdown
// ---------------------------------------------------------------------------

/** Only one dropdown may be open per window; opening another closes the last. */
const dropdownClosers = new Map<string, () => void>();
let activeDropdownId: string | null = null;

export function Dropdown({
  trigger,
  children,
  align = 'left',
  side = 'down',
  width = 210,
  className,
}: {
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: 'left' | 'right';
  side?: 'up' | 'down';
  width?: number;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    setPos(null);
    if (activeDropdownId === id) activeDropdownId = null;
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const closer = () => closeRef.current();
    dropdownClosers.set(id, closer);
    return () => {
      dropdownClosers.delete(id);
      if (activeDropdownId === id) activeDropdownId = null;
    };
  }, [id]);

  useEffect(() => {
    if (!open) return;

    const place = () => {
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return;
      const menuWidth = Math.min(width, window.innerWidth - 16);
      let left = align === 'right' ? rect.right - menuWidth : rect.left;
      left = Math.min(Math.max(8, left), window.innerWidth - menuWidth - 8);
      if (side === 'down') {
        const top = rect.bottom + 6;
        setPos({
          top,
          left,
          width: menuWidth,
          maxHeight: Math.max(120, Math.min(320, window.innerHeight - top - 10)),
        });
      } else {
        const bottom = window.innerHeight - rect.top + 6;
        setPos({
          bottom,
          left,
          width: menuWidth,
          maxHeight: Math.max(120, Math.min(320, rect.top - 10)),
        });
      }
    };

    place();

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };

    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, align, side, width]);

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    if (activeDropdownId && activeDropdownId !== id) {
      dropdownClosers.get(activeDropdownId)?.();
    }
    activeDropdownId = id;
    setOpen(true);
  };

  return (
    <div className={cn('relative no-drag', className)} ref={ref}>
      <div onClick={toggle}>{trigger}</div>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className={cn(
              'glass-menu fixed z-[130] overflow-y-auto rounded-sub border border-edge2 bg-tile p-1 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)] animate-pop',
              side === 'up' ? 'origin-bottom' : 'origin-top',
            )}
            style={{
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            onClick={close}
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  icon,
  danger,
  shortcut,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  icon?: React.ReactNode;
  danger?: boolean;
  shortcut?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[12px] transition-colors',
        'disabled:opacity-40',
        danger
          ? 'text-verm hover:bg-[var(--danger-bg)]'
          : 'text-[var(--text-secondary)] hover:bg-subtile hover:text-ink',
      )}
    >
      {icon && <span className="flex h-3.5 w-3.5 items-center justify-center opacity-70">{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      {shortcut && <span className="text-[12px] text-dim">{shortcut}</span>}
    </button>
  );
}

export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 text-[12px] text-[var(--text-muted)]">{children}</div>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-edge" />;
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 560,
  scrollClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
  scrollClassName?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-overlay fixed inset-0 z-[100] flex items-center justify-center bg-[var(--bg-canvas)]/80 p-6 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        className="modal-surface animate-pop flex max-h-[80vh] w-full flex-col overflow-hidden rounded-[var(--radius-panel)] border-[1.5px] border-edge2 bg-tile shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]"
        style={{ maxWidth: width }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-edge px-5 py-3.5">
          <div>
            <div className="headline text-[14px] font-extrabold text-ink">{title}</div>
            {subtitle && <div className="mt-1 text-[12px] text-muted">{subtitle}</div>}
          </div>
          <IconButton title="Close" size="sm" onClick={onClose}>
            <span className="text-base leading-none">×</span>
          </IconButton>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', scrollClassName)}>{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-edge px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="mb-3.5 block">
      <div className="mb-1.5 text-[12px] text-[var(--text-secondary)]">{label}</div>
      {children}
      {hint && <div className="mt-1 text-[12px] leading-relaxed text-dim">{hint}</div>}
    </label>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
  type = 'text',
  mono,
  autoFocus,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'password';
  mono?: boolean;
  autoFocus?: boolean;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <input
      type={type}
      value={value}
      autoFocus={autoFocus}
      spellCheck={false}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className={cn(
        'w-full rounded-[10px] border border-edge2 bg-chassis px-3 py-2 text-[12px] text-ink',
        'outline-none placeholder:text-dim focus:border-blue/60',
        mono && 'text-[12px]',
      )}
    />
  );
}

export function StatusChip({ status }: { status: string }) {
  const tone =
    status === 'connected'
      ? 'bg-green text-black'
      : status === 'reconnect'
        ? 'bg-yellow text-black'
        : 'border border-edge2 bg-subtile text-muted';
  return (
    <span
      className={cn(
        'rounded-full px-2 py-[2px] text-[12px] font-extrabold uppercase tracking-[0.1em]',
        tone,
      )}
    >
      {status === 'connected' ? 'On' : status === 'reconnect' ? 'Off' : status}
    </span>
  );
}

export function EmptyHint({ children }: { children: React.ReactNode }) {
  return <div className="px-2 py-6 text-center text-[12px] leading-relaxed text-dim">{children}</div>;
}
