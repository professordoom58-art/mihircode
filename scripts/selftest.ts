/**
 * npm test
 * --------
 * Dependency-free assertions for the output pipeline: ANSI cleaning, escape
 * splitting, prompt detection, MarkdownV2 rendering and the 4096-char ceiling.
 */

import assert from 'node:assert/strict';
import type { Api, Context } from 'grammy';
import { RAW_KEYS, decodeEscapes, PROMPT_PATTERNS } from '../src/config/agents.js';
import type { Session, SessionManager } from '../src/core/sessionManager.js';
import { createAuthMiddleware } from '../src/core/security.js';
import {
  StreamFormatter,
  cleanTerminalOutput,
  detectPrompt,
  splitTrailingEscape,
} from '../src/core/streamFormatter.js';

let passed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  [ok] ${name}`);
  } catch (error) {
    console.error(`  [FAIL] ${name}`);
    throw error;
  }
}

console.log('\nStream pipeline self-test\n');

// -- ANSI / control character cleaning --------------------------------------

test('strips SGR colour codes', () => {
  assert.equal(cleanTerminalOutput('\x1b[31mred\x1b[0m plain'), 'red plain');
});

test('strips OSC title sequences', () => {
  assert.equal(cleanTerminalOutput('\x1b]0;window title\x07hello'), 'hello');
});

test('converts carriage returns to newlines', () => {
  assert.equal(cleanTerminalOutput('one\rtwo'), 'one\ntwo');
});

test('drops NUL and other control bytes', () => {
  assert.equal(cleanTerminalOutput('a\u0000b\u0007c'), 'abc');
});

test('collapses 3+ blank lines', () => {
  assert.equal(cleanTerminalOutput('a\n\n\n\nb'), 'a\n\nb');
});

test('removes cursor-movement escapes', () => {
  assert.equal(cleanTerminalOutput('\x1b[2K\x1b[1Grebuild 42%'), 'rebuild 42%');
});

// -- partial escape handling ------------------------------------------------

test('holds a split CSI sequence', () => {
  const [body, carry] = splitTrailingEscape('output\x1b[3');
  assert.equal(body, 'output');
  assert.equal(carry, '\x1b[3');
});

test('keeps a complete CSI sequence', () => {
  const [body, carry] = splitTrailingEscape('output\x1b[32m');
  assert.equal(body, 'output\x1b[32m');
  assert.equal(carry, '');
});

test('holds a lone ESC', () => {
  const [body, carry] = splitTrailingEscape('output\x1b');
  assert.equal(body, 'output');
  assert.equal(carry, '\x1b');
});

test('keeps plain text untouched', () => {
  const [body, carry] = splitTrailingEscape('just text');
  assert.equal(body, 'just text');
  assert.equal(carry, '');
});

// -- prompt detection -------------------------------------------------------

test('detects (y/n)', () => {
  assert.ok(detectPrompt('Overwrite file? (y/n) '));
});

test('detects [Y/n]', () => {
  assert.ok(detectPrompt('Apply patch [Y/n] '));
});

test('detects "Do you want to"', () => {
  assert.ok(detectPrompt('Do you want to continue? '));
});

test('detects "Press Enter"', () => {
  assert.ok(detectPrompt('Press Enter to open the editor'));
});

test('detects a menu cursor', () => {
  assert.ok(detectPrompt('  ❯ 1. Yes\n    2. No'));
});

test('does not fire on ordinary prose', () => {
  assert.equal(detectPrompt('Refactored the parser and added tests. All green.'), undefined);
});

test('every prompt pattern compiles', () => {
  for (const pattern of PROMPT_PATTERNS) assert.ok(pattern instanceof RegExp);
});

// -- raw keys ---------------------------------------------------------------

test('decodes C-style escapes', () => {
  assert.equal(decodeEscapes('\\x1b[A'), '\x1b[A');
  assert.equal(decodeEscapes('\\r'), '\r');
  assert.equal(decodeEscapes('a\\tb'), 'a\tb');
});

test('exposes navigation keys', () => {
  assert.equal(RAW_KEYS['up'], '\x1b[A');
  assert.equal(RAW_KEYS['ctrlc'], '\x03');
  assert.equal(RAW_KEYS['enter'], '\r');
});

// -- MarkdownV2 rendering ---------------------------------------------------

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    key: '1:main',
    id: 'main',
    chatId: 1,
    threadId: undefined,
    agentName: 'opencode',
    cwd: 'C:\\work',
    commandLine: 'opencode',
    ptyProcess: {} as Session['ptyProcess'],
    pid: 1,
    outputBuffer: '',
    turnBuffer: '',
    carry: '',
    status: 'running',
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    lastRendered: '',
    lastFlushAt: 0,
    flushing: false,
    pendingFlush: false,
    closing: false,
    exitEmitted: false,
    plainMode: false,
    bytes: 0,
    ...overrides,
  };
}

const formatter = new StreamFormatter({} as Api, {} as SessionManager);
const render = (session: Session): string =>
  (formatter as unknown as { render(value: Session): string }).render(session);

test('renders a fenced code block with a status header', () => {
  const text = render(makeSession({ turnBuffer: 'hello world' }));
  assert.match(text, /^⚡ running · opencode\n```\nhello world\n```$/);
});

test('escapes MarkdownV2 reserved characters in the agent name', () => {
  const text = render(makeSession({ agentName: 'free-pi', turnBuffer: 'x' }));
  assert.ok(text.includes('free\\-pi'));
});

test('escapes backticks inside the code block', () => {
  const text = render(makeSession({ turnBuffer: 'a ``` b' }));
  assert.ok(text.includes('a \\`\\`\\` b'));
  assert.ok(text.endsWith('\n```'));
});

