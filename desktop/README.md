# mihircode Desktop — Multi-Agent Coding Shell for Windows

A local-first Windows desktop app for running **any local CLI coding agent** from one shell —
`opencode`, `free-pi`, `Perch`, `Freebuff`, `Freecode`, `clixad`, `PowerShell`, or your own
custom CLI.

Sessions run in real **xterm.js terminals** backed by node-pty/ConPTY, so TUIs, ANSI colours,
prompts and keyboard input behave exactly as they do in a normal terminal. Around that core the
app adds tabbed workspaces, a Files explorer/editor, a **Live Preview** tab that finds the dev
server your agent just started, prompt queues, auto-titles, local model and CLI registration,
plugin/MCP/skill discovery, live git stats, and a per-session **Remote Control** bridge to
Telegram and a LAN mobile page.

```
┌───────────────────────── Electron (frameless) ─────────────────────────┐
│  TitleBar · Sidebar (260) · Terminal|Files|Preview · Inspector (280)    │
└───────────────▲─────────────────────────────────────────────────────────┘
                │ REST 127.0.0.1:8787 + WebSocket /ws
┌───────────────┴───────────── Node daemon ──────────────────────────────┐
│  SessionManager ── node-pty (ConPTY) ── cmd.exe / agent                │
│        │                                                               │
│        ├── Store (better-sqlite3): workspaces, sessions, messages      │
│        ├── gitTracker (simple-git): branch + numstat, 5 s timeout      │
│        ├── preview: dev-server discovery, /p static, live reload       │
│        └── RemoteBridge (grammY): Telegram bot + LAN mobile page       │
└────────────────────────────────────────────────────────────────────────┘
```

---

## Features

- Native ConPTY terminals with replay, resize, clipboard and restart.
- Multi-workspace, multi-session tabs with status, auto-titles and prompt queue.
- Files explorer with create/rename/copy/delete/reveal and a text editor.
- **Preview** stage tab beside Terminal and Files: dev-server discovery from the agent's own
  output, static workspace serving, live reload on write, and phone/tablet/desktop viewports.
- Custom CLI registration and local model IDs, shared with the composer.
- Plugins, MCP servers and detected local `SKILL.md` packages.
- Git branch, sync counts and per-turn numstat diffs.
- Telegram and LAN mobile remote control per session.
- Bento, Matrix, Neo-Brutalism and Liquid Glass themes.
- Local SQLite persistence; no cloud account or telemetry.

---

## Requirements

| Item | Notes |
| --- | --- |
| Windows 10 1809+ / Windows 11 | ConPTY is used by `node-pty` |
| Node.js **20+** (verified on 24) | `node --version` |
| A CLI agent on `PATH` | `opencode`, `clixad`, or anything else. `free-pi` is auto-fetched by `npx -y free-pi-cli@latest` |
| Telegram bot (optional) | Only needed for Remote Control |

