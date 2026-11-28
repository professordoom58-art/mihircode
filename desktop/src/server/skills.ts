import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export interface DetectedSkill {
  id: string;
  name: string;
  description: string;
  dir: string;
}

const ROOTS = [
  path.join(os.homedir(), '.agents', 'skills'),
  path.join(os.homedir(), '.claude', 'skills'),
  path.join(os.homedir(), '.codex', 'skills'),
  path.join(os.homedir(), '.config', 'opencode', 'skills'),
  path.join(os.homedir(), '.freebuff', 'skills'),
  path.join(os.homedir(), '.perch', 'skills'),
  path.join(process.cwd(), 'skills'),
  path.join(process.cwd(), '..', 'skills'),
];

function frontmatter(file: string): { name?: string; description?: string } {
  try {
    const text = fs.readFileSync(file, 'utf8').slice(0, 4000);
    const block = text.match(/^---\s*\n([\s\S]*?)\n---/);
    if (!block) return {};
    const result: { name?: string; description?: string } = {};
    for (const line of block[1].split(/\r?\n/)) {
      const match = line.match(/^(name|description):\s*(.+)$/);
      if (match) result[match[1] as 'name' | 'description'] = match[2].trim().replace(/^['"]|['"]$/g, '');
    }
    return result;
  } catch {
    return {};
  }
}

/** Scan common skill stores for downloaded SKILL.md folders. */
export function listSkills(): DetectedSkill[] {
  const found = new Map<string, DetectedSkill>();

  for (const root of ROOTS) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(root, entry.name);
      const skillFile = path.join(dir, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const meta = frontmatter(skillFile);
      const name = meta.name || entry.name;
      if (found.has(name.toLowerCase())) continue;
      found.set(name.toLowerCase(), {
        id: `skill:${entry.name}`,
        name,
        description: meta.description || 'Local skill found on this PC',
        dir,
      });
    }
  }

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
