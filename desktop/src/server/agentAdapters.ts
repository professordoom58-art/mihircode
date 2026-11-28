/**
 * Pluggable CLI agent adapters.
 *
 * Every agent is described declaratively; the runner only needs to know how to
 * launch it and (optionally) how to run it headlessly. Adding a new CLI means
 * adding one entry here — the UI, DB and Telegram bridge pick it up
 * automatically.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { AgentInfo, CustomAgent } from '../shared/types';

export interface AgentDefinition {
  id: string;
  label: string;
  command: string;
  args: string[];
  description: string;
  /** Flag used to pass the selected model, when the CLI supports one. */
  modelFlag?: string;
  /** Models offered in the composer. "default" means "let the CLI decide". */
  models?: string[];
  /** Human labels for model ids. */
  modelLabels?: Record<string, string>;
  /** Native context-compaction command, when the CLI has one. */
  compactCommand?: string;
  /** One-liner shown in the terminal when the binary is missing. */
  installHint?: string;
  /** Build args for a one-shot (non-interactive) run. */
  headless?: (prompt: string) => string[];
  env?: Record<string, string>;
}

export const AGENTS: AgentDefinition[] = [
  {
    id: 'opencode',
    label: 'opencode',
    command: 'opencode',
    args: [],
    description: 'OpenCode — full TUI coding agent',
    modelFlag: '-m',
    models: [
      'default',
      'opencode/deepseek-v4.1-flash-free',
      'openrouter/particle-ai/particle-1:free',
      'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ],
    modelLabels: {
      default: 'CLI default',
      'opencode/deepseek-v4.1-flash-free': 'DeepSeek V4.1 Flash Free · OpenCode',
      'openrouter/particle-ai/particle-1:free': 'Particle-1 (free) · OpenRouter',
      'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free':
        'Nemotron 3 Nano (free) · OpenRouter',
    },
    compactCommand: '/compact',
    installHint: 'curl -fsSL https://opencode.ai/install | bash',
    headless: (prompt) => ['run', prompt],
  },
  {
    id: 'free-pi',
    label: 'free-pi',
    // Always launched through npx with -y so a remote/Telegram start never blocks
    // on npx's "Ok to proceed?" install prompt.
    command: 'npx',
    args: ['-y', 'free-pi-cli@latest'],
    description: 'free-pi CLI agent (via npx -y free-pi-cli@latest)',
    models: ['default'],
    compactCommand: '/compact',
    installHint: 'npm install -g free-pi-cli',
  },
  {
    id: 'perch',
    label: 'Perch',
    command: 'perch',
    args: [],
    description: 'Perch — interactive coding agent',
    models: ['deepseek-v4.1-flash', 'glm-3.5'],
    compactCommand: '/compact',
    installHint: 'npm install -g perchai-cli && perch login',
  },
  {
    id: 'freebuff',
    label: 'Freebuff',
    command: 'freebuff',
    args: [],
    description: 'Freebuff — interactive coding agent',
    models: ['deepseek-v4.1-flash'],
    compactCommand: '/compact',
    installHint: 'npm install -g freebuff',
  },
  {
    id: 'freecode',
    label: 'Freecode',
    command: 'freecode',
    args: [],
    description: 'Freecode — interactive coding agent',
    models: ['default'],
    compactCommand: '/compact',
    installHint: 'npm install -g freecode-sh && freecode login',
  },
  {
    id: 'clixad',
    label: 'clixad',
    command: 'clixad',
    args: [],
    description: 'Clixad — interactive coding agent',
    models: ['deepseek-v4.1-flash'],
    compactCommand: '/compact',
    installHint: 'npm install -g clixad && clixad login',
  },
  {
    id: 'powershell',
    label: 'powershell',
    command: 'powershell.exe',
    args: ['-NoLogo'],
    description: 'Raw PowerShell — run any command manually',
    models: ['default'],
    installHint: 'Built into Windows — nothing to install.',
  },
];

/** Output fragments that mean the CLI is waiting for a human decision. */
export const PROMPT_PATTERNS: RegExp[] = [
  /\(y\/n\)/i,
  /\[y\/n\]/i,
  /\[Y\/n\]/,
  /\[y\/N\]/,
  /allow once/i,
  /allow always/i,
  /permission required/i,
  /approve tool/i,
  /run command\?/i,
  /^\s*reject\s*$/im,
];

const availabilityCache = new Map<string, { at: number; available: boolean }>();

export function commandAvailable(command: string): boolean {
  const cached = availabilityCache.get(command);
  if (cached && Date.now() - cached.at < 30_000) return cached.available;

  let available = false;
  try {
    if (command.includes('/') || command.includes('\\')) {
      available = existsSync(command);
    } else {
      const finder = process.platform === 'win32' ? 'where.exe' : 'which';
      execFileSync(finder, [command], { stdio: 'ignore', timeout: 4000 });
      available = true;
    }
  } catch {
    available = false;
  }

  availabilityCache.set(command, { at: Date.now(), available });
  return available;
}

/** Resolve an agent, applying any command overrides saved in Settings. */
export function getAgent(
  id: string,
  overrides: Record<string, string> = {},
  customAgents: CustomAgent[] = [],
): AgentDefinition | undefined {
  const definition = AGENTS.find((agent) => agent.id === id) ?? customDefinition(customAgents.find((agent) => agent.id === id));
  if (!definition) return undefined;

  const override = overrides[id]?.trim();
  if (!override) return definition;

  return { ...definition, command: override, id: definition.id };
}

function customDefinition(agent: CustomAgent | undefined): AgentDefinition | undefined {
  if (!agent) return undefined;
  return {
    id: agent.id,
    label: agent.label,
    command: agent.command,
    args: agent.args ?? [],
    description: 'Custom CLI agent',
    modelFlag: agent.modelFlag,
    models: Array.from(new Set(['default', ...(agent.models ?? [])])),
    installHint: `Install or point Settings at ${agent.command}`,
  };
}

export function listAgents(
  overrides: Record<string, string> = {},
  customAgents: CustomAgent[] = [],
  customModels: Record<string, string[]> = {},
): AgentInfo[] {
  const definitions = [...AGENTS, ...customAgents.map(customDefinition).filter((agent): agent is AgentDefinition => Boolean(agent))];
  return definitions.map((definition) => {
    const resolved = getAgent(definition.id, overrides, customAgents) ?? definition;
    const extras = customModels[definition.id] ?? [];
    const models = Array.from(new Set([...(definition.models ?? ['default']), ...extras]));
    const modelLabels = { ...definition.modelLabels };
    for (const model of extras) modelLabels[model] = model;
    return {
      id: definition.id,
      label: definition.label,
      command: resolved.command,
      args: definition.args,
      description: definition.description,
      supportsHeadless: Boolean(definition.headless),
      available: commandAvailable(resolved.command),
      models,
      modelLabels,
      compactCommand: definition.compactCommand,
      installHint: definition.installHint,
    };
  });
}

export function buildArgs(definition: AgentDefinition, model: string): string[] {
  const args = [...definition.args];
  if (definition.modelFlag && model && model !== 'default') {
    args.push(definition.modelFlag, model);
  }
  return args;
}

export function buildCommandLine(definition: AgentDefinition, args: string[]): string {
  for (const value of [definition.command, ...args]) {
    if (/[\r\n\x00%]/.test(value)) {
      throw new Error('Refusing unsafe cmd.exe command line');
    }
  }
  const quote = (value: string): string =>
    value === '' ? '""' : /[\s"&|<>^()]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
  return [definition.command, ...args].map(quote).join(' ');
}