`node-pty` and `better-sqlite3` ship prebuilt Windows binaries, so a C++ toolchain is normally
not required. If your install must compile, install
[Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the
"Desktop development with C++" workload.

---

## Setup

```powershell
cd <path-to-repo>\desktop
npm install
copy .env.example .env
```

Edit `.env` (all keys optional — the Settings dialog writes them too):

```dotenv
TELEGRAM_BOT_TOKEN=123456789:AAH...
ALLOWED_USER_ID=123456789
HFCODE_ROOT_DIR=C:\Users\you\Documents
HFCODE_PORT=8787
```

> **npm 11+ note.** npm blocks dependency install scripts by default. `package.json` already
> declares an `allowScripts` map. If your npm still refuses, run:
>
> ```powershell
> npm install-scripts approve node-pty esbuild better-sqlite3 electron
> npm rebuild node-pty better-sqlite3
> ```

> **Electron binary.** If `node_modules/electron/dist/electron.exe` is missing after install:
> `node node_modules/electron/install.js`

---

## Package a Windows installer

```powershell
npm run dist
```

This builds the renderer and bundled daemon, prunes unused dependencies and locales, keeps only
the Windows x64 SQLite/PTY native modules, and writes:

- `release/mihircode-<version>-setup.exe` — NSIS installer
- `release/win-unpacked/` — portable application folder

The renderer is code-split into `react`, `icons`, `xterm` and `vendor` chunks (plus
`rolldown-runtime`), so no file trips the 500 kB warning and the terminal engine stays cached
across app updates.

`scripts/after-pack.cjs` keeps only `better-sqlite3` and `node-pty` in `resources/app`, and its
prebuild/conpty/locale pruning runs only for `win32` + x64, so mac and linux targets keep their
own artifacts. `"npmRebuild": false` is intentional: both modules ship N-API prebuilds that load
under Electron's ABI (verified at Electron 45 / ABI 150, plain Node 24 is ABI 137).

The packaged app stores its SQLite database in `%APPDATA%\mihircode\data`, seeds the
workspace root from the user's Documents folder, and detects installed CLI agents on first
launch. The icon source is `build/icon.png`; `build/icon.ico` is generated from the same
circular artwork.

GitHub Actions builds the same installer on every push to `main` or `master` using
`.github/workflows/build.yml`.

---

## Run

```powershell
npm run dev
```

This starts two processes:

| Process | Purpose |
| --- | --- |
| `vite` | renderer dev server on **http://localhost:5173** (hot reload) |
| `scripts/dev-electron.mjs` | waits for 5173, then launches Electron with `HFCODE_DEV=1` |

Electron spawns the **daemon** as a separate `node` process
(`node --import tsx src/server/index.ts`, cwd = `desktop/`) — never inside Electron, because
`node-pty` and `better-sqlite3` are built for plain Node's ABI. The daemon binds
**127.0.0.1:8787** (HTTP + `/ws`).

Other scripts:

| Script | Does |
| --- | --- |
| `npm run server` | daemon only — handy for `curl` / WebSocket testing |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | typecheck + `vite build` → `dist/` |
| `npm run build:server` | esbuild bundle → `dist-server/index.cjs` (native modules external) |
| `npm start` | build, then `electron .` in production mode — the window loads the built renderer **from the daemon** at `127.0.0.1:8787`, not `file://` |
| `npm run pack` | build + `electron-builder --dir` → `release/win-unpacked/` (no installer) |

Database: `desktop/data/hfcode.db` (SQLite, WAL). Override with `HFCODE_DATA_DIR`.

---

## Using the app

1. **Pick a workspace** — the empty state lists recent folders under `HFCODE_ROOT_DIR`; click one
   or add any Windows folder.
2. **Choose an agent** (`opencode`, `free-pi`, `clixad`, `powershell`) and send the first prompt.
   From then on the center pane is a **full-height xterm.js terminal** attached to the real
   `node-pty` process, with the composer docked underneath it for quick one-line prompts.
3. **Work inside the terminal** — arrow keys, `Esc`, `Tab`, `Shift+Tab`, `Ctrl+P`, `Ctrl+C` and
   TUI menus such as `/models` behave exactly like Windows Terminal. The 36px bar above it has
   **Clear**, **Esc**, **Ctrl+C**, **Restart Agent** and **Copy Selection**, plus the agent,
   folder and live PID.
4. **Resize freely** — a `ResizeObserver` + `FitAddon` pushes new `cols/rows` to the PTY, so
   borders never wrap when sidebars collapse. Switching sessions replays that session's last
   ~100 KB of raw output.

### Prompt queue

While an agent is running, new prompts are queued instead of being typed into the busy TUI.
The strip above the composer lists them with a Desktop/Telegram badge, reorder arrows,
**send now**, remove, pause/resume and clear. When the turn reaches `idle` (and the agent is not
waiting on a `y/n` permission), the manager waits 300 ms and injects the next prompt with the
same bracketed-paste helper. Telegram shows `⏳ Queued (#n)` with a cancel button and offers
`/queue` and `/clearqueue`. Routes: `GET /api/sessions/:id/queue`,
`POST .../queue/:itemId/remove`, `.../queue/reorder`, `.../queue/pause`, `.../queue/clear`.

### Autocompact

When the context meter crosses `autoCompactThreshold` (default **95%**, stored in settings),
the runner injects the agent's native `/compact` (opencode, free-pi, clixad; PowerShell is
excluded) before dispatching the next queued prompt, emits
`Auto-compacting context (…% used)…` to the desktop toast stream and Telegram (when Remote
Control is live), and then cools down until usage drops 15 points or three turns pass. The
inspector exposes the toggle and **Compact now**; `/api/sessions/:id/compact` and
`/api/sessions/:id/queue` drive it.

