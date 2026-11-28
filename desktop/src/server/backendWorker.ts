/**
 * Background utility worker.
 *
 * A separate, bounded `opencode run` runner for internal app chores (title
 * refinement, context handoff summaries). It never touches the interactive
 * session PTYs and never rejects: all failures resolve to `null`.
 */

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import stripAnsi from 'strip-ansi';
import treeKill from 'tree-kill';
import type { Store } from './db';

export const DEFAULT_BACKEND_MODEL =
  'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
export const FALLBACK_BACKEND_MODEL =
  'openrouter/nvidia/nemotron-3-super-120b-a12b:free';

const TIMEOUT_MS = 12_000;
const MAX_CONCURRENCY = 2;
const MODEL_CACHE_MS = 5 * 60_000;

let modelCache: { at: number; models: string[] } | null = null;
let opencodePath: string | null = null;
let running = 0;
const waiting: Array<() => void> = [];

function acquire(): Promise<void> {
  if (running < MAX_CONCURRENCY) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function release(): void {
  running = Math.max(0, running - 1);
  const next = waiting.shift();
  if (next) {
    running += 1;
    next();
  }
}

/** Absolute opencode executable; never goes through cmd.exe string building. */
function resolveOpencode(): string {
  if (opencodePath) return opencodePath;
  if (process.platform !== 'win32') {
    opencodePath = 'opencode';
    return opencodePath;
  }

  const candidates: string[] = [];
  try {
    const found = execFileSync('where.exe', ['opencode.exe'], { encoding: 'utf8' })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    candidates.push(...found);
  } catch {
    /* no exe on PATH */
  }

  const appData = process.env.APPDATA;
  if (appData) {
    candidates.push(
      path.join(appData, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
      path.join(appData, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
      path.join(appData, 'npm', 'opencode.exe'),
    );
  }
  candidates.push(path.join(process.cwd(), 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'));

  const existing = candidates.find((candidate) => fs.existsSync(candidate));
  opencodePath = existing ?? 'opencode';
  return opencodePath;
}

/** Cached list of real `provider/model` ids installed on this machine. */
export async function listOpencodeModels(timeoutMs = 8000): Promise<string[]> {
  return availableModels(timeoutMs);
}

async function availableModels(timeoutMs = 8000): Promise<string[]> {
  if (modelCache && Date.now() - modelCache.at < MODEL_CACHE_MS) return modelCache.models;
  const models = await new Promise<string[]>((resolve) => {
    let out = '';
    let child: ChildProcess | null = null;
    try {
      child = spawn(resolveOpencode(), ['models'], {
        shell: false,
        windowsHide: true,
        env: process.env,
      });
    } catch {
      resolve([]);
      return;
    }
    const timer = setTimeout(() => {
      if (child?.pid) treeKill(child.pid, 'SIGKILL', () => undefined);
      resolve(out ? out.split(/\r?\n/).filter(Boolean) : []);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(
        stripAnsi(out)
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => /^[\w.-]+\/[\w./:-]+$/.test(line)),
      );
    });
    child.stdin?.end();
  });
  modelCache = { at: Date.now(), models };
  return models;
}

async function resolveModel(store: Store): Promise<string> {
  const configured = store.getSettings().backendModel?.trim();
  const wanted = configured || DEFAULT_BACKEND_MODEL;
  const models = await availableModels();
  if (models.includes(wanted)) return wanted;

  // Slug drift: pick any free Nemotron 3 variant that actually exists.
  const nemotron =
    models.find((id) => /^openrouter\/nvidia\/nemotron-3.*:free$/i.test(id)) ??
    models.find((id) => /^opencode\/nemotron-3.*-free$/i.test(id));
  if (nemotron) return nemotron;

  if (models.includes(FALLBACK_BACKEND_MODEL)) return FALLBACK_BACKEND_MODEL;
  return wanted;
}

/**
 * One-shot background task. Returns cleaned stdout, or null on timeout/error.
 * At most two jobs run at once; the rest queue in order.
 */
export async function runBackendTask(
  store: Store,
  prompt: string,
  opts: { timeoutMs?: number; cwd?: string } = {},
): Promise<string | null> {
  const trimmed = prompt.trim();
  if (!trimmed) return null;

  await acquire();
  try {
    const model = await resolveModel(store);
    const timeoutMs = Math.max(1000, opts.timeoutMs ?? TIMEOUT_MS);

    return await new Promise<string | null>((resolve) => {
      let out = '';
      let settled = false;
      let child: ChildProcess | null = null;

      const finish = (value: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };

      try {
        child = spawn(resolveOpencode(), ['run', '-m', model, trimmed], {
          cwd: opts.cwd,
          shell: false,
          windowsHide: true,
          env: { ...process.env },
        });
      } catch {
        finish(null);
        return;
      }

      const timer = setTimeout(() => {
        if (child?.pid) treeKill(child.pid, 'SIGKILL', () => undefined);
        finish(out.trim() ? stripAnsi(out).trim() : null);
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('error', () => finish(null));
      child.on('close', (code) => {
        const text = stripAnsi(out).replace(/\r/g, '').trim();
        finish(code === 0 ? text || null : text || null);
      });

      child.stdin?.end();
    });
  } catch {
    return null;
  } finally {
    release();
  }
}

/** Strip quotes, clamp to 3 words / 32 chars for session titles. */
export function sanitizeTitle(raw: string | null): string | null {
  if (!raw) return null;
  const text = stripAnsi(raw)
    .split(/\r?\n/)[0]
    .replace(/^["'`\s]+|["'`.\s]+$/g, '')
    .replace(/[*_#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const words = text.split(' ').filter(Boolean).slice(0, 3);
  let title = words
    .map((word) => (word === word.toUpperCase() ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
  title = title.slice(0, 32).trim();
  return title.length >= 2 ? title : null;
}
