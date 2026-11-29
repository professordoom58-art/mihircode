import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppIcon } from './ui/AppIcon';
import { IconButton } from './ui';
import { useApp } from '../store';
import { api, DAEMON_ORIGIN } from '../lib/api';
import { cn } from '../lib/format';
import type { PreviewTarget } from '../../shared/types';

type DeviceId = 'fill' | 'tablet' | 'phone';

const DEVICES: { id: DeviceId; label: string; hint: string; width: number | null }[] = [
  { id: 'fill', label: 'Fill', hint: 'Panel width', width: null },
  { id: 'tablet', label: 'Tablet', hint: '834 px', width: 834 },
  { id: 'phone', label: 'Phone', hint: '390 px', width: 390 },
];

const RESCAN_MS = 7000;
const MENU_WIDTH = 168;

function absolute(url: string): string {
  return url.startsWith('/') ? `${DAEMON_ORIGIN}${url}` : url;
}

function prettyUrl(url: string): string {
  return url.replace(/^https?:\/\//, '');
}

function storageKey(sessionId: string): string {
  return `hfcode.preview.${sessionId}`;
}

/**
 * Live preview. Discovers dev servers the active agent started (and the
 * workspace's own index.html), refreshes when the workspace is written to, and
 * can be framed as a desktop, tablet or phone viewport.
 *
 * The whole chrome is one toolbar row: target picker, rescan, URL entry,
 * viewport menu on the left and Auto / reload / open externally on the right.
 * `embedded` renders it as the Preview stage tab.
 */
export default function PreviewPane({ embedded = false }: { embedded?: boolean }) {
  const { activeId, setUi, previewReload, toast } = useApp();
  const [targets, setTargets] = useState<PreviewTarget[]>([]);
  const [current, setCurrent] = useState<string>('');
  const [device, setDevice] = useState<DeviceId>('fill');
  const [nonce, setNonce] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [autoReload, setAutoReload] = useState(true);
  const [manualTargets, setManualTargets] = useState<string[]>([]);
  const [deviceMenu, setDeviceMenu] = useState<{ left: number; top: number } | null>(null);
  const deviceButton = useRef<HTMLButtonElement | null>(null);
  const lastTick = useRef(previewReload.tick);

  const sessionId = activeId;
  const currentDevice = DEVICES.find((entry) => entry.id === device) ?? DEVICES[0];

  // Manual URLs typed by the user are remembered per session and fed into discovery.
  useEffect(() => {
    if (!sessionId) {
      setManualTargets([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(storageKey(sessionId));
      setManualTargets(raw ? [raw] : []);
    } catch {
      setManualTargets([]);
    }
  }, [sessionId]);

  const scan = useCallback(
    async (announce = false) => {
      if (!sessionId) return;
      setScanning(true);
      try {
        const result = await api.previewTargets(sessionId, manualTargets);
        setTargets(result.targets);
        setCurrent((prev) => {
          if (prev && result.targets.some((target) => target.url === prev)) return prev;
          const live = result.targets.find((target) => target.live);
          return live?.url ?? result.targets[0]?.url ?? '';
        });
      } catch (error) {
        if (announce) toast(`Preview scan failed: ${(error as Error).message}`, 'error');
      } finally {
        setScanning(false);
      }
    },
    [manualTargets, sessionId, toast],
  );

  useEffect(() => {
    void scan();
    const timer = setInterval(() => void scan(), RESCAN_MS);
    return () => clearInterval(timer);
  }, [scan]);

  // Reload when the agent (or the user, in the file editor) writes the workspace.
  useEffect(() => {
    if (!autoReload) return;
    if (previewReload.tick === lastTick.current) return;
    lastTick.current = previewReload.tick;
    setNonce((value) => value + 1);
  }, [autoReload, previewReload.tick]);

  // One dropdown at a time: close the viewport menu on outside click or Escape.
  useEffect(() => {
    if (!deviceMenu) return;
    const close = () => setDeviceMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [deviceMenu]);

  const openManual = (value: string) => {
    const clean = value.trim();
    if (!clean || !sessionId) return;
    const normalized = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
    try {
      window.localStorage.setItem(storageKey(sessionId), normalized);
    } catch {
      /* private mode */
    }
    setManualTargets((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
    setTargets((prev) =>
      prev.some((target) => target.url === normalized)
        ? prev
        : [
            { url: normalized, source: 'server', label: prettyUrl(normalized), live: true },
            ...prev,
          ],
    );
    setCurrent(normalized);
    setNonce((value) => value + 1);
    setManualOpen(false);
    setManualUrl('');
  };

  const toggleDeviceMenu = () => {
    if (deviceMenu) {
      setDeviceMenu(null);
      return;
    }
    const rect = deviceButton.current?.getBoundingClientRect();
    if (!rect) return;
    setDeviceMenu({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
      top: rect.bottom + 6,
    });
  };

  const frameSrc = current ? absolute(current) : '';
  const deviceWidth = currentDevice.width;

  return (
    <aside
      data-pane="preview"
      className={cn(
        'flex min-h-0 flex-col overflow-hidden',
        embedded
          ? 'flex-1 bg-[var(--bg-surface)]'
          : 'w-[clamp(340px,33vw,560px)] shrink-0 rounded-[var(--radius-panel)] border border-[color:var(--border-subtle)] bg-[var(--bg-surface)]',
      )}
    >
      {/* one toolbar row */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-[color:var(--border-subtle)] px-2">
        {manualOpen ? (
          <>
            <input
              autoFocus
              value={manualUrl}
              spellCheck={false}
              placeholder="localhost:3000"
              onChange={(event) => setManualUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') openManual(manualUrl);
                if (event.key === 'Escape') setManualOpen(false);
              }}
              className="h-7 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[color:var(--border-subtle)] bg-[var(--bg-control)] px-2 text-[12px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[color:var(--border-active)]"
            />
            <button
              type="button"
              onClick={() => openManual(manualUrl)}
              className="h-7 shrink-0 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-2.5 text-[11.5px] font-bold text-[var(--accent-primary-fg)]"
            >
              Load
            </button>
            <IconButton size="sm" title="Cancel" onClick={() => setManualOpen(false)}>
              <AppIcon name="X" size={14} />
            </IconButton>
          </>
        ) : (
          <>
            <select
              value={current}
              onChange={(event) => {
                setCurrent(event.target.value);
                setNonce((value) => value + 1);
              }}
              title={frameSrc || 'No preview target yet'}
              className="h-7 min-w-0 flex-1 truncate rounded-[var(--radius-control)] border border-[color:var(--border-subtle)] bg-[var(--bg-control)] px-2 text-[12px] font-medium text-[var(--text-primary)] outline-none focus:border-[color:var(--border-active)]"
            >
              {targets.length === 0 && <option value="">No target found</option>}
              {targets.map((target) => (
                <option key={target.url} value={target.url}>
                  {target.live ? '●' : '○'} {target.label}
                  {target.source === 'static' ? ' · files' : ''}
                </option>
              ))}
            </select>
            <IconButton
              size="sm"
              title={scanning ? 'Scanning for servers…' : 'Scan for running dev servers'}
              onClick={() => void scan(true)}
            >
              <AppIcon
                name="Search"
                motion={scanning ? 'loading2' : undefined}
                active={scanning}
                size={15}
              />
            </IconButton>
            <IconButton
              size="sm"
              title="Enter a URL"
              onClick={() => {
                setManualOpen(true);
                setManualUrl(current && current.startsWith('http') ? current : '');
              }}
            >
              <AppIcon name="Link2" size={15} />
            </IconButton>
          </>
        )}

        <button
          ref={deviceButton}
          type="button"
          title="Viewport size"
          aria-haspopup="menu"
          aria-expanded={Boolean(deviceMenu)}
          onClick={toggleDeviceMenu}
          className={cn(
            'flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-control)] border border-[color:var(--border-subtle)] px-2 text-[11.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]',
            deviceMenu && 'bg-[var(--bg-control-active)] text-[var(--text-primary)]',
          )}
        >
          <AppIcon name="monitor" size={13} />
          {currentDevice.label}
          <AppIcon name="chevronDown" size={12} />
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" aria-hidden />

        <button
          type="button"
          title={cn(
            autoReload ? 'Auto reload on file change (on)' : 'Auto reload on file change (off)',
            previewReload.at > 0
              ? `· ${previewReload.files.length} file${previewReload.files.length === 1 ? '' : 's'} changed`
              : '· watching workspace',
          )}
          aria-pressed={autoReload}
          onClick={() => setAutoReload((value) => !value)}
          className={cn(
            'flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[10.5px] font-bold uppercase tracking-[0.08em] transition-colors',
            autoReload
              ? 'bg-[var(--bg-control-active)] text-[var(--text-primary)]'
              : 'text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)]',
          )}
        >
          <AppIcon name="refresh" size={12} active={autoReload} />
          Auto
        </button>

        <IconButton size="sm" title="Reload preview" onClick={() => setNonce((value) => value + 1)}>
          <AppIcon name="RefreshCw" size={15} />
        </IconButton>
        <IconButton
          size="sm"
          title="Open in browser"
          disabled={!current}
          onClick={() => current && window.open(absolute(current), '_blank')}
        >
          <AppIcon name="ExternalLink" size={15} />
        </IconButton>
        {!embedded && (
          <IconButton size="sm" title="Close preview" onClick={() => setUi({ stage: 'terminal' })}>
            <AppIcon name="X" size={15} />
          </IconButton>
        )}
      </div>

      {/* viewport */}
      <div className="relative min-h-0 flex-1 overflow-auto bg-[var(--bg-recessed)]">
        {frameSrc ? (
          <div
            className="mx-auto h-full bg-white"
            style={deviceWidth ? { width: deviceWidth, maxWidth: '100%' } : { width: '100%' }}
          >
            <iframe
              key={`${frameSrc}-${nonce}`}
              src={frameSrc}
              title="Live preview"
              className="h-full w-full border-0 bg-white"
              sandbox="allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <AppIcon name="Globe" size={26} color="var(--text-muted)" />
            <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              {scanning ? 'Looking for a dev server…' : 'Nothing to preview yet'}
            </p>
            <p className="max-w-[280px] text-[12px] leading-relaxed text-[var(--text-muted)]">
              Start a dev server from the composer or drop an <code>index.html</code> in the
              workspace. mihircode lists it here automatically.
            </p>
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="rounded-full border border-[color:var(--border-subtle)] px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]"
            >
              Enter a URL
            </button>
          </div>
        )}
      </div>

      {deviceMenu &&
        createPortal(
          <div
            role="menu"
            aria-label="Viewport size"
            onMouseDown={(event) => event.stopPropagation()}
            style={{ left: deviceMenu.left, top: deviceMenu.top, width: MENU_WIDTH }}
            className="animate-fade-in fixed z-[220] overflow-hidden rounded-[var(--radius-sub)] border border-[color:var(--border-subtle)] bg-[var(--bg-overlay)] py-1 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.45)]"
          >
            {DEVICES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="menuitemradio"
                aria-checked={device === entry.id}
                onClick={() => {
                  setDevice(entry.id);
                  setDeviceMenu(null);
                }}
                className={cn(
                  'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors',
                  device === entry.id
                    ? 'bg-[var(--bg-control-active)] font-semibold text-[var(--text-primary)]'
                    : 'font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]',
                )}
              >
                <span className="flex w-3.5 shrink-0 justify-center">
                  {device === entry.id && <AppIcon name="checkmark" size={12} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                <span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                  {entry.hint}
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </aside>
  );
}