test('escapes backslashes inside the code block', () => {
  const text = render(makeSession({ turnBuffer: 'C:\\Users\\x' }));
  assert.ok(text.includes('C:\\\\Users\\\\x'));
});

test('shows only the rolling tail for huge output', () => {
  const huge = 'x'.repeat(20_000) + 'TAIL_MARKER';
  const text = render(makeSession({ turnBuffer: huge }));
  assert.ok(text.length <= 3900, `rendered ${text.length} chars`);
  assert.ok(text.includes('TAIL_MARKER'));
  assert.ok(text.includes('· tail'));
});

test('stays under Telegram limit with backtick-heavy output', () => {
  const nasty = '`\\`'.repeat(3000);
  const text = render(makeSession({ turnBuffer: nasty }));
  assert.ok(text.length <= 3900, `rendered ${text.length} chars`);
});

test('marks waiting-for-input state', () => {
  const text = render(makeSession({ turnBuffer: 'Proceed? (y/n)', status: 'waiting_for_input' }));
  assert.ok(text.startsWith('⏳ waiting for input'));
});

test('plain mode bypasses Markdown', () => {
  const text = render(makeSession({ turnBuffer: '``` raw', plainMode: true }));
  assert.equal(text, '``` raw');
});

test('handles empty output', () => {
  const text = render(makeSession({ turnBuffer: '' }));
  assert.ok(text.includes('waiting for output'));
});

// -- security gate ----------------------------------------------------------

async function asyncTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  [ok] ${name}`);
  } catch (error) {
    console.error(`  [FAIL] ${name}`);
    throw error;
  }
}

await asyncTest('security gate silently drops a stranger', async () => {
  const middleware = createAuthMiddleware(42);
  let nextCalls = 0;
  await middleware({ from: { id: 99 } } as unknown as Context, async () => {
    nextCalls += 1;
  });
  assert.equal(nextCalls, 0);
});

await asyncTest('security gate admits the allowed user', async () => {
  const middleware = createAuthMiddleware(42);
  let nextCalls = 0;
  await middleware({ from: { id: 42 } } as unknown as Context, async () => {
    nextCalls += 1;
  });
  assert.equal(nextCalls, 1);
});

await asyncTest('security gate drops updates with no sender', async () => {
  const middleware = createAuthMiddleware(42);
  let nextCalls = 0;
  await middleware({} as unknown as Context, async () => {
    nextCalls += 1;
  });
  assert.equal(nextCalls, 0);
});

console.log(`\n${passed} assertions passed.\n`);