### Composer → PTY

The composer stays visible for active sessions. Built-ins (`/clear`, `/diff`, `/git`, `/agent`,
`/effort`, `/kill`, `/help`) are handled by the daemon; everything else is typed straight into
the PTY. Single-line text is written, then `Enter` follows 30 ms later; multi-line text is wrapped
in `ESC[200~ … ESC[201~` (bracketed paste) and submitted 50 ms later, so Ink/Bubble-Tea TUIs never
see half a prompt. `//cmd` drops one slash and sends the rest to the agent. The right-hand
inspector shows the branch, `%` context used, connectors, and the **Remote Control** switch.

The composer only belongs under the terminal: switch to **Files** or **Preview** and it slides
down out of the way (height animates to 0, input blurred and unfocusable) so the pane gets the
full stage height. Switching back to **Terminal** brings it straight back.

### Live Preview

The third stage tab (`Terminal | Files | Preview`) is a browser for whatever the agent is
building, and it needs no configuration:

- **Discovery** — `src/server/preview.ts` scrapes the session's PTY transcript for
  `http://localhost:<port>` banners, probes those URLs, and sweeps the usual dev ports (3000,
  5173, 4173, 4200, 4321, 8000, 8080, …). `GET /api/preview/targets?sessionId=` returns every
  live server plus the workspace entry point. The daemon's own origin is always skipped, and so
  is the Vite dev server that serves the app itself when it runs with `HFCODE_DEV=1`.
- **Static serving** — `GET /p/<sessionId>/<path>` serves the workspace over the daemon
  (`index.html`, `public/`, `dist/`, `build/`, `www/`, `site/`, `src/` are checked in that order),
  so a plain HTML project previews without a build step. The route is **token-gated** like
  `/api` (loopback or `?token=<remoteToken>`) and every path is real-path-checked against the
  workspace root, including the `/assets/...` fallback.
- **Live reload** — one `WorkspaceWatcher` per workspace root follows writes (ignoring
  `node_modules`, `.git`, `.cache`, `.next`, `.turbo`, `dist`, `build`), debounces 350 ms, and
  broadcasts `preview:reload`. HTML served from `/p/` gets a tiny script that reloads on that
  event; real dev servers reload through their own HMR.
- **Framing** — one 40 px toolbar does everything: target dropdown, rescan, URL entry, a
  Fill / Tablet (834) / Phone (390) menu, **Auto** reload, reload and open-in-browser. There is
  no title bar and no footer, so the page runs edge to edge. The viewport menu is portalled and
  themed with `--bg-overlay`, so it reads correctly in Bento, Matrix, Neo-Brutalism and Liquid
  Glass. A per-session manual URL is kept in `localStorage` for anything not auto-detected.
- The WS subscription (`preview:subscribe`) only exists while the tab is open, so no watcher
  runs in the background.

CSP already allows it: `index.html` declares `frame-src 'self' http://127.0.0.1:* http://localhost:*`.

### Terminal protocol

| Event | Direction | Meaning |
| --- | --- | --- |
| `subscribe` | client → server | attach to a session; server answers `pty:replay` + `status` |
| `pty:input` | client → server | raw keystrokes → `pty.write(data)` |
| `pty:resize` | client → server | `{cols, rows}` → `pty.resize()` (stored per session) |
| `pty:replay` | both | last ~100 KB raw output for xterm.js |
| `raw` | server → client | live `pty.onData`, never ANSI-stripped |

