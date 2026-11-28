import React, { useEffect, useState } from 'react';
import { AppIcon } from '../ui/AppIcon';
import { useApp } from '../../store';
import { api, type PluginEntry } from '../../lib/api';
import { Button, EmptyHint, Field, IconButton, Modal, StatusChip, TextInput } from '../ui';

const KIND_LABEL: Record<string, string> = {
  local: 'Local',
  remote: 'Remote',
  agent: 'Agent CLI',
  plugin: 'Plugin',
  mcp: 'MCP',
  skill: 'Skill',
};

export default function PluginsModal() {
  const { ui, setUi, toast, settings, saveSettings } = useApp();
  const [plugins, setPlugins] = useState<PluginEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [addMode, setAddMode] = useState<'mcp' | 'plugin' | null>(null);
  const [mcpDraft, setMcpDraft] = useState({ name: '', command: '', args: '', url: '' });
  const [pluginDraft, setPluginDraft] = useState({ name: '', command: '', description: '' });

  const open = ui.plugins;

  const load = () => {
    setBusy(true);
    api
      .plugins()
      .then(setPlugins)
      .catch(() => toast('Could not load connectors.', 'error'))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const addMcp = async () => {
    const name = mcpDraft.name.trim();
    const command = mcpDraft.command.trim();
    const url = mcpDraft.url.trim();
    if (!name || (!command && !url)) return;
    const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    await saveSettings({
      mcpServers: [
        ...(settings?.mcpServers ?? []),
        {
          id: `mcp-${slug}`,
          name,
          transport: command ? 'stdio' : 'http',
          command,
          args: mcpDraft.args.split(/\s+/).filter(Boolean),
          url,
          enabled: true,
        },
      ],
    });
    setMcpDraft({ name: '', command: '', args: '', url: '' });
    setAddMode(null);
    load();
  };

  const addPlugin = async () => {
    const name = pluginDraft.name.trim();
    const command = pluginDraft.command.trim();
    if (!name || !command) return;
    const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    await saveSettings({
      customPlugins: [
        ...(settings?.customPlugins ?? []),
        { id: `plugin-${slug}`, name, command, description: pluginDraft.description.trim() },
      ],
    });
    setPluginDraft({ name: '', command: '', description: '' });
    setAddMode(null);
    load();
  };

  const removeConnector = async (plugin: PluginEntry) => {
    if (plugin.kind === 'mcp') {
      await saveSettings({
        mcpServers: (settings?.mcpServers ?? []).filter((server) => server.id !== plugin.id),
      });
    } else if (plugin.kind === 'plugin') {
      await saveSettings({
        customPlugins: (settings?.customPlugins ?? []).filter((item) => item.id !== plugin.id),
      });
    }
    load();
  };

  return (
    <Modal
      open={open}
      onClose={() => setUi({ plugins: false })}
      title="Plugins & connectors"
      subtitle="Plugins, MCP servers and local skills shared with every session"
      width={600}
      footer={
        <Button variant="ghost" onClick={() => setUi({ settings: true })}>
          Open settings
        </Button>
      }
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-wider text-dim">
          {plugins.length} connector{plugins.length === 1 ? '' : 's'}
        </span>
        <div className="flex items-center gap-1.5">
          <Button variant="default" onClick={() => setAddMode(addMode === 'mcp' ? null : 'mcp')}>
            + MCP
          </Button>
          <Button variant="default" onClick={() => setAddMode(addMode === 'plugin' ? null : 'plugin')}>
            + Plugin
          </Button>
          <IconButton title="Refresh" size="sm" onClick={load}>
            <AppIcon motion="refresh" size={16} active={busy} />
          </IconButton>
        </div>
      </div>

      {addMode === 'mcp' && (
        <div className="mb-3 rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] p-3">
          <div className="mb-2 text-[12px] font-semibold text-[var(--text-primary)]">Add MCP server</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <Field label="Name">
              <TextInput
                value={mcpDraft.name}
                onChange={(value) => setMcpDraft((prev) => ({ ...prev, name: value }))}
                placeholder="my-mcp"
              />
            </Field>
            <Field label="Command">
              <TextInput
                value={mcpDraft.command}
                onChange={(value) => setMcpDraft((prev) => ({ ...prev, command: value }))}
                mono
                placeholder="npx -y my-mcp-server"
              />
            </Field>
            <Field label="Arguments">
              <TextInput
                value={mcpDraft.args}
                onChange={(value) => setMcpDraft((prev) => ({ ...prev, args: value }))}
                mono
                placeholder="--port 3000"
              />
            </Field>
            <Field label="Or HTTP URL">
              <TextInput
                value={mcpDraft.url}
                onChange={(value) => setMcpDraft((prev) => ({ ...prev, url: value }))}
                mono
                placeholder="http://127.0.0.1:3000/mcp"
              />
            </Field>
          </div>
          <div className="mt-2 flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setAddMode(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!mcpDraft.name.trim() || (!mcpDraft.command.trim() && !mcpDraft.url.trim())}
              onClick={addMcp}
            >
              Add MCP
            </Button>
          </div>
        </div>
      )}

      {addMode === 'plugin' && (
        <div className="mb-3 rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] p-3">
          <div className="mb-2 text-[12px] font-semibold text-[var(--text-primary)]">Add plugin</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <Field label="Name">
              <TextInput
                value={pluginDraft.name}
                onChange={(value) => setPluginDraft((prev) => ({ ...prev, name: value }))}
                placeholder="my-plugin"
              />
            </Field>
            <Field label="Command or path">
              <TextInput
                value={pluginDraft.command}
                onChange={(value) => setPluginDraft((prev) => ({ ...prev, command: value }))}
                mono
                placeholder="C:\\tools\\my-plugin.exe"
              />
            </Field>
            <div className="col-span-2">
              <Field label="Description">
                <TextInput
                  value={pluginDraft.description}
                  onChange={(value) => setPluginDraft((prev) => ({ ...prev, description: value }))}
                  placeholder="What this plugin adds"
                />
              </Field>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setAddMode(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!pluginDraft.name.trim() || !pluginDraft.command.trim()}
              onClick={addPlugin}
            >
              Add plugin
            </Button>
          </div>
        </div>
      )}

      {plugins.length === 0 && <EmptyHint>No connectors reported by the daemon.</EmptyHint>}

      <div className="space-y-1.5">
        {plugins.map((plugin) => (
          <div
            key={plugin.id}
            className="flex items-center gap-3 rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[12px] text-[var(--text-primary)]">{plugin.name}</span>
                <span className="rounded border border-[#333333] px-1.5 py-[1px] text-[12px] uppercase text-dim">
                  {KIND_LABEL[plugin.kind] ?? plugin.kind}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[12px] text-dim" title={plugin.detail}>
                {plugin.detail}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <StatusChip status={plugin.status} />
              {(plugin.kind === 'mcp' || plugin.kind === 'plugin') && (
                <IconButton title={`Remove ${plugin.name}`} size="sm" onClick={() => removeConnector(plugin)}>
                  <AppIcon name="xmark" size={12} />
                </IconButton>
              )}
            </div>
          </div>
        ))}
      </div>

      <p className="mt-4 text-[12px] leading-relaxed text-dim">
        Custom MCP servers and plugins are shared with new CLI sessions through
        MIHRCODE_MCP_SERVERS and MIHRCODE_PLUGINS. Skills are discovered from local SKILL.md
        folders such as ~/.agents/skills.
      </p>
    </Modal>
  );
}
