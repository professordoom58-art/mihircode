/**
 * Terminal output handling shared by the chat stream and the xterm drawer.
 * ConPTY splits escape sequences across reads, so partial sequences are
 * carried into the next chunk instead of leaking `[32m` into the chat.
 */

import stripAnsi from 'strip-ansi';
import { PROMPT_PATTERNS } from './agentAdapters';

export function splitTrailingEscape(input: string): [body: string, carry: string] {
  const index = input.lastIndexOf('\x1b');
  if (index === -1) return [input, ''];

  const tail = input.slice(index);
  if (tail.length > 32) return [input, ''];
  if (/^\x1b\[[0-9;?<=>]*[@-~]$/.test(tail)) return [input, ''];
  if (/^\x1b\][\s\S]*\x07$/.test(tail)) return [input, ''];
  if (/^\x1b\][\s\S]*\x1b\\$/.test(tail)) return [input, ''];
  if (/^\x1b[()][0-9A-Za-z]$/.test(tail)) return [input, ''];

  return [input.slice(0, index), tail];
}

export function cleanOutput(raw: string): string {
  let out = raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[P^_][\s\S]*?\x1b\\/g, '');

  out = stripAnsi(out);
  out = out.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  out = out.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  out = out.replace(/[ \t]+$/gm, '');
  out = out.replace(/\n{3,}/g, '\n\n');
  return out;
}

/**
 * Chat polish: TUIs repaint the same lines constantly. Drop immediately
 * repeated lines and trim the noise that ConPTY redraws leave behind.
 */
export function polishForChat(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.replace(/\s+$/, '');
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }
    // Skip a line identical to one of the previous two (repaint noise).
    if (out.length > 0 && out[out.length - 1] === trimmed) continue;
    if (out.length > 1 && out[out.length - 2] === trimmed) continue;
    out.push(trimmed);
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Shell/TUI chrome around the edges of a turn: `PS C:\foo>` and friends. Only
 * the very start and end are touched so blockquotes and `a > b` survive.
 */
const LEADING_PROMPT = /^(?:PS\s+[^\n>]{1,140}>|[\w.~:/\\-]{1,80}>)\s*/i;
const TRAILING_PROMPT = /\s*(?:PS\s+[^\n>]{1,140}>|[\w.~:/\\-]{1,80}>)\s*$/i;

export function stripShellChrome(text: string): string {
  let out = text;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = out.replace(LEADING_PROMPT, '').replace(TRAILING_PROMPT, '');
    if (next === out) break;
    out = next;
  }
  return out.trim();
}

export function detectPrompt(text: string): string | undefined {
  const probe = text.slice(-1400);
  for (const pattern of PROMPT_PATTERNS) {
    const match = probe.match(pattern);
    if (match) return match[0];
  }
  return undefined;
}

/** Best-effort command line extraction for the action summary. */
export function extractCommand(text: string): string | undefined {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    const match = line.match(/^(?:\$|>|PS [^>]*>)\s*(.{1,160})$/);
    if (match?.[1]) return match[1];
  }
  return undefined;
}


// ---------------------------------------------------------------------------
// Rendered-screen extraction (Telegram / persisted replies)
// ---------------------------------------------------------------------------

const CHROME_LINE =
  /(~\/|shift\+tab|ctrl\+p|esc interrupt|ask anything|build ·|build\s*·|^greeting\b|local session|\bcontext\b.*\btokens\b)/i;
const SPINNER_ONLY =
  /^[\u2800-\u28FF\u25A0-\u25FF\u2B1D\u2022\u00B7\u2500-\u257F\s._-]*$/;
const SPINNER_GLYPH = /^[\u2800-\u28FF\u25A0-\u25FF\u2B1D]/;
const BOX_CHARS = /[\u2500-\u257F\u2580-\u259F]/g;
const THOUGHT_LINE = /^\s*\+?\s*thought\b.*?(ms|s)?\s*$/i;

function normalizeLine(line: string): string {
  return line
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(BOX_CHARS, '')
    .replace(/\s+$/g, '')
    .trimEnd();
}

function isChrome(line: string): boolean {
  if (!line.trim()) return false;
  if (CHROME_LINE.test(line)) return true;
  if (THOUGHT_LINE.test(line)) return true;
  if (SPINNER_GLYPH.test(line.trim())) return true;
  const stripped = line
    .replace(/[\u2800-\u28FF\u25A0-\u25FF\u2B1D\u2022\u00B7]/g, '')
    .trim();
  return stripped.length === 0 || SPINNER_ONLY.test(line);
}

/**
 * Turn a headless xterm screen into the human-readable reply.
 *
 * The TUI repaints headers, footers, spinners and earlier turns. We look for
 * the last line that echoes the user's prompt, keep only lines strictly below
 * it, then drop chrome/spinner rows, consecutive duplicates and blank edges.
 * `baseline` (the screen captured when the turn started) is the fallback anchor
 * when the prompt line has already scrolled out of the buffer.
 */
export function extractReply(lines: string[], prompt: string, baseline: string[] = []): string {
  const clean = lines.map(normalizeLine);
  const probe = prompt
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 48)
    .toLowerCase();

  let anchor = -1;
  if (probe) {
    for (let index = clean.length - 1; index >= 0; index -= 1) {
      const line = clean[index].replace(/\s+/g, ' ').toLowerCase();
      if (line.includes(probe) || (probe.length > 12 && probe.includes(line) && line.length > 8)) {
        anchor = index;
        break;
      }
    }
  }

  if (anchor === -1 && baseline.length > 0) {
    // Find the deepest baseline line that is still on screen; new content starts
    // after it. TUI repaints mean exact equality is rare, so match the tail.
    const tail = baseline
      .map((line) => normalizeLine(line).trim())
      .filter((line) => line.length > 6)
      .slice(-12)
      .reverse();
    for (const candidate of tail) {
      for (let index = clean.length - 1; index >= 0; index -= 1) {
        if (clean[index].trim() === candidate) {
          anchor = index;
          break;
        }
      }
      if (anchor !== -1) break;
    }
  }

  const slice = anchor >= 0 ? clean.slice(anchor + 1) : clean;
  const out: string[] = [];
  for (const line of slice) {
    if (!line.trim()) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (isChrome(line)) continue;
    if (out.length > 0 && out[out.length - 1] === line) continue;
    out.push(line);
  }

  const text = out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || '(Done — check terminal)';
}