### Telegram files

Photos, documents, audio, voice notes and video are downloaded by streaming
`api.telegram.org/file/bot<token>/<file_path>` straight into
`~/Documents/mihircode-files/` (no full buffering), named `<timestamp>_<original>`. The absolute
path is injected into the bound session's PTY together with the caption (`Attached file: "…"`),
and the chat gets `📎 Saved to mihircode-files/… → sent to <agent>`. `429` responses back off using
Telegram's `retry_after`.

### Real context windows

The context meter uses per-agent values instead of a blanket 1M (`src/shared/context.ts`):

| Agent | Window | Source |
| --- | --- | --- |
| opencode | 200,000 | models.dev/opencode catalogue (free `big-pickle` = 200k; unconfigured providers compact ~100k) |
| free-pi | 200,000 | default DeepSeek V4 Flash tier (1.05M only on selected `/model` upgrades) |
| clixad | 1,048,576 | clixad.io pricing table, new-account DeepSeek V4.1 Flash |
| powershell | 0 | no model; the UI shows “Shell session — no model context” |

### Local auth

- **Origins.** CORS answers `localhost:5173`, `127.0.0.1:PORT` and the LAN mobile origin —
  and deliberately **not** `null` or `file://`. A sandboxed iframe on any website sends
  `Origin: null`, and WebSocket upgrades carrying a foreign or `null` origin get `403`.
- **The packaged app has a real origin.** In production the window loads the built renderer from
  `http://127.0.0.1:8787` (served by the daemon), so no `file://`/`null` trust is needed for it.
- **Loopback is the renderer.** `127.0.0.1` requests skip the token check; anything else needs
  `remoteToken` (query `?token=` or the `x-hfcode-token` header). That gate covers `/api/*`,
  `/p/*` (preview) and `/m` (mobile page), so a phone or LAN peer without the token gets
  `401`/`403`.
- **Secrets stay in the daemon.** `GET /api/settings`, `PUT /api/settings`, `/api/bootstrap` and
  the settings broadcast all pass through `maskSettings()` (`••••••••last4`).
- **File API stays inside the roots.** `fsRoots()`/`authorizeFsPath()` compare real paths
  (`fs.realpathSync.native` through the nearest existing ancestor), so a symlink or NTFS junction
  inside a workspace cannot reach outside it.
- **Settings are cached** in `Store` (`cachedSettings`) and refreshed by `saveSettings()`, so the
  auth path no longer hits SQLite on every request.

### Slash commands

| Command | Effect |
| --- | --- |
| `/clear` | Clear the conversation (keeps the PTY) |
| `/diff` | Show the uncommitted diff |
| `/git` | Branch and line stats |
| `/agent <id>` | Show or switch the CLI agent for this session |
| `/effort low\|medium\|high` | Change reasoning effort |
| `/kill` | Interrupt the running agent (same as the status ring) |
| `/help` | List commands |

### Agent slash commands

Anything that is **not** an exact shell command is forwarded to the live CLI, untouched —
`/models`, `/compact`, `/connect`, `/init`, `/sessions`, `/undo`, `/redo`, `/share`, `/status`,
`/themes`, `/new`, and any free-pi/clixad equivalents. The `/` popup groups them:

- **`<agent> COMMANDS`** (`opencode`, `free-pi`, `clixad`) — sent to the agent.
- **`SHELL COMMANDS`** — executed locally.

`Enter` always sends exactly what you typed (it never silently rewrites `/cle` to `/clear`);
`Tab` completes the highlighted row; `Escape` closes the popup. Type **`//clear`** or **`//help`**
to bypass the shell and deliver `/clear` / `/help` to the agent.

Registry: `src/config/slashCommands.ts` (shared shape for the popup and exact-match routing).

---

## Remote Control (phone → PC)

1. Open a session, flip **Remote Control** in the right panel.
2. The daemon mints a 6-char code and shows:
   - `https://t.me/<your_bot>?start=<code>` — Telegram deep link
   - a QR code (scan with the phone camera)
   - `http://<lan-ip>:8787/m?token=<remoteToken>&session=<id>` — mobile web view
