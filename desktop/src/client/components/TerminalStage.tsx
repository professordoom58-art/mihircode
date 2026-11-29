import React, { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { useApp } from '../store';
import { api } from '../lib/api';
import { cn } from '../lib/format';
import { AppIcon } from './ui/AppIcon';
import { Dropdown, MenuItem, MenuLabel } from './ui';
import FilesPane from './FilesPane';
import PreviewPane from './PreviewPane';
import { AgentIcon } from './AgentIcon';

const TERM_THEME = {
  background: '#181818',
  foreground: '#ECECEC',
  cursor: '#ECECEC',
  cursorAccent: '#181818',
  selectionBackground: '#3B82F655',
  black: '#181818',
  red: '#F87171',
  green: '#4ADE80',
  yellow: '#E5C07B',
  blue: '#61AFEF',
  magenta: '#C678DD',
  cyan: '#56B6C2',
  white: '#ECECEC',
  brightBlack: '#7A7A7A',
  brightRed: '#FCA5A5',
  brightGreen: '#86EFAC',
  brightYellow: '#F3DD9A',
  brightBlue: '#93C5FD',
  brightMagenta: '#D8B4FE',
  brightCyan: '#A5F3FC',
  brightWhite: '#FFFFFF',
};

function terminalThemeFor(themeName?: string) {
  if (themeName === 'matrix-ui') {
    return {
      background: '#191B17',
      foreground: '#E8EAE3',
      cursor: '#A3BE8C',
      cursorAccent: '#191B17',
      selectionBackground: '#2E3526',
      black: '#191B17',
      red: '#D98C8C',
      green: '#A3BE8C',
      yellow: '#D8C793',
      blue: '#8FAAB8',
      magenta: '#C6A8D8',
      cyan: '#8FAAB8',
      white: '#E2E8EA',
      brightBlack: '#6E7E85',
      brightRed: '#E8A3A3',
      brightGreen: '#B8D4A0',
      brightYellow: '#E3D4A8',
      brightBlue: '#A9C1CD',
      brightMagenta: '#E6CFFF',
      brightCyan: '#B4D5FF',
      brightWhite: '#FFFFFF',
    };
  }
  if (themeName === 'neo-brutalism') {
    return {
      background: '#1C1E1C',
      foreground: '#F5F5DC',
      cursor: '#00C2CB',
      cursorAccent: '#1F1F1F',
      selectionBackground: '#00C2CB55',
      black: '#1F1F1F',
      red: '#FF00FF',
      green: '#6FD672',
      yellow: '#FFD700',
      blue: '#00C2CB',
      magenta: '#FF00FF',
      cyan: '#00C2CB',
      white: '#FFF8E7',
      brightBlack: '#7A7A7A',
      brightRed: '#FF9A9A',
      brightGreen: '#7EE7DF',
      brightYellow: '#FFF0A3',
      brightBlue: '#7ED6E8',
      brightMagenta: '#C4B0F5',
      brightCyan: '#7EE7DF',
      brightWhite: '#FFFFFF',
    };
  }
  if (themeName === 'liquid-glass') {
    return {
      background: '#080D1A',
      foreground: '#E8EEFF',
      cursor: '#FFFFFF',
      cursorAccent: '#080D1A',
      selectionBackground: 'rgba(255, 255, 255, 0.20)',
      black: '#101722',
      red: '#FFB6CF',
      green: '#7EE2C8',
      yellow: '#FFD98A',
      blue: '#8FB8FF',
      magenta: '#D6B8FF',
      cyan: '#9CE8F5',
      white: '#F3F7FB',
      brightBlack: '#8B98A8',
      brightRed: '#FFBDC2',
      brightGreen: '#BDF3D9',
      brightYellow: '#FFE9B8',
      brightBlue: '#C2DEFF',
      brightMagenta: '#E7D4FF',
      brightCyan: '#C4F3FA',
      brightWhite: '#FFFFFF',
    };
  }
  return TERM_THEME;
}

export default function TerminalStage() {
  const {
    activeId,
    activeSession,
    status,
    subscribeRaw,
    requestReplay,
    sendInput,
    resizeTerminal,
    toast,
    agents,
    createSession,
    sessions,
    selectSession,
    ui,
    setUi,
  } = useApp();

  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<() => void>(() => undefined);
  const [pid, setPid] = useState<number | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [killing, setKilling] = useState(false);
  const [alive, setAlive] = useState(false);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const mode = ui.stage;

  useEffect(() => {
    if (!activeId) return;
    setOpenTabs((previous) => (previous.includes(activeId) ? previous : [...previous, activeId]));
  }, [activeId]);

  useEffect(() => {
    const showTerminal = () => setUi({ stage: 'terminal' });
    window.addEventListener('hfcode:terminal-mode', showTerminal);
    return () => window.removeEventListener('hfcode:terminal-mode', showTerminal);
  }, [setUi]);

  useEffect(() => {
    if (mode !== 'terminal') return;
    const frame = window.requestAnimationFrame(() => fitRef.current());
    return () => window.cancelAnimationFrame(frame);
  }, [mode]);

  useEffect(() => {
    const applyTheme = () => {
      const term = termRef.current;
      if (!term) return;
      term.options.theme = terminalThemeFor(document.documentElement.dataset.theme);
      term.refresh(0, term.rows - 1);
    };
    window.addEventListener('hfcode:theme', applyTheme);
    return () => window.removeEventListener('hfcode:theme', applyTheme);
  }, []);

  const write = (data: string) => {
    termRef.current?.write(data);
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) sendInput(text);
      termRef.current?.focus();
    } catch {
      toast('Clipboard paste was blocked.', 'error');
    }
  };

  const copySelection = async () => {
    const selection = termRef.current?.getSelection() ?? '';
    if (!selection) {
      toast('Nothing selected in the terminal.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(selection);
      toast('Selection copied.', 'info');
    } catch {
      toast('Clipboard copy was blocked.', 'error');
    }
  };

  useEffect(() => {
    const node = host.current;
    if (!node || !activeId) return;

    const term = new XTerm({
      fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.35,
      cursorBlink: true,
      convertEol: false,
      scrollback: 8000,
      allowProposedApi: true,
      allowTransparency: true,
      theme: terminalThemeFor(document.documentElement.dataset.theme),
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(node);

    const fitNow = () => {
      try {
        fit.fit();
        resizeTerminal(term.cols, term.rows);
      } catch {
        /* container hidden during layout */
      }
    };

    fitRef.current = fitNow;
    requestAnimationFrame(fitNow);

    const unsubscribe = subscribeRaw((data) => term.write(data));
    const disposable = term.onData((data) => sendInput(data));

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyC') {
        void copySelection();
        return false;
      }
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyV') {
        void paste();
        return false;
      }
      return true; // Ctrl+C stays SIGINT for the PTY
    });

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      void paste();
    };
    node.addEventListener('contextmenu', onContextMenu);

    let resizeTimer: number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        try {
          fit.fit();
          resizeTerminal(term.cols, term.rows);
        } catch {
          /* ignore */
        }
      }, 80);
    });
    observer.observe(node);

    termRef.current = term;
    requestReplay();
    term.focus();

    return () => {
      window.clearTimeout(resizeTimer);
      observer.disconnect();
      node.removeEventListener('contextmenu', onContextMenu);
      disposable.dispose();
      unsubscribe();
      term.dispose();
      termRef.current = null;
      fitRef.current = () => undefined;
    };
  }, [activeId, resizeTerminal, sendInput, subscribeRaw, requestReplay]);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    const poll = () => {
      void api
        .ptyInfo(activeId)
        .then((info) => {
          if (cancelled) return;
          setPid(info.pid);
          setAlive(info.alive);
        })
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeId, status]);

  const restart = async () => {
    if (!activeId || restarting) return;
    setRestarting(true);
    try {
      await api.restart(activeId);
      termRef.current?.reset();
      requestReplay();
      window.requestAnimationFrame(() => fitRef.current());
      termRef.current?.focus();
    } catch (error) {
      toast(`Restart failed: ${(error as Error).message}`, 'error');
    } finally {
      setRestarting(false);
    }
  };

  const folder = activeSession?.workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? 'workspace';
  const killSession = async () => {
    if (!activeId || killing) return;
    const id = activeId;
    const tabs = openTabs.length > 0 ? openTabs : [id];
    const index = tabs.indexOf(id);
    setKilling(true);
    try {
      await api.killSession(id);
      const remaining = tabs.filter((tab) => tab !== id);
      setOpenTabs(remaining);
      selectSession(remaining[Math.min(index, remaining.length - 1)] ?? null);
      toast('Session stopped.', 'info');
    } catch (error) {
      toast(`Kill failed: ${(error as Error).message}`, 'error');
    } finally {
      setKilling(false);
    }
  };

  const visibleTabs = openTabs.length > 0 ? openTabs : activeId ? [activeId] : [];
  const closeTab = (id: string, event: React.MouseEvent) => {
    event.stopPropagation();
    const index = visibleTabs.indexOf(id);
    const next = visibleTabs.filter((tab) => tab !== id);
    setOpenTabs(next);
    if (id === activeId) {
      selectSession(next[index] ?? next[index - 1] ?? null);
    }
  };
  const agentName = (agentId?: string) =>
    agentId === 'powershell'
      ? 'shell'
      : agents.find((agent) => agent.id === agentId)?.label ?? agentId ?? 'agent';

  const barButton =
    'flex items-center gap-1 rounded-md border border-[color:var(--border-subtle)] px-2 py-[3px] text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]';

  return (
    <div className="tile flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-10 shrink-0 items-end gap-1 border-b border-[color:var(--border-subtle)] px-3">
        <button
          type="button"
          onClick={() => setUi({ stage: 'terminal' })}
          className={cn(
            'flex h-full items-center border-b-2 px-2.5 text-[13px] transition-colors focus:outline-none',
            mode === 'terminal'
              ? 'mode-tab-active border-[#ECECEC] font-semibold text-[var(--text-primary)]'
              : 'border-transparent font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          Terminal
        </button>
        <button
          type="button"
          onClick={() => setUi({ stage: 'files' })}
          className={cn(
            'flex h-full items-center border-b-2 px-2.5 text-[13px] transition-colors focus:outline-none',
            mode === 'files'
              ? 'mode-tab-active border-[#ECECEC] font-semibold text-[var(--text-primary)]'
              : 'border-transparent font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          Files
        </button>
        <button
          type="button"
          onClick={() => setUi({ stage: 'preview' })}
          className={cn(
            'flex h-full items-center border-b-2 px-2.5 text-[13px] transition-colors focus:outline-none',
            mode === 'preview'
              ? 'mode-tab-active border-[#ECECEC] font-semibold text-[var(--text-primary)]'
              : 'border-transparent font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          Preview
        </button>
        <span
          className="mb-[9px] ml-auto max-w-[55%] truncate text-[11.5px] font-medium text-[var(--text-muted)]"
          title={activeSession?.workspacePath}
        >
          {activeSession?.workspacePath ?? 'No workspace'}
        </span>
      </div>

      {mode === 'terminal' && (
      <div className="flex h-10 shrink-0 items-stretch gap-1 border-b border-[color:var(--border-subtle)] px-2">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {visibleTabs.map((id) => {
            const tab = sessions.find((session) => session.id === id);
            const active = id === activeId;
            return (
              <div
                key={id}
                role="tab"
                aria-selected={active}
                tabIndex={0}
                title={active && pid ? `pid ${pid} · ${folder}` : tab?.workspacePath}
                onClick={() => selectSession(id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') selectSession(id);
                }}
                className={
                  'group flex max-w-[260px] shrink-0 cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[13px] transition-colors ' +
                  (active
                    ? 'rounded-t-md border border-[color:var(--border-subtle)] bg-[var(--bg-control-active)] font-medium text-[var(--text-primary)]'
                    : 'rounded-t-md text-[var(--text-secondary)] hover:bg-[var(--bg-control)] hover:text-[var(--text-primary)]')
                }
              >
                <AgentIcon
                  agentId={tab?.agentId}
                  size={14}
                  className={tab?.status === 'running' ? 'animate-spin text-[var(--text-primary)]' : undefined}
                />
                <span className="truncate">
                  {agentName(tab?.agentId)} · {tab?.title ?? 'Session'}
                </span>
                <button
                  type="button"
                  aria-label="Close tab"
                  onClick={(event) => closeTab(id, event)}
                  className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
                >
                  <AppIcon name="xmark" size={12} />
                </button>
              </div>
            );
          })}
                  <Dropdown
          side="down"
          width={188}
          trigger={
            <button
              type="button"
              title="New terminal tab"
              className="my-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
            >
              <AppIcon name="plus" size={15} />
            </button>
          }
        >
          <MenuLabel>Launch agent</MenuLabel>
          {agents.map((agent) => (
            <MenuItem
              key={agent.id}
              icon={<AgentIcon agentId={agent.id} size={14} />}
              onClick={() => {
                if (!activeSession) return;
                void createSession({
                  workspaceId: activeSession.workspaceId,
                  agentId: agent.id,
                });
              }}
            >
              {agent.id === 'powershell' ? 'shell' : agent.label}
            </MenuItem>
          ))}
        </Dropdown>
        </div>

        <div className="flex shrink-0 items-center gap-1 pl-1">
          <button type="button" className={barButton} onClick={() => sendInput('\u001b')}>
            Esc
          </button>
          <button type="button" className={barButton} onClick={() => sendInput('\u0003')}>
            Ctrl+C
          </button>
          <button type="button" className={barButton} onClick={() => void restart()}>
            Restart Agent
          </button>
          <button
            type="button"
            disabled={!activeId || killing}
            onClick={() => void killSession()}
            className="rounded-md border border-[color:var(--border-subtle)] bg-[var(--danger-bg)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--danger-fg)] transition-colors hover:border-[color:var(--border-subtle)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger-fg)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Kill Session
          </button>
        </div>
      </div>
      )}

      <div className={cn('relative min-h-0 flex-1', mode !== 'terminal' && 'hidden')}>
        <div ref={host} className={cn('glass-surface absolute inset-0 px-2 py-1.5')} />
      </div>
      {mode === 'files' && activeSession && (
        <FilesPane rootPath={activeSession.workspacePath} />
      )}
      {mode === 'preview' && <PreviewPane embedded />}
    </div>
  );
}
