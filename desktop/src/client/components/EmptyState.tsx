import React, { useState } from 'react';
import { AppIcon } from './ui/AppIcon';
import { useApp } from '../store';
import { cn, shortPath } from '../lib/format';
import { greetingForNow } from '../lib/greetings';

export default function EmptyState() {
  const app = useApp();
  const { workspaces, draft, setDraft, addWorkspace, agents } = app;
  const [greeting] = useState(greetingForNow);

  const selectedWorkspace = draft.workspaceId ?? workspaces[0]?.id ?? null;
  const selectedAgent = draft.agentId ?? agents[0]?.id ?? null;

  const chooseFolder = async () => {
    const picked = await window.hfcode?.pickFolder();
    if (picked) await addWorkspace(picked);
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6">
      <div className="flex flex-col items-center gap-4">
        <div className="text-center text-[13px] font-medium text-[var(--text-secondary)]">{greeting}</div>
        <div className="workspace-picker-card w-full max-w-[380px] overflow-hidden rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] shadow-[0_18px_48px_-24px_rgba(0,0,0,0.25)]">
        <div className="px-4 pb-1.5 pt-3.5 text-[12px] text-[var(--text-secondary)]">Workspace</div>

        <div className="workspace-list no-scrollbar max-h-[260px] overflow-y-auto px-1.5 pb-1.5">
          {workspaces.length === 0 && (
            <div className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              No folders yet. Add one below.
            </div>
          )}

          {workspaces.map((workspace) => {
            const selected = workspace.id === selectedWorkspace;
            return (
              <button
                key={workspace.id}
                type="button"
                onClick={() => setDraft({ workspaceId: workspace.id })}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                  selected ? 'bg-[var(--bg-control-active)]' : 'hover:bg-[var(--bg-control-active)]',
                )}
              >
                <AppIcon name="FolderClosed" size={16} muted />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium leading-snug text-[var(--text-primary)]">
                    {workspace.name}
                  </span>
                  <span
                    className="mt-0.5 block truncate text-[12px] leading-snug text-[var(--text-secondary)]"
                    title={workspace.path}
                  >
                    {shortPath(workspace.path, 44)}
                  </span>
                </span>
                {selected && <AppIcon name="Check" size={16} />}
              </button>
            );
          })}
        </div>

        <div className="border-t border-[color:var(--border-subtle)] px-1.5 py-1.5">
          <button
            type="button"
            onClick={() => void chooseFolder()}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-active)] hover:text-[var(--text-primary)]"
          >
            <AppIcon name="FolderPlus" size={16} />
            Add folder…
          </button>
        </div>

        <div className="border-t border-[color:var(--border-subtle)] px-3 pb-3 pt-2.5">
          <div className="mb-2 text-[12px] text-[var(--text-secondary)]">Agent</div>
          <div className="flex flex-wrap gap-1.5">
            {agents.map((agent) => {
              const active = agent.id === selectedAgent;
              return (
                <button
                  key={agent.id}
                  type="button"
                  title={`${agent.label}${agent.available ? '' : ' — not on PATH'}`}
                  onClick={() => setDraft({ agentId: agent.id, model: 'default' })}
                  className={cn(
                    'flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12.5px] transition-colors',
                    active
                      ? 'border-[#3a3a3a] bg-[var(--bg-control-active)] text-[var(--text-primary)]'
                      : 'border-[color:var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                    !agent.available && 'opacity-60',
                  )}
                >
                  {agent.id === 'powershell' ? 'shell' : agent.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
