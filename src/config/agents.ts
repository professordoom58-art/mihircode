/**
 * Agent registry + terminal interaction tables.
 *
 * Adding a new CLI agent is a one-line change: append an entry to AGENTS.
 * The command is resolved through `cmd.exe` on Windows, so npm/bun global
 * shims such as `opencode.cmd`, `free-pi.cmd` and `clixad.cmd` work without
 * needing the full path.
 */

export interface AgentDefinition {
  /** Executable name or absolute path. */
  command: string;
  /** Arguments passed to the executable. */
  args: string[];
  /** Shown in /start and /help. */
  description: string;
  /** Extra environment variables injected into the PTY. */
  env?: Record<string, string>;
}

export const AGENTS: Record<string, AgentDefinition> = {
  opencode: {
    command: 'opencode',
    args: [],
    description: 'OpenCode CLI agent',
  },
  'free-pi': {
    // npm can prompt for confirmation on a cold cache; -y keeps Telegram-start
    // sessions non-interactive. cmd.exe resolves npx.cmd through PATH.
    command: 'npx',
    args: ['-y', 'free-pi-cli@latest'],
    description: 'free-pi CLI agent (npx -y free-pi-cli@latest)',
  },
  clixad: {
    command: 'clixad',
    args: [],
    description: 'clixad CLI agent',
  },
  shell: {
    command: 'powershell.exe',
    args: ['-NoLogo'],
    description: 'Raw PowerShell (manual commands)',
  },
};

export const DEFAULT_AGENT = 'opencode';

export function listAgentNames(): string[] {
  return Object.keys(AGENTS);
}

export function getAgent(name: string): AgentDefinition | undefined {
  return AGENTS[name.toLowerCase()];
}

/**
 * Output fragments that mean "the CLI is now waiting for a human".
 * Matched against the tail of the cleaned turn buffer only, so a stray
 * "approved" in the middle of a long log does not flip the status.
 */
export const PROMPT_PATTERNS: RegExp[] = [
  /\(y\/n\)/i,
  /\[y\/n\]/i,
  /\(yes\/no\)/i,
  /\[y\/N\]/,
  /\[Y\/n\]/,
  /\bdo you want to\b/i,
  /\bwould you like to\b/i,
  /\bproceed\?/i,
  /\bcontinue\?/i,
  /\bconfirm\b[^\n]{0,30}\?/i,
  /\ballow\b[^\n]{0,40}\?/i,
  /\bapprove\b[^\n]{0,40}\?/i,
  /\bpermission\b[^\n]{0,40}\?/i,
  /\bpress (any key|enter|return)\b/i,
  /\bhit enter\b/i,
  /\boverwrite\b/i,
  /\bselect (an )?option\b/i,
  /^\s*❯\s/m,
  /^\s*[›>]\s*\d+[.)]\s/m,
];

/**
 * Named keys accepted by `/raw`. Anything not in this table is sent
 * verbatim, so `/raw git status` types literal text.
 */
export const RAW_KEYS: Record<string, string> = {
  // confirmation
  y: 'y',
  n: 'n',
  yes: 'yes',
  no: 'no',

  // submit / edit
  enter: '\r',
  return: '\r',
  cr: '\r',
  tab: '\t',
  'shift-tab': '\x1b[Z',
  space: ' ',
  backspace: '\x7f',
  bs: '\x7f',
  delete: '\x1b[3~',
  del: '\x1b[3~',

  // navigation
  esc: '\x1b',
  escape: '\x1b',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  home: '\x1b[H',
  end: '\x1b[F',
  pgup: '\x1b[5~',
  pageup: '\x1b[5~',
  pgdn: '\x1b[6~',
  pagedown: '\x1b[6~',

  // control keys
  ctrlc: '\x03',
  'ctrl-c': '\x03',
  ctrld: '\x04',
  'ctrl-d': '\x04',
  ctrlz: '\x1a',
  'ctrl-z': '\x1a',
  ctrll: '\x0c',
  'ctrl-l': '\x0c',
  ctrla: '\x01',
  'ctrl-a': '\x01',
  ctrle: '\x05',
  'ctrl-e': '\x05',
  ctrlk: '\x0b',
  'ctrl-k': '\x0b',
  ctrlu: '\x15',
  'ctrl-u': '\x15',
  ctrlr: '\x12',
  'ctrl-r': '\x12',
};

/**
 * Expand C-style escapes so `/raw \x1b[A` and `/raw \r` behave as expected.
 */
export function decodeEscapes(input: string): string {
  return input.replace(/\\(x[0-9a-fA-F]{2}|r|n|t|e|0)/g, (_match, code: string) => {
    switch (code) {
      case 'r':
        return '\r';
      case 'n':
        return '\n';
      case 't':
        return '\t';
      case 'e':
        return '\x1b';
      case '0':
        return '\x00';
      default:
        return String.fromCharCode(Number.parseInt(code.slice(1), 16));
    }
  });
}
