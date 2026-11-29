/**
 * Live preview support.
 *
 * Two things make a preview "live" inside the shell:
 *
 * 1. **Discovery** — a dev server started by an agent prints something like
 *    `Local: http://localhost:5173/`. We scrape the session's PTY transcript for
 *    local URLs, probe them, and also probe the usual dev ports so an already
 *    running server shows up even when its banner scrolled away.
 * 2. **Reload** — the workspace is watched per session. Any write under the
 *    workspace (minus node_modules/.git noise) is debounced and broadcast, which
 *    refreshes both the docked iframe and the static page served from `/p/...`.
 */

import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import * as path from 'node:path';

export interface PreviewTarget {
  /** Absolute http URL for iframes: either a dev server or the static route. */
  url: string;
  /** Where the target came from. */
  source: 'server' | 'static';
  /** Short label shown in the target picker. */
  label: string;
  /** True once the URL answered during discovery. */
  live: boolean;
}

const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::(\d{2,5}))?(\/[^\s"'`<>)\]]*)?/gi;

const DEV_PORTS = [
  3000, 3001, 3002, 4173, 4200, 4321, 5000, 5050, 5173, 5174, 5500, 5555, 6006, 7000, 8000,
  8080, 8081, 8088, 8888, 9000,
];

const IGNORED_SEGMENTS = new Set(['node_modules', '.git', '.cache', '.next', '.turbo', 'dist', 'build']);

/** Normalize a scraped URL: 0.0.0.0 -> localhost, drop trailing punctuation. */
function normalize(raw: string): string | null {
  let text = raw.trim().replace(/[.,;:!?)\]]+$/, '');
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (url.hostname === '0.0.0.0') url.hostname = 'localhost';
    if (url.pathname === '/') url.pathname = '/';
    return url.toString();
  } catch {
    return null;
  }
}

/** Local URLs mentioned in agent output, newest first (the latest banner wins). */
export function extractLocalUrls(text: string, limit = 6): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  const matches = [...text.matchAll(LOCAL_URL)];
  for (const match of matches.reverse()) {
    const normalized = normalize(match[0]);
    if (!normalized) continue;
    const url = new URL(normalized);
    if (!url.port && url.protocol !== 'https:') continue;
    const key = url.origin + url.pathname;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(url.pathname === '/' ? url.origin : normalized);
    if (found.length >= limit) break;
  }
  return found;
}

/** Single quick request — true when anything answered on that URL. */
export function probeUrl(target: string, timeoutMs = 700): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const url = new URL(target);
      const client = url.protocol === 'https:' ? https : http;
      const request = client.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname || '/',
          method: 'GET',
          timeout: timeoutMs,
          rejectUnauthorized: false,
          headers: { 'user-agent': 'mihircode-preview/1' },
        },
        (response) => {
          response.resume();
          finish(true);
        },
      );
      request.on('timeout', () => {
        request.destroy();
        finish(false);
      });
      request.on('error', () => finish(false));
      request.end();
    } catch {
      finish(false);
    }
  });
}

function probePort(port: number): Promise<string | null> {
  const url = `http://localhost:${port}`;
  return probeUrl(url, 500).then((live) => (live ? url : null));
}