3. On Telegram, only **`ALLOWED_USER_ID`** is accepted. `/start <code>` (or `/bind <code>`)
   binds your chat to that session.
4. Messages you send from the phone are written into the session's PTY, and the cleaned reply
   streams back with **Yes / No / Enter / Ctrl+C** buttons for prompts.

Notes:

- The bot **long-polls** `api.telegram.org` — no webhook, no open port, no tunnel.
- The mobile page requires the token; non-loopback requests with a wrong or missing token get
  `403`.
- Telegram is strictly turn-locked: it sends one `⏳ Working…` card per explicit prompt,
  ignores every raw TUI chunk/redraw, edits only that one message, and at `idle` replaces it
  with the clean rendered reply plus elapsed time. With no active turn the bridge is silent.
- Each session mirrors its PTY into `@xterm/headless`; replies are read from the rendered
  screen (never concatenated ANSI), anchored below the prompt echo and stripped of footer,
  box-drawing, spinner and `+ Thought` lines.
- Approval buttons appear only for explicit tool/command confirmations (`(y/n)`, `[Y/n]`,
  `Allow once/always`, `Permission required`, `Approve tool`, `Run command?`, `Reject`).

### Telegram setup (once)

1. `@BotFather` → `/newbot` → copy the token.
2. **Disable group privacy** if you plan to use a group: `/mybots` → your bot → Bot Settings →
   Group Privacy → Turn off.
3. Get your numeric user id from `@userinfobot`.
4. Put both values in `.env` or in the app's Settings dialog.

---

## Architecture

```
electron/main.cjs           frameless window, daemon lifecycle, titlebar IPC
electron/preload.cjs        window.hfcode bridge (minimize/maximize/close,
                            pickFolder, openPath, onWindowState, onDaemonState)
scripts/dev-electron.mjs    wait-for-vite then spawn electron

src/shared/types.ts         DB + REST + WS contract (single source of truth)

src/server/index.ts         express REST + /ws + static + /m mobile page
src/server/db.ts            Store: schema, seeds, settings, CRUD
src/server/sessionManager.ts
                            node-pty (interactive) / child_process (headless),
                            turn lifecycle, git snapshots, recap on respawn
src/server/agentAdapters.ts AGENTS registry, availability probe, arg builder
src/server/terminal.ts      ANSI handling, output cleaning, prompt detection
src/server/gitTracker.ts    branch, numstat, unified diff
src/server/remoteBridge.ts  grammY bot, codes, QR, live edits, callbacks,
                            binding rehydration after a daemon restart
src/server/preview.ts       dev-server discovery, /p static serving, live-reload
                            script, WorkspaceWatcher (ref-counted per root)
src/server/skills.ts        local SKILL.md discovery
src/server/titleGenerator.ts background session titling
src/server/backendWorker.ts helper tasks run through a CLI (opencode run)
src/server/mobile.ts        self-contained mobile HTML (no build step)
src/server/env.ts           dotenv loader (.env wins over OS variables)

src/client/App.tsx          layout shell
src/client/store.tsx        state, WS client, all actions
src/client/components/…     TitleBar, Sidebar, EmptyState, TerminalStage (xterm),
                            FilesPane, PreviewPane, Composer, InspectorPanel,
                            ui primitives, modals (search/settings/plugins/
                            artifacts/diff), context menus
src/client/index.css        Tailwind v4 @theme tokens + bundled Manrope @font-face
```

### Turn lifecycle

1. `POST /api/sessions/:id/prompt` → `SessionManager.prompt()`
2. Persist the user message, emit `message`.
3. Snapshot `git diff --numstat` (unstaged + staged + untracked) → **before**.
4. Write the prompt into the PTY (`text\r`), or run headless with the prompt as an argument.
5. Each PTY chunk goes to `raw` (xterm) and the turn buffer.
6. Flush every **80 ms** → emit a **cumulative** `chunk`; the client replaces the streaming bubble.
7. `detectPrompt()` drives status `waiting` + permission cards.
8. **2.5 s** of silence (or exit) → `finalize()`: re-diff git, attach `changes` / `diff` / `raw`,
   persist the assistant message, bump context usage, emit `message`, `status`, `git`, `sessions`.

