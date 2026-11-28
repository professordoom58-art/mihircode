import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon } from './ui/AppIcon';
import { AgentIcon } from './AgentIcon';
import { useApp } from '../store';
import { cn } from '../lib/format';
import {
  SHELL_COMMANDS,
  agentCommandsFor,
  type SlashCommand,
} from '../../config/slashCommands';
import { Dropdown, MenuItem, MenuLabel, MenuSeparator } from './ui';
import { api } from '../lib/api';

const EFFORTS: Array<'low' | 'medium' | 'high'> = ['low', 'medium', 'high'];
const PERMISSIONS: Array<'auto' | 'ask' | 'plan'> = ['auto', 'ask', 'plan'];
const PERMISSION_LABEL: Record<'auto' | 'ask' | 'plan', string> = {
  auto: 'Build',
  ask: 'Ask',
  plan: 'Plan',
};

export default function Composer() {
  const app = useApp();
  const {
    activeId,
    activeSession,
    status,
    draft,
    setDraft,
    send,
    stop,
    createSession,
    workspaces,
    agents,
    toast,
    setUi,
    sendInput,
    queue,
    queuePaused,
    removeQueued,
    reorderQueued,
    setQueuePaused,
    clearQueue,
    sendQueuedNow,
  } = app;

  const [value, setValue] = useState('');
  const [listening, setListening] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () => window.localStorage.getItem('hfcode.composerCollapsed') === '1',
  );
  const [liveModels, setLiveModels] = useState<string[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const recognition = useRef<{ stop: () => void } | null>(null);

  const busy = status === 'running' || status === 'waiting';

  useEffect(() => {
    let cancelled = false;
    void api
      .opencodeModels()
      .then((result) => {
        if (!cancelled) setLiveModels(result.models);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem('hfcode.composerCollapsed', collapsed ? '1' : '0');
  }, [collapsed]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        setCollapsed((current) => !current);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  useEffect(() => {
    if (!collapsed) window.requestAnimationFrame(() => textarea.current?.focus());
  }, [collapsed]);

  useEffect(() => {
    const insert = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (!detail) return;
      setValue((current) => (current.trim() ? `${current.replace(/\s+$/, '')}
${detail}` : detail));
      window.requestAnimationFrame(() => textarea.current?.focus());
    };
    window.addEventListener('hfcode:composer-insert', insert);
    return () => window.removeEventListener('hfcode:composer-insert', insert);
  }, []);

  useEffect(() => {
    const node = textarea.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 170)}px`;
  }, [value]);

  useEffect(() => {
    setSlashIndex(0);
    setSlashDismissed(false);
  }, [value]);

  const agentId = activeSession?.agentId ?? draft.agentId ?? 'opencode';
  // `//cmd` is the escape hatch to the agent, so it never opens the shell menu.
  const slashTyping =
    value.startsWith('/') && !value.startsWith('//') && !value.includes(' ');
  const slashQuery = slashTyping ? value.slice(1).toLowerCase() : null;

  const agentSlashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return agentCommandsFor(agentId).filter((command) =>
      command.name.slice(1).toLowerCase().startsWith(slashQuery),
    );
  }, [slashQuery, agentId]);

  const shellSlashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return SHELL_COMMANDS.filter((command) =>
      command.name.slice(1).toLowerCase().startsWith(slashQuery),
    );
  }, [slashQuery]);

  const slashMatches = useMemo(
    () => [...agentSlashCommands, ...shellSlashCommands],
    [agentSlashCommands, shellSlashCommands],
  );

  const slashOpen = slashQuery !== null && !slashDismissed && slashMatches.length > 0;

  const completeCommand = (command: SlashCommand) => {
    setValue(command.takesArg ? `${command.name} ` : command.name);
    textarea.current?.focus();
  };

  /**
   * Write straight into the live node-pty.
   *
   * Single lines get 30ms between the text and Enter because Ink / Bubble Tea
   * style TUIs debounce a paste+Enter pair and skip the submit. Multi-line
   * input is sent as a bracketed paste so embedded newlines do not fire half a
   * prompt, with Enter landing 50ms later.
   */
  const injectToPty = async (payload: string) => {
    if (payload.includes('\n')) {
      sendInput(`\x1b[200~${payload}\x1b[201~`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      sendInput('\r');
    } else {
      sendInput(payload);
      await new Promise((resolve) => setTimeout(resolve, 30));
      sendInput('\r');
    }
  };

  const submitText = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;

    // App-level commands keep their UI side effects; everything else,
    // including /models, /compact and //clear, is typed into the agent TUI.
    const appCommand = SHELL_COMMANDS.find(
      (command) => text === command.name || (command.takesArg && text.startsWith(`${command.name} `)),
    );

    if (!activeId) {
      setValue('');
      const workspaceId = draft.workspaceId ?? workspaces[0]?.id;
      if (!workspaceId) {
        toast('Choose a workspace folder first.', 'error');
        return;
      }
      await createSession({ workspaceId });
      // The daemon has already booted the PTY for the new session; the first
      // prompt still goes through the recorded API path.
      await send(text);
      return;
    }

    setValue('');

    // While the agent is busy the daemon queues the prompt and dispatches it
    // when the turn settles, so never byte-write into a running TUI.
    if (appCommand || busy || status === 'exited' || status === 'stopped') {
      await send(text);
      return;
    }

    // `//cmd` means "force the agent": drop one slash, keep the rest verbatim.
    await injectToPty(text.startsWith('//') ? text.slice(1) : text);
    textarea.current?.focus();
  };

  const submit = async () => submitText(value);

  const runCommand = async (command: SlashCommand) => {
    if (command.takesArg) {
      completeCommand(command);
      return;
    }
    await submitText(command.name);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSlashIndex((index) => (index + 1) % slashMatches.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSlashIndex((index) => (index - 1 + slashMatches.length) % slashMatches.length);
        return;
      }
      // Tab completes the highlighted entry. Enter deliberately does NOT: the
      // exact text the user typed is what gets sent (agent commands included).
      if (event.key === 'Tab') {
        event.preventDefault();
        const chosen = slashMatches[slashIndex] ?? slashMatches[0];
        if (chosen) completeCommand(chosen);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setSlashDismissed(true);
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const attachFiles = async () => {
    const files = await window.hfcode?.pickFiles();
    if (!files || files.length === 0) return;
    const tokens = files.map((file) => `@${file}`).join(' ');
    setValue((prev) => (prev ? `${prev} ${tokens}` : tokens));
    textarea.current?.focus();
  };

  const insertNewline = () => {
    setValue((prev) => `${prev}\n`);
    textarea.current?.focus();
  };

  const toggleVoice = () => {
    if (listening) {
      recognition.current?.stop();
      setListening(false);
      return;
    }

    const Constructor =
      (window as unknown as { SpeechRecognition?: new () => unknown }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!Constructor) {
      toast('Voice input is not available in this build.', 'error');
      return;
    }

    const instance = new Constructor() as {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };

    instance.lang = 'en-US';
    instance.interimResults = false;
    instance.continuous = false;
    instance.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setValue((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    instance.onerror = () => {
      setListening(false);
      toast('Voice input failed. Check microphone permissions.', 'error');
    };
    instance.onend = () => setListening(false);

    recognition.current = instance;
    setListening(true);
    instance.start();
  };

  const workspace =
    workspaces.find((item) => item.id === (activeSession?.workspaceId ?? draft.workspaceId)) ?? null;

  const currentAgent = agents.find((agent) => agent.id === (activeSession?.agentId ?? draft.agentId));
  const modelLabel = (id: string) =>
    currentAgent?.modelLabels?.[id] ?? (id === 'default' ? 'CLI default' : id);

  const modelOptions = useMemo(() => {
    const pinned = currentAgent?.models ?? ['default'];
    if (currentAgent?.id !== 'opencode') return pinned;
    return [...pinned, ...liveModels.filter((id) => !pinned.includes(id))];
  }, [currentAgent, liveModels]);

  const model = activeSession?.model ?? draft.model;
  const effort = activeSession?.effort ?? draft.effort;
  const permission = activeSession?.permission ?? draft.permission;

  const setAgent = (agentId: string) => {
    setDraft({ agentId, model: 'default' });
    if (activeId) void app.patchSession(activeId, { agentId, model: 'default' });
  };

  const setModel = (next: string) => {
    setDraft({ model: next });
    if (activeId) void app.patchSession(activeId, { model: next });
  };

  const setEffort = (next: 'low' | 'medium' | 'high') => {
    setDraft({ effort: next });
    if (activeId) void app.patchSession(activeId, { effort: next });
  };

  const setPermission = (next: 'auto' | 'ask' | 'plan') => {
    setDraft({ permission: next });
    if (activeId) void app.patchSession(activeId, { permission: next });
  };

  const pickWorkspace = (id: string) => {
    setDraft({ workspaceId: id });
    if (activeId) app.selectSession(null);
  };

  const footerButton =
    'flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]';

  if (collapsed) {
    return (
      <div className="flex shrink-0">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Expand composer (Ctrl+L)"
          className="flex h-9 w-full items-center gap-2 rounded-[var(--radius-control)] border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
        >
          <AgentIcon agentId={currentAgent?.id ?? draft.agentId} size={15} />
          <span className="truncate font-medium text-[var(--text-primary)]">
            {currentAgent?.label ?? draft.agentId}
            {workspace ? ` · ${workspace.name}` : ''}
          </span>
          {value.trim() ? <span className="truncate text-[var(--text-muted)]">{value.trim()}</span> : null}
          <span className="ml-auto shrink-0 text-[11.5px] text-[var(--text-muted)]">Expand</span>
          <AppIcon name="chevronUp" size={12} />
        </button>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 flex-col gap-2">
      {queue.length > 0 && (
        <div className="tile shrink-0 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">
              Queued ({queue.length})
            </span>
            {queuePaused && (
              <span className="rounded-full bg-[var(--bg-control-active)] px-2 py-[1px] text-[12px] text-[var(--text-secondary)]">
                paused
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={() => void setQueuePaused(activeId ?? '', !queuePaused)}
                className="rounded-md px-2 py-1 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
              >
                {queuePaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => void clearQueue(activeId ?? '')}
                className="rounded-md px-2 py-1 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex flex-col gap-1">
            {queue.map((item, index) => (
              <div
                key={item.id}
                className="group flex items-center gap-2 rounded-[9px] bg-[var(--bg-control)] px-2 py-1.5"
              >
                <span className="w-4 shrink-0 text-right text-[12px] text-[var(--text-muted)]">
                  {index + 1}
                </span>
                <span
                  className="shrink-0 rounded-full px-1.5 text-[12px]"
                  style={{
                    background: item.source === 'telegram' ? '#3a2418' : '#1e2a3d',
                    color: item.source === 'telegram' ? '#D97757' : '#93C5FD',
                  }}
                >
                  {item.source === 'telegram' ? 'Telegram' : 'Desktop'}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-primary)]">
                  {item.text.replace(/\s+/g, ' ')}
                </span>
                <button
                  type="button"
                  title="Move up"
                  disabled={index === 0}
                  onClick={() => void reorderQueued(activeId ?? '', item.id, 'up')}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <AppIcon name="arrowUp" size={12} />
                </button>
                <button
                  type="button"
                  title="Move down"
                  disabled={index === queue.length - 1}
                  onClick={() => void reorderQueued(activeId ?? '', item.id, 'down')}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <AppIcon name="arrowDown" size={12} />
                </button>
                <button
                  type="button"
                  title="Send now"
                  onClick={() => void sendQueuedNow(activeId ?? '', item.id)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
                >
                  <AppIcon name="paperplane" size={12} />
                </button>
                <button
                  type="button"
                  title="Remove from queue"
                  onClick={() => void removeQueued(activeId ?? '', item.id)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--danger-fg)]"
                >
                  <AppIcon name="xmark" size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="tile shrink-0 p-3">
      <div className="relative">
        {slashOpen && (
          <div className="animate-pop absolute bottom-full left-0 z-50 mb-2 max-h-64 w-[360px] origin-bottom overflow-y-auto rounded-sub border border-edge bg-tile shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]">
            {agentSlashCommands.length > 0 && (
              <div className="pb-1">
                <div className="sticky top-0 z-10 flex items-center justify-between bg-tile px-2.5 pb-1 pt-2">
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    {agentId} commands ({agentSlashCommands.length})
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)]">to agent</span>
                </div>
                {agentSlashCommands.map((command, index) => (
                  <button
                    key={`agent-${command.name}`}
                    type="button"
                    onMouseEnter={() => setSlashIndex(index)}
                    onClick={() => void runCommand(command)}
                    className={cn(
                      'mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-[9px] px-2 py-1.5 text-left transition-colors',
                      index === slashIndex ? 'bg-subtile' : 'hover:bg-subtile/60',
                    )}
                  >
                    <span className="text-[12px] text-[var(--text-primary)]">{command.name}</span>
                    <span className="truncate text-[12px] text-[var(--text-secondary)]">{command.hint}</span>
                  </button>
                ))}
              </div>
            )}

            {shellSlashCommands.length > 0 && (
              <div
                className={cn(
                  'pb-1',
                  agentSlashCommands.length > 0 && 'border-t border-edge pt-1',
                )}
              >
                <div className="sticky top-0 z-10 flex items-center justify-between bg-tile px-2.5 pb-1 pt-2">
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    Shell commands ({shellSlashCommands.length})
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)]">local</span>
                </div>
                {shellSlashCommands.map((command, index) => {
                  const flatIndex = agentSlashCommands.length + index;
                  return (
                    <button
                      key={`shell-${command.name}`}
                      type="button"
                      onMouseEnter={() => setSlashIndex(flatIndex)}
                      onClick={() => void runCommand(command)}
                      className={cn(
                        'mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-[9px] px-2 py-1.5 text-left transition-colors',
                        flatIndex === slashIndex ? 'bg-subtile' : 'hover:bg-subtile/60',
                      )}
                    >
                      <span className="text-[12px] text-[var(--text-primary)]">{command.name}</span>
                      <span className="truncate text-[12px] text-[var(--text-secondary)]">{command.hint}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[color:var(--border-subtle)] px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]">
              <span>Tab to complete · Enter to send</span>
              <span>//cmd goes to the agent</span>
            </div>
          </div>
        )}

        <textarea
          ref={textarea}
          value={value}
          rows={1}
          spellCheck={false}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={activeId ? 'Type / for commands' : 'Describe a task or ask a question'}
          className="max-h-[170px] min-h-[34px] w-full resize-none bg-transparent px-1 py-1 text-[14px] leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
        />
      </div>

      {/* control bar */}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-edge2 pt-2">
        <div className="flex min-w-0 items-center gap-0.5">
          <Dropdown
            side="up"
            width={196}
            trigger={
              <button type="button" className={footerButton}>
                <AppIcon name="monitor" size={10} />
                <span>This computer</span>
                <AppIcon name="chevronDown" size={9} />
              </button>
            }
          >
            <MenuLabel>Environment</MenuLabel>
            <MenuItem icon={<AppIcon name="checkmark" size={12} />}>This computer</MenuItem>
            <MenuItem icon={<AppIcon name="monitor" size={12} />} onClick={() => setUi({ settings: true })}>
              Connection settings…
            </MenuItem>
          </Dropdown>

          <Dropdown
            side="up"
            width={252}
            trigger={
              <button type="button" className={cn(footerButton, 'max-w-[170px]')}>
                <span className="truncate">
                  {workspace ? workspace.name : 'Choose folder'}
                </span>
                <AppIcon name="chevronDown" size={9} />
              </button>
            }
          >
            <MenuLabel>Workspace</MenuLabel>
            {workspaces.map((item) => (
              <MenuItem
                key={item.id}
                icon={item.id === workspace?.id ? <AppIcon name="checkmark" size={12} /> : <span />}
                onClick={() => pickWorkspace(item.id)}
              >
                {item.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem
              icon={<AppIcon name="folderPlus" size={12} />}
              onClick={async () => {
                const picked = await window.hfcode?.pickFolder();
                if (picked) await app.addWorkspace(picked);
              }}
            >
              Choose folder…
            </MenuItem>
          </Dropdown>

          <Dropdown
            side="up"
            width={252}
            trigger={
              <button
                type="button"
                className="ml-0.5 flex items-center gap-1.5 rounded-md border border-[color:var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 text-[12px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-active)]"
              >
                <AgentIcon agentId={agentId} size={15} />
                <span className="max-w-[120px] truncate">
                  {currentAgent?.label ?? draft.agentId}
                  {model !== 'default' ? ` · ${model.split('/').pop()}` : ''}
                </span>
                <AppIcon name="chevronDown" size={9} />
              </button>
            }
          >
            <MenuLabel>Agent</MenuLabel>
            {agents.map((agent) => (
              <MenuItem
                key={agent.id}
                icon={<AgentIcon agentId={agent.id} size={15} />}
                onClick={() => setAgent(agent.id)}
              >
                <span className="flex items-center gap-1.5">
                  {agent.label}
                  {!agent.available && (
                    <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-yellow">
                      not found
                    </span>
                  )}
                </span>
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuLabel>Model</MenuLabel>
            <div
              className="truncate px-2.5 pb-1.5 text-[12px] text-[var(--text-muted)]"
              title={modelLabel(model)}
            >
              Active: {modelLabel(model)}
            </div>
            {modelOptions.map((item) => (
              <MenuItem
                key={item}
                icon={item === model ? <AppIcon name="checkmark" size={12} /> : <span />}
                onClick={() => setModel(item)}
              >
                <span className="truncate">{modelLabel(item)}</span>
              </MenuItem>
            ))}
          </Dropdown>

          <Dropdown
            side="up"
            align="right"
            width={172}
            trigger={
              <button type="button" className={footerButton}>
                <span className="capitalize">{effort}</span>
                <AppIcon name="chevronDown" size={9} />
              </button>
            }
          >
            <MenuLabel>Effort</MenuLabel>
            {EFFORTS.map((item) => (
              <MenuItem
                key={item}
                icon={item === effort ? <AppIcon name="checkmark" size={12} /> : <span />}
                onClick={() => setEffort(item)}
              >
                <span className="capitalize">{item}</span>
              </MenuItem>
            ))}
          </Dropdown>

          <Dropdown
            side="up"
            align="right"
            width={172}
            trigger={
              <button type="button" className={footerButton}>
                <span>{PERMISSION_LABEL[permission]}</span>
                <AppIcon name="chevronDown" size={9} />
              </button>
            }
          >
            <MenuLabel>Mode</MenuLabel>
            {PERMISSIONS.map((item) => (
              <MenuItem
                key={item}
                icon={item === permission ? <AppIcon name="checkmark" size={12} /> : <span />}
                onClick={() => setPermission(item)}
              >
                <span>{PERMISSION_LABEL[item]}</span>
              </MenuItem>
            ))}
          </Dropdown>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Retract composer (Ctrl+L)"
            aria-label="Retract composer"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] text-muted transition-colors hover:bg-subtile hover:text-ink"
          >
            <AppIcon name="chevronDown" size={13} />
          </button>

          <Dropdown
            side="up"
            align="right"
            width={214}
            trigger={
              <button
                type="button"
                title="Attach files, folders, or dictate"
                className="flex h-8 w-8 items-center justify-center rounded-[10px] text-muted transition-colors hover:bg-subtile hover:text-ink"
              >
                <AppIcon name="paperclip" size={15} />
              </button>
            }
          >
            <MenuItem icon={<AppIcon name="paperclip" size={12} />} onClick={() => void attachFiles()}>
              Attach files…
            </MenuItem>
            <MenuItem
              icon={<AppIcon name="folderPlus" size={12} />}
              onClick={async () => {
                const picked = await window.hfcode?.pickFolder();
                if (picked) await app.addWorkspace(picked);
              }}
            >
              Add folder to workspaces…
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<AppIcon name="mic" size={12} />} onClick={toggleVoice}>
              {listening ? 'Stop dictation' : 'Voice input'}
            </MenuItem>
            <MenuItem icon={<AppIcon name="monitor" size={12} />} onClick={() => setUi({ search: true })}>
              Search sessions
            </MenuItem>
          </Dropdown>

          <button
            type="button"
            onClick={insertNewline}
            title="Insert newline"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] text-muted transition-colors hover:bg-subtile hover:text-ink"
          >
            <AppIcon name="cornerDownLeft" size={14} />
          </button>

          {busy ? (
            <button
              type="button"
              onClick={() => void stop()}
              title="Stop the agent (Ctrl+C)"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sub border border-[color:var(--border-subtle)] bg-[var(--danger-bg)] text-[var(--danger-fg)] transition-transform hover:-translate-y-[1px]"
            >
              <AppIcon name="square" size={12} color="var(--danger-fg)" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!value.trim()}
              title={busy ? 'Queue prompt (agent is busy)' : 'Send'}
              aria-label={busy ? 'Queue prompt' : 'Send'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sub bg-[var(--send-bg)] text-[var(--send-fg)] transition-transform hover:-translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <AppIcon name="arrowUp" size={18} color="var(--send-fg)" />
            </button>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