/** First HTML entry point inside the workspace, or null for an API-only repo. */
export function findStaticEntry(root: string): string | null {
  const candidates = [
    'index.html',
    'public/index.html',
    'dist/index.html',
    'build/index.html',
    'www/index.html',
    'site/index.html',
    'src/index.html',
  ];
  for (const candidate of candidates) {
    const absolute = path.join(root, candidate);
    try {
      if (fs.statSync(absolute).isFile()) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/**
 * Combine scraped URLs, previously known targets and a port sweep into one
 * ordered list of preview targets, live ones first.
 */
export async function discoverServers(options: {
  text?: string;
  known?: string[];
  /** Skip the port sweep when the caller only wants transcript URLs. */
  probePorts?: boolean;
  /**
   * Origins that must never be offered as a target — the daemon itself and the
   * renderer dev server, which would otherwise show mihircode inside mihircode.
   */
  exclude?: string[];
}): Promise<PreviewTarget[]> {
  const excluded = new Set<string>();
  for (const value of options.exclude ?? []) {
    const normalized = normalize(value);
    if (!normalized) continue;
    try {
      excluded.add(new URL(normalized).origin);
    } catch {
      /* not a URL: ignore */
    }
  }
  const candidates: string[] = [];
  const push = (value: string | null | undefined) => {
    if (!value) return;
    const normalized = normalize(value);
    if (!normalized) return;
    const origin = new URL(normalized).origin;
    if (excluded.has(origin)) return;
    if (candidates.some((existing) => new URL(existing).origin === origin)) return;
    candidates.push(normalized);
  };

  for (const known of options.known ?? []) push(known);
  for (const scraped of extractLocalUrls(options.text ?? '')) push(scraped);

  if (options.probePorts !== false) {
    const results = await Promise.all(DEV_PORTS.map((port) => probePort(port)));
    for (const result of results) push(result);
  }

  const live = await Promise.all(candidates.map((url) => probeUrl(url)));
  const targets: PreviewTarget[] = candidates.map((url, index) => {
    const parsed = new URL(url);
    return {
      url,
      source: 'server',
      label: parsed.host,
      live: live[index],
    };
  });

  return targets.sort((a, b) => Number(b.live) - Number(a.live));
}

/** Content type for the static preview route. */
export function contentTypeFor(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const table: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.cjs': 'text/javascript; charset=utf-8',
    '.jsx': 'text/javascript; charset=utf-8',
    '.tsx': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.txt': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm',
    '.xml': 'application/xml; charset=utf-8',
    '.pdf': 'application/pdf',
  };
  return table[ext] ?? 'application/octet-stream';
}

/** Reload hook injected into HTML served from the workspace. */
export function liveReloadScript(sessionId: string, port: number): string {
  const id = JSON.stringify(sessionId);
  const wsUrl = JSON.stringify(`ws://127.0.0.1:${port}/ws`);
  return `<script>(function(){
  var id=${id};
  var endpoint=${wsUrl};
  var retry=0;
  function open(){
    var socket;
    try { socket=new WebSocket(endpoint); } catch (error) { return; }
    socket.onopen=function(){ retry=0; socket.send(JSON.stringify({t:'preview:subscribe',sessionId:id})); };
    socket.onmessage=function(event){
      try {
        var message=JSON.parse(event.data);
        if (message.t==='preview:reload') location.reload();
      } catch (error) { /* not ours */ }
    };
    socket.onclose=function(){
      retry+=1;
      setTimeout(open, Math.min(5000, 500*retry));
    };
  }
  open();
})();</script>`;
}

const SKIP_SEGMENTS = IGNORED_SEGMENTS;

/**
 * Recursive workspace watcher. One instance per workspace root; reference
 * counted by the callers that need it (preview panes / static pages).
 */
export class WorkspaceWatcher {
  private watchers: fs.FSWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Set<string>();

  constructor(
    readonly root: string,
    private readonly onChange: (files: string[]) => void,
  ) {}

  start(): void {
    if (this.watchers.length > 0) return;
    try {
      const watcher = fs.watch(this.root, { recursive: true, persistent: false }, (_event, file) => {
        if (!file) return;
        const text = String(file);
        const segments = text.split(/[\\/]/);
        if (segments.some((segment) => SKIP_SEGMENTS.has(segment))) return;
        this.pending.add(text);
        this.schedule();
      });
      watcher.on('error', () => this.stop());
      this.watchers.push(watcher);
    } catch {
      /* watching unsupported for this root: the manual reload button still works */
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const files = [...this.pending].slice(0, 12);
      this.pending.clear();
      this.timer = null;
      if (files.length > 0) this.onChange(files);
    }, 350);
  }

  stop(): void {
    for (const watcher of this.watchers) {
      try {
        watcher.close();
      } catch {
        /* already closed */
      }
    }
    this.watchers = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
  }
}
