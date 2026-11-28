import React, { useEffect, useMemo, useState } from 'react';
import { CaretDown, CaretRight, Package, Plug } from '@phosphor-icons/react';
import { AppIcon } from './ui/AppIcon';
import { useApp } from '../store';
import { api, type PluginEntry } from '../lib/api';
import { cn, formatTokens, percent } from '../lib/format';

type SectionId = 'remote' | 'context' | 'git' | 'connectors';

const SECTION_KEY = 'hfcode.inspector.sections';
const DEFAULT_SECTIONS: Record<SectionId, boolean> = {
  remote: true,
  context: true,
  git: true,
  connectors: true,
};

function Card({
  id,
  title,
  right,
  open,
  onToggle,
  children,
}: {
  id: SectionId;
  title: string;
  right?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section
      data-section={id}
      className="flex shrink-0 flex-col overflow-hidden rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onToggle();
          }
        }}
        className="flex h-12 cursor-pointer select-none items-center justify-between gap-2 px-3.5"
      >
        <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">{title}</span>
        {right && (
          <span
            className="flex shrink-0 items-center gap-2"
            onClick={(event) => event.stopPropagation()}
          >
            {right}
          </span>
        )}
      </div>

      {open && <div className="flex flex-col gap-3 px-3.5 pb-3.5 pt-1">{children}</div>}
    </section>
  );
}

