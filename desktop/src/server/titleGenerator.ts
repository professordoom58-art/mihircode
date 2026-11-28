/**
 * Instant, offline session titles.
 *
 * The first four meaningful user prompts are distilled into a 2–3 word Title
 * Case label. No network, no model call — deterministic and instant so the
 * sidebar never shows "New session" after the first prompt.
 */

const GREETINGS = new Set([
  'hi',
  'hello',
  'hey',
  'yo',
  'hiya',
  'sup',
  'thanks',
  'thank',
  'ok',
  'okay',
  'cool',
  'test',
]);

const STOP = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'to', 'of', 'in', 'on', 'at',
  'for', 'from', 'with', 'without', 'by', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'am', 'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will', 'shall',
  'may', 'might', 'must', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'it', 'its', 'this',
  'that', 'these', 'those', 'there', 'here', 'please', 'help', 'want', 'need', 'like',
  'make', 'sure', 'also', 'just', 'really', 'very', 'some', 'any', 'all', 'into', 'about',
  'up', 'out', 'off', 'over', 'again', 'more', 'most', 'not', 'no', 'yes', 'thing', 'things',
  'app', 'application', 'project', 'code', 'codebase', 'file', 'files', 'work', 'working',
  'using', 'use', 'get', 'got', 'have', 'has', 'had', 'how', 'what', 'why', 'when', 'where',
  'which', 'who', 'looks', 'look', 'seems', 'currently', 'currently', 'new', 'now',
]);

const ACTIONS = new Set([
  'fix', 'add', 'audit', 'build', 'refactor', 'debug', 'implement', 'create', 'update',
  'improve', 'remove', 'delete', 'migrate', 'verify', 'test', 'write', 'design',
  'investigate', 'optimize', 'deploy', 'integrate', 'support', 'review', 'clean',
  'rename', 'move', 'replace', 'ensure', 'enable', 'disable', 'prevent', 'handle',
  'repair', 'polish', 'ship', 'connect', 'configure', 'restore', 'simplify',
]);

const ACTION_TITLE: Record<string, string> = {
  fix: 'Fix',
  add: 'Add',
  audit: 'Audit',
  build: 'Build',
  refactor: 'Refactor',
  debug: 'Debug',
  implement: 'Implement',
  create: 'Create',
  update: 'Update',
  improve: 'Improve',
  remove: 'Remove',
  delete: 'Remove',
  migrate: 'Migrate',
  verify: 'Verify',
  test: 'Test',
  write: 'Write',
  design: 'Design',
  investigate: 'Investigate',
  optimize: 'Optimize',
  deploy: 'Deploy',
  integrate: 'Integrate',
  support: 'Support',
  review: 'Review',
  clean: 'Clean',
  rename: 'Rename',
  move: 'Move',
  replace: 'Replace',
  ensure: 'Ensure',
  enable: 'Enable',
  disable: 'Disable',
  prevent: 'Prevent',
  handle: 'Handle',
  repair: 'Repair',
  polish: 'Polish',
  ship: 'Ship',
  connect: 'Connect',
  configure: 'Configure',
  restore: 'Restore',
  simplify: 'Simplify',
};

/** Slash commands, confirmations and greetings never count toward a title. */
export function isMeaningfulPrompt(raw: string): boolean {
  const text = raw.trim();
  if (!text) return false;
  if (text.startsWith('/') || text.startsWith('\\')) return false;
  if (/^(y|n|yes|no|ok|okay|sure|continue|proceed)$/i.test(text)) return false;
  if (text.length < 4) return false;

  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  if (words.length <= 3 && words.every((word) => GREETINGS.has(word) || STOP.has(word))) {
    return false;
  }
  return true;
}

function cleanText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/(?:[a-zA-Z]:\\|\/|\.\/|~\/)[^\s"'`]+/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\S+\.(?:tsx?|jsx?|json|md|css|html|py|go|rs|sh|ya?ml|toml)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ');
}

function titleCase(word: string): string {
  if (word.length >= 2 && word === word.toUpperCase()) return word;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** Compact 1–4 user prompts into a strict 2–3 word title. */
export function generateSessionTitle(messages: string[]): string {
  const tokens: string[] = [];
  for (const message of messages.slice(0, 4)) {
    tokens.push(...cleanText(message).toLowerCase().split(/\s+/).filter(Boolean));
  }

  const picked: string[] = [];
  const seen = new Set<string>();

  const action = tokens.find((word) => ACTIONS.has(word));
  if (action) {
    picked.push(ACTION_TITLE[action] ?? titleCase(action));
    seen.add(action);
  }

  for (const word of tokens) {
    if (picked.length >= 3) break;
    if (word.length < 2) continue;
    if (STOP.has(word) || ACTIONS.has(word) || GREETINGS.has(word) || seen.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    picked.push(titleCase(word));
    seen.add(word);
  }

  // Too little signal: fall back to the first useful words, or a safe label.
  if (picked.length === 0) return 'Quick Session';
  if (picked.length === 1) {
    const fallback = tokens.find((word) => !STOP.has(word) && word !== picked[0] && word.length > 2);
    if (fallback) picked.push(titleCase(fallback));
  }

  let title = picked.slice(0, 3).join(' ');
  if (title.length > 28) {
    title = picked.slice(0, 2).join(' ');
    if (title.length > 28) title = title.slice(0, 28).trim();
  }
  return title || 'Quick Session';
}
