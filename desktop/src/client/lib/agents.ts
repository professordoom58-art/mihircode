/**
 * Vignelli transit bullets + cassette accents for the final Bento design.
 *
 * Colors are inline styles rather than Tailwind classes so a new agent id never
 * ends up unstyled (Tailwind cannot see dynamically built class names).
 */

export interface AgentBullet {
  code: string;
  bg: string;
  fg: string;
}

const BULLETS: Record<string, AgentBullet> = {
  opencode: { code: 'OC', bg: '#38B6FF', fg: '#0A0A0A' },
  'free-pi': { code: 'FP', bg: '#FFD60A', fg: '#0A0A0A' },
  clixad: { code: 'CX', bg: '#F2F2F0', fg: '#0A0A0A' },
  powershell: { code: 'SH', bg: '#737373', fg: '#F5F5F5' },
};

const FALLBACK: AgentBullet = { code: '??', bg: '#2E6BFF', fg: '#F5F5F5' };

export function bulletFor(agentId: string | undefined | null): AgentBullet {
  if (!agentId) return FALLBACK;
  const known = BULLETS[agentId];
  if (known) return known;
  const code = agentId.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'AI';
  return { ...FALLBACK, code };
}

/** Cassette header/step colors, cycled by workspace index. */
export const CASSETTE_ACCENTS = ['#38B6FF', '#FFD60A', '#F2F2F0', '#A3A3A3'];

export function accentFor(index: number): string {
  return CASSETTE_ACCENTS[index % CASSETTE_ACCENTS.length];
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Cassette header labels, cycled with the accents. */
export const CASSETTE_LABELS = [
  'PRIMARY WORKSPACE',
  'INTERFACE / WEB',
  'TOOLS / AUTOMATION',
  'REFERENCE / DOCS',
];

export function cassetteLabelFor(index: number): string {
  return CASSETTE_LABELS[index % CASSETTE_LABELS.length];
}
