/**
 * Slash-command registry shared by the renderer (autocomplete) and the daemon
 * (exact-match routing).
 *
 * Rule of thumb: only names in SHELL_COMMANDS are executed by the app. Everything
 * else — including agent-native commands like /models or /compact — is forwarded
 * to the live PTY untouched. `//name` always bypasses the shell layer.
 */

export interface SlashCommand {
  /** Includes the leading slash, e.g. `/models`. */
  name: string;
  hint: string;
  /** True when the command expects an argument, so the UI inserts a space. */
  takesArg?: boolean;
}

export const SHELL_COMMANDS: SlashCommand[] = [
  { name: '/clear', hint: 'Clear this conversation' },
  { name: '/diff', hint: 'Show the uncommitted diff' },
  { name: '/git', hint: 'Branch and line stats' },
  { name: '/agent', hint: 'Show or switch the CLI agent', takesArg: true },
  { name: '/effort', hint: 'low | medium | high', takesArg: true },
  { name: '/kill', hint: 'Interrupt the running agent' },
  { name: '/help', hint: 'Shell commands (use //help for the agent)' },
];

export const AGENT_COMMANDS: Record<string, SlashCommand[]> = {
  opencode: [
    { name: '/init', hint: 'Analyze the project and write AGENTS.md', takesArg: true },
    { name: '/compact', hint: 'Compact the conversation context' },
    { name: '/models', hint: 'Pick a model or provider' },
    { name: '/connect', hint: 'Connect a provider / API key', takesArg: true },
    { name: '/sessions', hint: 'List and resume sessions' },
    { name: '/undo', hint: 'Revert the last turn' },
    { name: '/redo', hint: 'Reapply the last reverted turn' },
    { name: '/share', hint: 'Share this conversation' },
    { name: '/status', hint: 'Agent, model and token status' },
    { name: '/themes', hint: 'Switch the TUI theme' },
    { name: '/new', hint: 'Start a fresh agent session' },
    { name: '/help', hint: 'Agent-native help (or type //help)' },
  ],
  'free-pi': [
    { name: '/help', hint: 'Agent-native help (or type //help)' },
    { name: '/model', hint: 'Show or switch the model', takesArg: true },
    { name: '/clear', hint: 'Clear the agent context (use //clear)' },
    { name: '/compact', hint: 'Compact the agent context' },
    { name: '/status', hint: 'Agent status' },
  ],
  clixad: [
    { name: '/help', hint: 'Agent-native help (or type //help)' },
    { name: '/model', hint: 'Show or switch the model', takesArg: true },
    { name: '/compact', hint: 'Compact the context' },
    { name: '/status', hint: 'Agent status' },
  ],
};

/** Agent commands for the active CLI (empty for unknown agents). */
export function agentCommandsFor(agentId: string | undefined): SlashCommand[] {
  if (!agentId) return [];
  return AGENT_COMMANDS[agentId] ?? [];
}

/** True only for an exact shell command name (`/clear`, not `/models`). */
export function isShellCommand(text: string): boolean {
  const name = text.trim().split(/\s+/)[0] ?? '';
  return SHELL_COMMANDS.some((command) => command.name === name);
}

/** `/cmd args` → `cmd`, without the slash. */
export function commandName(text: string): string {
  return (text.trim().split(/\s+/)[0] ?? '').replace(/^\//, '');
}

/** Strip one slash from a `//cmd` escape so the agent receives `/cmd`. */
export function unescapeAgentCommand(text: string): string {
  return text.startsWith('//') ? text.slice(1) : text;
}
