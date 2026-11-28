import React, { useEffect, useState } from 'react';
import { useApp } from '../../store';
import { Button, Dropdown, Field, MenuItem, Modal, TextInput } from '../ui';
import { AppIcon } from '../ui/AppIcon';
import type { CustomAgent } from '../../../shared/types';

export default function SettingsModal() {
  const { ui, setUi, settings, agents, saveSettings } = useApp();
  const [token, setToken] = useState('');
  const [userId, setUserId] = useState('');
  const [rootDir, setRootDir] = useState('');
  const [commands, setCommands] = useState<Record<string, string>>({});
  const [backendModel, setBackendModel] = useState('');
  const [customAgents, setCustomAgents] = useState<CustomAgent[]>([]);
  const [customModels, setCustomModels] = useState<Record<string, string[]>>({});
  const [cliDraft, setCliDraft] = useState({ name: '', command: '', args: '', modelFlag: '', models: '' });
  const [modelAgent, setModelAgent] = useState('opencode');
  const [modelId, setModelId] = useState('');

  const open = ui.settings;

  useEffect(() => {
    if (!open || !settings) return;
    setToken('');
    setUserId(settings.allowedUserId);
    setRootDir(settings.rootDir);
    setCommands({ ...settings.agentCommands });
    setBackendModel(settings.backendModel ?? '');
    setCustomAgents([...(settings.customAgents ?? [])]);
    setCustomModels({ ...(settings.customModels ?? {}) });
    setCliDraft({ name: '', command: '', args: '', modelFlag: '', models: '' });
    setModelId('');
  }, [open, settings]);

  const parseList = (value: string) =>
    value
      .split(/[,\n]/)
      .map((item) => item.trim())
      .filter(Boolean);

  const addCli = () => {
    const label = cliDraft.name.trim();
    const command = cliDraft.command.trim();
    if (!label || !command) return;
    const slug = label.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    const id = `custom-${slug}-${Date.now().toString(36).slice(-4)}`;
    setCustomAgents((prev) => [
      ...prev,
      {
        id,
        label,
        command,
        args: cliDraft.args.split(/\s+/).filter(Boolean),
        models: parseList(cliDraft.models),
        modelFlag: cliDraft.modelFlag.trim() || undefined,
      },
    ]);
    setCliDraft({ name: '', command: '', args: '', modelFlag: '', models: '' });
  };

  const addModel = () => {
    const models = parseList(modelId);
    if (!models.length || !modelAgent) return;
    setCustomModels((prev) => ({
      ...prev,
      [modelAgent]: Array.from(new Set([...(prev[modelAgent] ?? []), ...models])),
    }));
    setModelId('');
  };

  const save = () => {
    const patch = {
      allowedUserId: userId.trim(),
      rootDir: rootDir.trim(),
      agentCommands: Object.fromEntries(
        Object.entries(commands).filter(([, value]) => value.trim().length > 0),
      ),
      backendModel: backendModel.trim() || undefined,
      customAgents,
      customModels,
    } as Parameters<typeof saveSettings>[0];
    // Blank input keeps the token already stored on the daemon.
    if (token.trim() && !token.trim().startsWith('••')) patch.telegramToken = token.trim();
    void saveSettings(patch);
    setUi({ settings: false });
  };

  return (
    <Modal
      open={open}
      onClose={() => setUi({ settings: false })}
      title="Settings"
      subtitle="Local only."
      width={600}
      scrollClassName="no-scrollbar"
      footer={
        <>
          <Button variant="ghost" onClick={() => setUi({ settings: false })}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <section>
          <div className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-dim">Telegram</div>

          <Field
            label="Bot token"
            hint={
              settings?.telegramTokenSet
                ? `Saved (${settings.telegramToken}) · Leave blank to keep`
                : 'From @BotFather'
            }
          >
            <TextInput value={token} onChange={setToken} type="password" mono placeholder="123456:ABC-DEF…" />
          </Field>

          <Field label="Allowed user ID" hint="Numeric ID from @userinfobot">
            <TextInput value={userId} onChange={setUserId} mono placeholder="635640566" />
          </Field>
        </section>

        <section>
          <div className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-dim">Background worker</div>
          <Field label="Worker model" hint="For auto-titles & summaries (provider/model)">
            <TextInput
              value={backendModel}
              onChange={setBackendModel}
              mono
              placeholder="openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
            />
          </Field>
        </section>

        <section>
          <div className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-dim">Workspace</div>
          <Field label="Root folder" hint="Default folder for workspaces">
            <TextInput value={rootDir} onChange={setRootDir} mono placeholder="C:\Users\you\Documents" />
          </Field>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-dim">Agent CLIs</div>
            <span className="text-[11px] text-dim">Optional path overrides</span>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {agents.map((agent) => (
              <Field key={agent.id} label={agent.label}>
                <TextInput
                  value={commands[agent.id] ?? ''}
                  onChange={(value) => setCommands((prev) => ({ ...prev, [agent.id]: value }))}
                  mono
                  placeholder={agent.command}
                />
              </Field>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-dim">Custom CLIs</div>
            <span className="text-[11px] text-dim">Add your own local agent</span>
          </div>

          {customAgents.length > 0 && (
            <div className="mb-3 space-y-1.5">
              {customAgents.map((agent) => (
                <div
                  key={agent.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-semibold text-[var(--text-primary)]">{agent.label}</div>
                    <div className="truncate text-[11px] text-[var(--text-muted)]">{agent.command}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${agent.label}`}
                    onClick={() => setCustomAgents((prev) => prev.filter((item) => item.id !== agent.id))}
                    className="shrink-0 rounded px-1 text-[15px] text-[var(--text-muted)] hover:text-[var(--danger-fg)]"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            <Field label="Name">
              <TextInput
                value={cliDraft.name}
                onChange={(value) => setCliDraft((prev) => ({ ...prev, name: value }))}
                placeholder="my-agent"
              />
            </Field>
            <Field label="Command">
              <TextInput
                value={cliDraft.command}
                onChange={(value) => setCliDraft((prev) => ({ ...prev, command: value }))}
                mono
                placeholder="my-agent-cli"
              />
            </Field>
            <Field label="Arguments" hint="Space separated">
              <TextInput
                value={cliDraft.args}
                onChange={(value) => setCliDraft((prev) => ({ ...prev, args: value }))}
                mono
                placeholder="--interactive"
              />
            </Field>
            <Field label="Model flag" hint="Optional, e.g. --model">
              <TextInput
                value={cliDraft.modelFlag}
                onChange={(value) => setCliDraft((prev) => ({ ...prev, modelFlag: value }))}
                mono
                placeholder="--model"
              />
            </Field>
            <div className="col-span-2">
              <Field label="Models" hint="Comma separated; also editable below">
                <TextInput
                  value={cliDraft.models}
                  onChange={(value) => setCliDraft((prev) => ({ ...prev, models: value }))}
                  mono
                  placeholder="local-model-a, local-model-b"
                />
              </Field>
            </div>
          </div>
          <Button variant="default" disabled={!cliDraft.name.trim() || !cliDraft.command.trim()} onClick={addCli}>
            Add CLI
          </Button>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-dim">Local models</div>
            <span className="text-[11px] text-dim">Show in the model picker</span>
          </div>

          {Object.entries(customModels).some(([, models]) => models.length > 0) && (
            <div className="mb-3 space-y-2">
              {Object.entries(customModels).map(([agentId, models]) => {
                if (!models.length) return null;
                const label = agents.find((agent) => agent.id === agentId)?.label ?? agentId;
                return (
                  <div key={agentId}>
                    <div className="mb-1 text-[11px] font-semibold text-[var(--text-secondary)]">{label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {models.map((model) => (
                        <span
                          key={model}
                          className="inline-flex items-center gap-1 rounded-md border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
                        >
                          {model}
                          <button
                            type="button"
                            aria-label={`Remove ${model}`}
                            onClick={() =>
                              setCustomModels((prev) => ({
                                ...prev,
                                [agentId]: (prev[agentId] ?? []).filter((item) => item !== model),
                              }))
                            }
                            className="text-[var(--text-muted)] hover:text-[var(--danger-fg)]"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-[1fr_1.4fr_auto] items-end gap-2">
            <div className="min-w-0">
              <div className="mb-1.5 text-[12px] text-[var(--text-secondary)]">CLI</div>
              <Dropdown
                className="w-full"
                side="up"
                width={220}
                trigger={
                  <button
                    type="button"
                    className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-control)] px-2.5 text-[12px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-hover)]"
                  >
                    <span className="truncate">
                      {agents.find((agent) => agent.id === modelAgent)?.label ?? modelAgent}
                    </span>
                    <AppIcon name="chevronDown" size={12} />
                  </button>
                }
              >
                {agents.map((agent) => (
                  <MenuItem key={agent.id} onClick={() => setModelAgent(agent.id)}>
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="truncate">{agent.label}</span>
                      {modelAgent === agent.id && <span className="text-[var(--accent-success)]">✓</span>}
                    </span>
                  </MenuItem>
                ))}
              </Dropdown>
            </div>
            <div className="min-w-0">
              <div className="mb-1.5 text-[12px] text-[var(--text-secondary)]">Model id</div>
              <TextInput
                value={modelId}
                onChange={setModelId}
                mono
                placeholder="ollama/qwen2.5-coder:7b"
              />
            </div>
            <Button variant="default" className="h-9" disabled={!modelId.trim()} onClick={addModel}>
              Add
            </Button>
          </div>
        </section>
      </div>
    </Modal>
  );
}
