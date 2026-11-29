/**
 * Git awareness via simple-git.
 *
 * The UI gets accurate "+3 -2" pills even when the CLI agent reports nothing:
 * we snapshot `git diff --numstat HEAD` before a turn and diff the snapshots
 * afterwards.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import type { FileChange, GitInfo } from '../shared/types';

export type NumstatMap = Map<string, { added: number; removed: number }>;

function gitFor(cwd: string): SimpleGit {
  return simpleGit({
    baseDir: cwd,
    binary: 'git',
    maxConcurrentProcesses: 2,
    trimmed: false,
    // A locked index or a huge monorepo must never hang a turn: simple-git kills
    // the child after 5 s without output and we fall back to an empty stat.
    timeout: { block: 5_000 },
  });
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    return await gitFor(cwd).checkIsRepo();
  } catch {
    return false;
  }
}

async function countLines(filePath: string): Promise<number> {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile() || stat.size > 2_000_000) return 0;
    const content = await fs.promises.readFile(filePath, 'utf8');
    return content.split('\n').length;
  } catch {
    return 0;
  }
}

function parseNumstat(raw: string): NumstatMap {
  const map: NumstatMap = new Map();
  for (const line of raw.split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const added = parts[0] === '-' ? 0 : Number.parseInt(parts[0]!, 10);
    const removed = parts[1] === '-' ? 0 : Number.parseInt(parts[1]!, 10);
    const file = parts.slice(2).join('\t').trim();
    if (!file) continue;
    map.set(file, {
      added: Number.isFinite(added) ? added : 0,
      removed: Number.isFinite(removed) ? removed : 0,
    });
  }
  return map;
}

export async function readNumstat(cwd: string): Promise<NumstatMap> {
  const git = gitFor(cwd);
  const map: NumstatMap = new Map();

  try {
    if (!(await git.checkIsRepo())) return map;
  } catch {
    return map;
  }

  for (const args of [['diff', '--numstat', 'HEAD'], ['diff', '--numstat', '--cached']]) {
    try {
      const raw = await git.raw(args);
      for (const [file, entry] of parseNumstat(raw)) map.set(file, entry);
    } catch {
      /* unborn HEAD, no index, etc. */
    }
  }

  try {
    const status = await git.status();
    for (const file of status.not_added.slice(0, 50)) {
      if (map.has(file)) continue;
      const added = await countLines(path.join(cwd, file));
      if (added > 0) map.set(file, { added, removed: 0 });
    }
  } catch {
    /* ignore */
  }

  return map;
}

export function diffNumstat(before: NumstatMap, after: NumstatMap): FileChange[] {
  const changes: FileChange[] = [];
  for (const [file, entry] of after) {
    const previous = before.get(file) ?? { added: 0, removed: 0 };
    const added = entry.added - previous.added;
    const removed = entry.removed - previous.removed;
    if (added !== 0 || removed !== 0) {
      changes.push({ path: file, added: Math.max(0, added), removed: Math.max(0, removed) });
    }
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

export async function readGitInfo(cwd: string): Promise<GitInfo> {
  const empty: GitInfo = {
    isRepo: false,
    branch: '',
    added: 0,
    removed: 0,
    files: [],
    ahead: 0,
    behind: 0,
  };

  const git = gitFor(cwd);
  try {
    if (!(await git.checkIsRepo())) return empty;
  } catch {
    return empty;
  }

  let branch = 'HEAD';
  let ahead = 0;
  let behind = 0;

  try {
    const status = await git.status();
    branch = status.current || 'HEAD';
    ahead = status.ahead;
    behind = status.behind;
  } catch {
    try {
      branch = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim() || 'HEAD';
    } catch {
      branch = 'HEAD';
    }
  }

  const numstat = await readNumstat(cwd);
  const files = [...numstat.entries()].map(([file, entry]) => ({
    path: file,
    added: entry.added,
    removed: entry.removed,
  }));

  return {
    isRepo: true,
    branch,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
    files: files.slice(0, 100),
    ahead,
    behind,
  };
}

export async function readDiff(cwd: string, limit = 60_000): Promise<string> {
  const git = gitFor(cwd);
  try {
    if (!(await git.checkIsRepo())) return '';
  } catch {
    return '';
  }

  const chunks: string[] = [];
  for (const args of [['diff', 'HEAD', '--no-color'], ['diff', '--cached', '--no-color']]) {
    try {
      const raw = await git.raw(args);
      if (raw.trim()) chunks.push(raw);
    } catch {
      /* ignore */
    }
  }

  const diff = chunks.join('\n');
  return diff.length > limit ? `${diff.slice(0, limit)}\n… (diff truncated)` : diff;
}
