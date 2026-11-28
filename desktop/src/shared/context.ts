/**
 * Real context windows for the local CLI agents (no fake 1M across the board).
 *
 * Sources (checked December 2026):
 * - opencode: models.dev / opencode.ai model catalogue — free defaults such as
 *   `big-pickle` expose 200,000 tokens; unconfigured providers fall back to a small
 *   window and compact around ~100k, so 200k is the honest default.
 * - free-pi: the default DeepSeek V4 Flash tier is a 200k-class chat model; the
 *   1.05M windows on freepi.ai are per-model upgrades chosen with `/model`.
 * - clixad: clixad.io pricing table — the new-account default DeepSeek V4.1 Flash
 *   gets 1,048,576 tokens (GPT-5 Nano 400k, GPT-6 Luna 78k, Claude Haiku 5.5 24k).
 * - powershell: no model, no context meter.
 */
export const CONTEXT_WINDOWS: Record<string, number> = {
  opencode: 200_000,
  'free-pi': 200_000,
  clixad: 1_048_576,
  powershell: 0,
};

export function contextWindowFor(agentId: string): number {
  return CONTEXT_WINDOWS[agentId] ?? 200_000;
}