On Windows, agents launch as `cmd.exe /d /s /c "<line>"` so `.cmd` shims (`opencode.cmd`,
`clixad.cmd`) resolve through `PATH`. Killing a session runs `taskkill /pid <pid> /T /F`.

---

## Visual system — warm charcoal

Claude Code-like warm gray palette, higher contrast, 12px minimum UI text.

| Token | Value |
| --- | --- |
| chassis + side panels | `#191919` |
| center canvas + xterm background | `#212121` |
| elevated cards / inputs / active row | `#2B2B2B` |
| hover | `#333333` |
| borders | `#323232` |
| primary / secondary / placeholder text | `#ECECEC` / `#A3A3A3` / `#7A7A7A` |
| additions / deletions | `#4ADE80` / `#F87171` |
| accent (toggle, progress, send) | `#3B82F6` / terracotta `#D97757` |

Typography: **Inter** (bundled woff2) 12px minimum — 14px for nav/workspace/session/composer,
13–14px for inspector, 13px section headers, 12px timestamps and paths. Terminal:
JetBrains Mono 14px / 1.35 line-height on `#212121`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `EADDRINUSE :8787` | Another daemon is running. `netstat -ano \| findstr :8787` then `taskkill /PID <pid> /F` |
| Blank window | `npm run build`, or run `npm run dev` (needs Vite on 5173). In production the window needs the daemon on `127.0.0.1:8787` |
| Preview tab finds nothing | Start the dev server from the agent (its `localhost:PORT` banner is scraped), press the search icon to rescan, or paste a URL with the link icon |
| Preview page will not load | Sites that set `X-Frame-Options: DENY` or strict `frame-ancestors` must be opened with the external arrow instead |
| Preview works on the PC but not from the phone | `/p/...` needs the session's `remoteToken`; use the `.html` link with `?token=…`, or open the `/m` page instead |
| Git tiles stop updating on a huge repo | Every `simple-git` call has a 5 s block timeout; the UI falls back to an empty stat instead of hanging the turn |
| Agent shows **not found** | It is not on `PATH`. `npm run server` logs the probe; try `where opencode` |
| Agent exits right after a turn | Session is respawned on the next prompt with a short recap of the last messages |
| `node-pty` / `better-sqlite3` load error | `npm rebuild node-pty better-sqlite3`; check no Electron-ABI build was copied in |
| Electron binary missing | `node node_modules/electron/install.js` |
| Telegram ignores you | Check `ALLOWED_USER_ID` is numeric; re-run Settings → Save; look for `[remote] … polling` |
| Telegram `409 Conflict` | Another process is polling the same bot token (e.g. the old root CLI). Stop it |
| No mobile page | Use the token link exactly; LAN/tailscale routing must reach port 8787 |
| Output looks noisy | Full-screen TUIs repaint; the turn summary de-duplicates, and the Terminal tab (xterm) always has the raw truth. `RESTART AGENT` clears it |

---

## Security notes

- The bot is a remote shell. It only accepts `ALLOWED_USER_ID`; every other update is dropped
  silently.
- `.env` and `data/` are gitignored. Never commit the token.
- Loopback (`127.0.0.1`) is trusted — that is the desktop renderer. Everything else needs the
  `remoteToken`.
- `Origin: null` is never trusted, and the production window is loaded from `127.0.0.1:8787`
  over HTTP rather than `file://`, so a sandboxed iframe on a random website cannot reach the
  daemon's REST or `/ws` endpoints.
- Every settings response is masked, and the file API resolves real paths so junctions and
  symlinks cannot escape a workspace root.
- Agents run with **your** Windows user privileges.
- Rotate the token in `@BotFather` → `/mybots` → API Token → Revoke if it leaks.

---

## License

MIT
