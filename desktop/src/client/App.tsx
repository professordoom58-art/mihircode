import React, { useEffect, useRef, useState } from 'react';
import { AppIcon } from './components/ui/AppIcon';
import { useApp } from './store';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import EmptyState from './components/EmptyState';
import TerminalStage from './components/TerminalStage';
import Composer from './components/Composer';
import InspectorPanel from './components/InspectorPanel';
import SettingsModal from './components/modals/SettingsModal';
import PluginsModal from './components/modals/PluginsModal';
import ArtifactsModal from './components/modals/ArtifactsModal';
import GitDiffModal from './components/modals/GitDiffModal';
import MatrixRainBackground from './components/MatrixRainBackground';
import { cn } from './lib/format';

function BootScreen() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-chassis px-6">
      <div className="flex h-14 w-14 items-center justify-center rounded-bento border-2 border-edge2 text-[15px] font-extrabold tracking-tight text-paper">
        HF
      </div>
      <div className="headline text-[15px] font-extrabold text-ink">STARTING HFCODE</div>
      <div className="flex items-center gap-2">
        <span className="h-[6px] w-[6px] rounded-full bg-yellow" />
        <span className="micro">waiting for daemon · 127.0.0.1:8787</span>
      </div>
      <p className="max-w-[380px] text-center text-[12px] leading-relaxed text-muted">
        If this stays up, run
        <span className="mx-1 rounded-chip border border-edge2 bg-subtile px-1.5 py-[1px] text-[12px] text-ink">
          npm run server
        </span>
        in a terminal to read the daemon error.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-sub bg-paper px-4 py-2 text-[12px] font-extrabold uppercase tracking-[0.14em] text-black transition-colors hover:bg-[var(--accent-primary-hover)]"
      >
        Retry
      </button>
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useApp();

  return (
    <div className="pointer-events-none fixed bottom-3 right-3 z-[200] flex w-[340px] flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'animate-fade-in pointer-events-auto flex items-start gap-2.5 rounded-sub border px-3 py-2.5 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]',
            toast.level === 'error'
              ? 'border-verm bg-[var(--danger-bg)]'
              : 'border-edge2 bg-tile',
          )}
        >
          {toast.level === 'error' ? (
            <AppIcon name="AlertCircle" size={16} color="var(--danger-fg)" className="mt-[1px]" />
          ) : (
            <AppIcon name="CheckCircle2" size={16} color="#4ADE80" className="mt-[1px]" />
          )}
          <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink">{toast.message}</div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="shrink-0 text-dim hover:text-ink"
            aria-label="Dismiss"
          >
            <AppIcon name="X" size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const { ready, ui, setUi, activeId } = useApp();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'bento-ui');
  // The composer only belongs under the terminal: on Files or Preview it slides
  // down out of the way so the pane gets the full height.
  const composerOpen = !activeId || ui.stage === 'terminal';
  const composerShell = useRef<HTMLDivElement | null>(null);
  const composerBody = useRef<HTMLDivElement | null>(null);
  const [composerHeight, setComposerHeight] = useState(0);

  // Track the composer's natural height so the retract can animate to a real
  // pixel value (a 1fr/0fr grid trick collapses to 0 in an auto-height parent).
  useEffect(() => {
    const body = composerBody.current;
    if (!body) return;
    const observer = new ResizeObserver(() => setComposerHeight(body.scrollHeight));
    observer.observe(body);
    setComposerHeight(body.scrollHeight);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (composerOpen) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && composerShell.current?.contains(active)) active.blur();
  }, [composerOpen]);

  useEffect(() => {
    const onTheme = () => {
      setTheme(document.documentElement.dataset.theme ?? 'bento-ui');
    };
    window.addEventListener('hfcode:theme', onTheme);
    return () => window.removeEventListener('hfcode:theme', onTheme);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setUi({ search: true });
      }
      if (mod && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        setUi({ sidebar: !ui.sidebar });
      }
      if (mod && event.key.toLowerCase() === 'i') {
        event.preventDefault();
        setUi({ inspector: !ui.inspector });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setUi, ui.sidebar, ui.inspector]);

  if (!ready) return <BootScreen />;

  return (
    <div className="app-shell relative flex h-full flex-col overflow-hidden bg-chassis p-3">
      {theme === 'matrix-ui' && <MatrixRainBackground />}

      <div className="app-layer relative z-10 flex min-h-0 flex-1 flex-col gap-3">
        <TitleBar />

        <div className="flex min-h-0 flex-1 gap-3">
          {ui.sidebar && <Sidebar />}

          <main className="flex min-w-0 flex-1 flex-col gap-3">
            {activeId ? <TerminalStage /> : <EmptyState />}
            <div
              ref={composerShell}
              aria-hidden={!composerOpen}
              style={{ height: composerOpen ? composerHeight : 0 }}
              className={cn(
                'shrink-0 overflow-hidden transition-[height,opacity,margin] duration-200 ease-out',
                composerOpen ? 'mt-0 opacity-100' : '-mt-3 opacity-0',
                !composerOpen && 'pointer-events-none invisible',
              )}
            >
              <div ref={composerBody}>
                <Composer />
              </div>
            </div>
          </main>

          {ui.inspector && <InspectorPanel />}
        </div>

        <SettingsModal />
        <PluginsModal />
        <ArtifactsModal />
        <GitDiffModal />
      </div>

      <Toasts />
    </div>
  );
}