export default function InspectorPanel() {
  const app = useApp();
  const {
    activeSession,
    git,
    remote,
    settings,
    saveSettings,
    setRemote,
    toast,
    messages,
    compactNow,
    setUi,
    ui,
  } = app;
  const [rootDir, setRootDir] = useState(settings?.rootDir ?? '');
  const [contextOpen, setContextOpen] = useState(false);
  const [sections, setSections] = useState<Record<SectionId, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem(SECTION_KEY);
      return raw
        ? { ...DEFAULT_SECTIONS, ...(JSON.parse(raw) as Partial<Record<SectionId, boolean>>) }
        : DEFAULT_SECTIONS;
    } catch {
      return DEFAULT_SECTIONS;
    }
  });

  const toggleSection = (id: SectionId) => {
    setSections((previous) => {
      const next = { ...previous, [id]: !previous[id] };
      try {
        window.localStorage.setItem(SECTION_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  };

  const [plugins, setPlugins] = useState<PluginEntry[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setRootDir(settings?.rootDir ?? '');
  }, [settings?.rootDir]);

  useEffect(() => {
    let cancelled = false;
    void api
      .plugins()
      .then((list) => {
        if (!cancelled) setPlugins(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeSession?.id]);

  const state = activeSession ? remote[activeSession.id] : undefined;
  const used = activeSession?.contextUsed ?? 0;
  const total = activeSession?.contextTotal ?? 1_000_000;
  const pct = percent(used, total);
  const live = Boolean(state?.on);

  const visiblePlugins = useMemo(
    () => (showAll ? plugins : plugins.slice(0, 4)),
    [plugins, showAll],
  );
  const connectedCount = plugins.filter((plugin) => plugin.status === 'connected').length;
  const modified = git?.files.length ?? 0;
  const autoCompact = settings?.autoCompact ?? true;

  return (
    <aside className="flex w-[270px] shrink-0 flex-col gap-3 overflow-y-auto no-scrollbar pb-4">
      <div className="inspector-quick-grid grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setUi({ plugins: true })}
          className={cn(
            'flex h-9 cursor-pointer select-none items-center justify-center gap-1.5 truncate rounded-full border px-3 text-[12.5px] transition-colors',
            ui.plugins
              ? 'border-[color:var(--border-subtle)] bg-[var(--bg-control-active)] font-semibold text-[var(--text-primary)]'
              : 'border-[color:var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] hover:border-[color:var(--border-subtle)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]',
          )}
        >
          <Plug size={15} />
          <span className="truncate">Plugins &amp; MCP</span>
        </button>
        <button
          type="button"
          onClick={() => setUi({ artifacts: true })}
          className={cn(
            'flex h-9 cursor-pointer select-none items-center justify-center gap-1.5 truncate rounded-full border px-3 text-[12.5px] transition-colors',
            ui.artifacts
              ? 'border-[color:var(--border-subtle)] bg-[var(--bg-control-active)] font-semibold text-[var(--text-primary)]'
              : 'border-[color:var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] hover:border-[color:var(--border-subtle)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]',
          )}
        >
          <Package size={15} />
          <span className="truncate">Artifacts</span>
        </button>
      </div>

      {/* remote */}
      <Card
        id="remote"
        title="Remote control"
        open={sections.remote}
        onToggle={() => toggleSection('remote')}
        right={
          <button
            type="button"
            role="switch"
            aria-checked={live}
            aria-label="Remote control"
            onClick={(event) => {
              event.stopPropagation();
              if (!activeSession) {
                toast('Open a session first.', 'error');
                return;
              }
              void setRemote(activeSession.id, !live);
            }}
            className="relative inline-flex h-5 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors"
            style={{
              background: live ? 'var(--danger-fg)' : 'var(--bg-control)',
              borderColor: live ? 'var(--danger-fg)' : 'var(--bg-control-active)',
            }}
          >
            <span
              className={cn(
                'h-4 w-4 rounded-full bg-[var(--text-primary)] shadow transition-transform',
                live ? 'translate-x-5' : 'translate-x-0',
              )}
            />
          </button>
        }
      >
        <div className="flex items-center gap-2">
          <AppIcon name="wifi" size={14} active={live} />
          <span className="text-[12.5px] font-medium text-[var(--text-muted)]">
            {live ? 'Live' : 'Offline'}
          </span>
        </div>

        {live && state?.qr && (
          <img
            src={state.qr}
            alt="Pairing QR"
            className="mx-auto h-[120px] w-[120px] rounded-xl border border-[color:var(--border-subtle)] bg-white p-[3px]"
          />
        )}
      </Card>

      {/* context */}
      <Card
        id="context"
        title="Context"
        open={sections.context}
        onToggle={() => toggleSection('context')}
      >
        {total > 0 ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="flex items-baseline gap-1.5">
                <span className="text-[22px] font-semibold tabular-nums text-[var(--text-primary)]">
                  {pct}%
                </span>
                <span className="text-[13px] font-medium text-[var(--text-muted)]">used</span>
              </span>
              <span className="text-[12.5px] font-medium tabular-nums text-[var(--text-secondary)]">
                {formatTokens(used)} / {formatTokens(total)}
              </span>
            </div>

            <div className="context-progress h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-control-hover)]">
              <div
                className="h-full rounded-full bg-[var(--accent-info)] transition-all"
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">Auto-compact</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoCompact}
                aria-label="Auto-compact"
                onClick={() =>
                  void saveSettings({
                    autoCompact: !autoCompact,
                    autoCompactThreshold: 95,
                  })
                }
                className="relative inline-flex h-5 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors"
                style={{
                  background: autoCompact ? 'var(--accent-info)' : 'var(--bg-control)',
                  borderColor: autoCompact ? 'var(--accent-info)' : 'var(--bg-control-active)',
                }}
              >
                <span
                  className={cn(
                    'h-4 w-4 rounded-full bg-[var(--text-primary)] shadow transition-transform',
                    autoCompact ? 'translate-x-5' : 'translate-x-0',
                  )}
                />
              </button>
            </div>

            <div className="mt-1 flex items-center justify-between gap-2.5">
              <button
                type="button"
                aria-expanded={contextOpen}
                onClick={() => setContextOpen((value) => !value)}
                className="flex items-center gap-1.5 px-2 py-2 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                <CaretDown
                  size={13}
                  weight="regular"
                  className={cn('transition-transform', !contextOpen && '-rotate-90')}
                />
                Breakdown
              </button>
              <button
                type="button"
                disabled={activeSession?.agentId === 'powershell'}
                onClick={() => activeSession && void compactNow(activeSession.id)}
                className="flex h-9 flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-[var(--accent-signal)] px-4 text-[13px] font-semibold text-[var(--accent-signal-fg)] transition-colors hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Compact now
              </button>
            </div>
          </>
        ) : (
          <div className="text-[13px] font-medium text-[var(--text-muted)]">
            Shell session — no model context
          </div>
        )}

        {contextOpen && total > 0 && (
          <div className="flex animate-fade-in flex-col gap-2 border-t border-[color:var(--border-subtle)] pt-3">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-secondary)]">Messages</span>
              <span className="font-medium tabular-nums text-[var(--text-primary)]">{messages.length}</span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-secondary)]">Files changed</span>
              <span className="font-medium tabular-nums text-[var(--text-primary)]">{modified}</span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-secondary)]">Free space</span>
              <span className="font-medium tabular-nums text-[var(--text-primary)]">
                {formatTokens(Math.max(0, total - used))}
              </span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-secondary)]">Window</span>
              <span className="font-medium tabular-nums text-[var(--text-primary)]">{formatTokens(total)}</span>
            </div>
          </div>
        )}
      </Card>

      {/* git */}
      <Card
        id="git"
        title="Git"
        open={sections.git}
        onToggle={() => toggleSection('git')}
        right={
          <button
            type="button"
            title="Refresh"
            onClick={(event) => {
              event.stopPropagation();
              setRefreshing(true);
              void api
                .plugins()
                .then(setPlugins)
                .catch(() => toast('Could not refresh.', 'error'))
                .finally(() => setRefreshing(false));
            }}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            <AppIcon motion="refresh" size={13} active={refreshing} />
          </button>
        }
      >
        <div className="-mt-1 text-[12px] font-medium tabular-nums text-[var(--text-muted)]">
          {git?.branch || 'no branch'} · {modified}
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-muted)]">
              <AppIcon name="gitBranch" size={13} />
              Branch
            </span>
            <span className="flex items-center gap-2 text-[12.5px] font-medium tabular-nums">
              <span className="text-[var(--text-primary)]">
                {git?.isRepo ? git.branch || 'detached' : '-'}
              </span>
              <span className="text-[var(--text-muted)]">
                ↑{git?.ahead ?? 0} ↓{git?.behind ?? 0}
              </span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-[var(--text-muted)]">Modified files</span>
            <span className="text-[12.5px] font-medium tabular-nums text-[var(--text-primary)]">{modified}</span>
          </div>
        </div>

        <input
          value={rootDir}
          spellCheck={false}
          onChange={(event) => setRootDir(event.target.value)}
          placeholder={activeSession?.workspacePath ?? 'Workspace path'}
          title={activeSession?.workspacePath}
          className="w-full truncate rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-3 py-2 text-[12.5px] font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[color:var(--border-subtle)]"
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!activeSession}
            onClick={() => {
              if (activeSession) void window.hfcode?.openPath(activeSession.workspacePath);
            }}
            className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-control)] text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <AppIcon name="folder" size={14} />
            Open
          </button>
          <button
            type="button"
            onClick={() => void saveSettings({ rootDir })}
            className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-control)] text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
          >
            <AppIcon name="save" size={14} />
            Save
          </button>
        </div>
      </Card>

      {/* connectors */}
      <Card
        id="connectors"
        title="Connectors"
        open={sections.connectors}
        onToggle={() => toggleSection('connectors')}
        right={
          <span className="flex h-6 items-center rounded-md border border-[color:var(--border-subtle)] bg-[var(--bg-control)] px-2 text-[12px] font-semibold tabular-nums text-[var(--text-primary)]">
            {connectedCount} / {plugins.length}
          </span>
        }
      >
        <div className="divide-y divide-[color:var(--border-subtle)]">
          {visiblePlugins.map((plugin) => {
            const connected = plugin.status === 'connected';
            return (
              <div
                key={plugin.id}
                title={plugin.detail}
                className="flex items-center justify-between py-1.5 text-[13px]"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                  {plugin.name}
                </span>
                <span className="shrink-0 text-[12.5px] font-medium text-[var(--text-muted)]">
                  {connected ? 'Connected' : 'Reconnect'}
                </span>
              </div>
            );
          })}
        </div>

        {plugins.length > 4 && (
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            className="flex items-center justify-between text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            <span>{showAll ? 'Show less' : `Show ${plugins.length - 4} more`}</span>
            <CaretRight
              size={13}
              weight="regular"
              className={cn('transition-transform', showAll && 'rotate-90')}
            />
          </button>
        )}
      </Card>
    </aside>
  );
}
