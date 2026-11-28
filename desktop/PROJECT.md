# PROJECT.md — HFCode Desktop

> Working memory for this project. Read this first instead of re-reading the source tree.
> Keep it updated when a decision changes or a milestone lands.

---

## 1. What this is

A **local-first Windows desktop "Multi-Agent Coding Shell"** that looks and behaves like the
Claude Code Desktop app, but drives whatever local CLI coding agent you point it at
(`opencode`, `free-pi`, `clixad`, raw `powershell`).

Two things make it more than a terminal wrapper:

1. **Structured chat view** — PTY output is cleaned, de-duplicated and turned into chat
   messages with collapsible action summaries (`edited app.ts +12 -3`) and inline
   `[Approve] / [Deny]` cards when the CLI asks a question.
2. **Remote Control per session** — flip a switch in the right panel and that one session is
   bridged to a Telegram bot (`@Hfcode_bot`) plus a mobile web page, so you can prompt from
   your phone and watch the PC work.

Location: `C:\Users\sutha\Documents\New folder\mihircode\desktop\`

---

## 2. Ground rules (do not break these)

| Rule | Why |
| --- | --- |
| Everything runs under `C:\Users\sutha\Documents` | Explicit user requirement — "all bots working inside Documents". Default workspace root is that folder. |
| Leave the old CLI bridge at repo root alone | Root `src/`, `scripts/`, `bot.log` belong to a previous Telegram-only app. It is **stopped**; don't delete or reconfigure it. |
| Never touch `@jobstation_bot` (`9140599390:...`) | That token exists in the **Windows user environment**. It is a different bot the user still uses. |
| `desktop/.env` is authoritative | dotenv loads with `override: true` because the user-level `TELEGRAM_BOT_TOKEN` would otherwise hijack the app. |
| No placeholders, no `// TODO` | Deliverable requirement. If something can't be done, implement a real fallback. |
| Exact palette + dimensions | See §5. The user asked for an exact visual match. |

---

## 3. How to run

```powershell
cd "C:\Users\sutha\Documents\New folder\mihircode\desktop"
npm install
npm run dev          # vite :5173  +  electron (spawns daemon on :8787)
```

Other scripts:

| Script | Does |
| --- | --- |
| `npm run dev` | `concurrently`: vite + `scripts/dev-electron.mjs` (waits for 5173, launches Electron with `HFCODE_DEV=1`) |
| `npm run server` | daemon only (`tsx src/server/index.ts`) — useful for curl/WS testing |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | typecheck + `vite build` → `dist/` |
| `npm start` | build then `electron .` (production mode, loads `dist/index.html`) |

Ports: **5173** renderer dev server, **8787** daemon (HTTP + `/ws`).
DB: `desktop/data/hfcode.db` (SQLite, WAL). Override dir with `HFCODE_DATA_DIR`.

---

## 4. Architecture

```
Electron main (electron/main.cjs, CJS)
 ├─ spawns the daemon as a SEPARATE node process:
 │     node --import tsx src/server/index.ts      (cwd = desktop/)
 │  → avoids rebuilding node-pty / better-sqlite3 for Electron's ABI
 ├─ frameless BrowserWindow, custom titlebar IPC
 └─ preload.cjs exposes window.hfcode { minimize, maximize, close, pickFolder,
                                        openPath, info, onWindowState, onDaemonState }

Daemon (src/server/index.ts)
 ├─ express REST  /api/*
 ├─ ws  /ws        subscription per session, events pushed from SessionManager
 ├─ Store         better-sqlite3 (workspaces, sessions, messages, artifacts, settings)
 ├─ SessionManager node-pty (interactive) | child_process shell (headless)
 ├─ RemoteBridge  grammY Telegram bot + QR + mobile link
 └─ serves dist/ (prod) and /m mobile page

Renderer (src/client/*)  React 19 + Tailwind v4, talks to 127.0.0.1:8787
```

### Turn lifecycle (the important part)

1. `POST /api/sessions/:id/prompt` → `SessionManager.prompt()`
2. Persist the user message, emit `message` event.
3. Snapshot `git diff --numstat HEAD` + `--cached` + untracked line counts → `before`.
4. Write the prompt into the PTY (`text\r`) or run the CLI headless with the prompt as an arg.
5. Every PTY chunk → emit `raw` (xterm drawer) and append to the turn buffer.
   Buffer is re-cleaned from scratch each flush (escapes split across reads).
6. Flush every **80 ms** → emit cumulative `chunk` (client replaces the streaming bubble).
7. `detectPrompt()` on the tail → status `waiting` + prompt text (drives Approve/Deny cards).
8. **2500 ms** of silence (or process exit) → `finalize()`:
   re-diff git → `changes` → attach `meta.changes` / `meta.diff` / `meta.raw` / `durationMs`,
   persist assistant message, bump `contextUsed`, emit `message` + `status` + `git` + `sessions`.
9. Telegram bridge sees only explicit user-message events; raw chunks are ignored. One
   placeholder message per turn is edited at idle with the headless-rendered reply.

### Why `cmd.exe /d /s /c "<line>"`

- node-pty on Windows cannot execute `.cmd` shims directly → wrap in `cmd.exe`.
- `/s` + one quoted argument = cmd strips exactly the outer quotes, so
  `buildCommandLine()`'s inner `\"` escaping reaches the child's CRT parser intact.
- Interactive mode keeps the prompt **out** of the command line (typed into the PTY instead),
  so no quoting problem at all.
- Headless mode uses `spawn(commandLine, { shell: true })` — Node builds
  `cmd /d /s /c "<line>"` for us with the same semantics.

---

## 5. Visual contract — warm charcoal

| Token | Value |
| --- | --- |
| chassis / side panels | `#191919` |
| center canvas + xterm | `#212121` |
| elevated cards, inputs, active rows | `#2B2B2B` |
| hover | `#333333` |
| borders | `#323232` |
| ink / muted / placeholder | `#ECECEC` / `#A3A3A3` / `#7A7A7A` |
| accent | blue `#3B82F6`, terracotta `#D97757` |

UI text never drops below 12px; Inter for chrome, JetBrains Mono 14px in the terminal.
The center pane is `TerminalStage.tsx` (xterm.js + FitAddon + WebLinksAddon) with a 36px bar
(Clear / Esc / Ctrl+C / Restart Agent / Copy Selection). `pty:input`, `pty:resize` and
`pty:replay` mirror the PTY 1:1; `SessionManager` keeps a 100 KB raw ring buffer per session for
session switches and restarts.

Context windows are real (`src/shared/context.ts`): opencode 200k, free-pi 200k,
clixad 1,048,576, powershell 0 (no model). A startup migration replaces the old 1M default.

`SessionManager` keeps a FIFO `queue` per session (`QueuedPrompt`), emitted as `queue:update`.
Prompts that arrive during a running turn are appended there; turn end runs autocompact first
(threshold from settings, cooldown per session) and then dispatches the next item after 300 ms.
The composer renders a queue strip whenever `queue.length > 0`.

The composer is always docked under the stage. Prompts bypass the chat API: single lines go to
`pty:input` then `\r` after 30 ms, multi-line prompts use bracketed paste plus a 50 ms delay, and
only app-level slash commands hit `/api/sessions/:id/prompt`. Telegram media streams into
`Documents/mihircode-files` and is injected into the bound session by absolute path.

---

## 6. File map + status

### Done
```
desktop/
  package.json                 scripts, deps, allowScripts gate
  tsconfig.json                strict, noEmit, bundler resolution
  vite.config.ts               react + @tailwindcss/vite, port 5173, base './'
  index.html                   CSP allows 127.0.0.1:8787 + ws
  .env / .env.example          token, ALLOWED_USER_ID, HFCODE_ROOT_DIR, port
  electron/main.cjs            frameless window, daemon lifecycle, IPC
  electron/preload.cjs         window.hfcode bridge
  scripts/dev-electron.mjs     wait-for-vite then spawn electron
  src/shared/types.ts          DB + WS contract (single source of truth)
  src/server/db.ts             Store: schema, seeding, settings, CRUD
  src/server/agentAdapters.ts  AGENTS, PROMPT_PATTERNS, getAgent, buildCommandLine
  src/server/terminal.ts       splitTrailingEscape, cleanOutput, polishForChat,
                               detectPrompt, extractCommand
  src/server/gitTracker.ts     readNumstat, diffNumstat, readGitInfo, readDiff
  src/server/sessionManager.ts PTY/headless runner, turn lifecycle, git snapshots
```

### Done (all of the above, verified)
```
  src/server/remoteBridge.ts   grammY bot, /start <code>, live edits, Approve/Deny,
                               QR (qrcode), mobile link, remoteToken
  src/server/mobile.ts         self-contained mobile HTML + Manrope @font-face from /fonts
  src/server/index.ts          express REST + /ws + static + /m (token-gated on non-loopback)
  src/client/index.css         Tailwind v4 @theme tokens + bundled Manrope @font-face
  src/client/main.tsx
  src/client/App.tsx           state store, WS client, layout shell
  src/client/components/TitleBar.tsx
  src/client/components/Sidebar.tsx
  src/client/components/EmptyState.tsx      workspace picker card + mascot
  src/client/components/TerminalStage.tsx   full-height xterm.js + PTY sync
  src/client/components/Composer.tsx        prompt box for every session; injects into the PTY
  src/client/components/InspectorPanel.tsx  remote, context, git, connectors
  src/client/components/modals/*.tsx        Search, Settings, Plugins, Artifacts, Preview, GitDiff
  src/client/assets/fonts/*.woff2           Manrope latin + latin-ext
  README.md                    Windows setup + launch + remote control
```

### Verified
- `tsc --noEmit` clean; `vite build` succeeds (Manrope emitted into `dist/assets`).
- Daemon: `/api/health`, `/api/bootstrap` (7 workspaces, agents probed), session create →
  prompt → assistant message persisted end-to-end (`echo` round-trip).
- WS `/ws`: `ready`, `session(s)`, `status`, `git`, `remote`, `raw`, `chunk`, `message`.
- `/api/sessions/:id/remote {on:true}` → code + `t.me` link + LAN link + QR data URL.
- `[remote] @Hfcode_bot polling` in the daemon log.
- Electron launches frameless window, attaches to a running daemon, renders all three panes in
  Manrope (screenshot-checked).
- Mobile `/m` returns 403 for a bad/missing token from non-loopback; 200 from loopback.

### Industrial Bento overhaul (verified in a live window)
- Chassis `#080808`, 22px tiles, 10px gaps; transit titlebar switches agents by clicking
  `OC/FP/CX/SH`; cassette spines in the sidebar; 2x2 cassette workspace grid; agent launch row.
- Live bindings confirmed through the renderer: `EDITED notes.txt +1 -2` action bar (lime/verm),
  permission card (yellow banner + APPROVE lime / DENY verm) on a real `Read-Host` prompt,
  `master` branch tile + `01 MOD` working-tree tile, context dial, connector transit badges.
- Remote LIVE flips the whole widget to `#FF451A` with black text, code chip, QR and Telegram
  button — after moving `.tile` into `@layer components` so `bg-verm` wins over the tile fill.
- Terminal drawer docks as a tile and shows the real PTY transcript.
- No legacy hex colors remain in `src/client/**/*.tsx`; `tsc --noEmit` and `vite build` are green.
- Bottom-edge menus are **drop-ups**: composer environment/workspace/agent/effort/mode and the
  sidebar profile menu open with `bottom-full mb-2 origin-bottom`, left triggers `left-0`, right
  triggers `right-0`, capped at `max-h-64 overflow-y-auto`. The slash popup already opened
  upward. A module-level registry enforces one open dropdown; outside click and `Escape` close
  it. Measured in the live renderer: 8px gap above the trigger, right edge inside the center
  column, menu hit-test passes, `Escape` leaves zero open menus.

---

## 7. Contracts worth remembering

### REST (planned, `src/server/index.ts`)
```
GET    /api/bootstrap                  -> Bootstrap (workspaces, sessions, settings, agents, remote)
GET    /api/health
POST   /api/workspaces        {path}    -> Workspace
DELETE /api/workspaces/:id
POST   /api/sessions          {workspaceId, agentId, model?, mode?, effort?, permission?, execMode?}
PATCH  /api/sessions/:id      partial Session
DELETE /api/sessions/:id
GET    /api/sessions/:id/messages
POST   /api/sessions/:id/prompt   {text}   (slash commands handled server-side)
POST   /api/sessions/:id/input    {data}
POST   /api/sessions/:id/resize   {cols, rows}
POST   /api/sessions/:id/interrupt
POST   /api/sessions/:id/clear
GET    /api/sessions/:id/git | /diff | /artifacts
POST   /api/sessions/:id/remote   {on}   -> RemoteState
GET    /api/search?q=
GET/PUT /api/settings
```

### WebSocket `/ws`
Client → server: `subscribe {sessionId, raw}`, `input`, `resize`, `interrupt`, `ping`.
Server → client: `ready`, `chunk` (**cumulative text**, replace the bubble), `raw` (delta,
xterm only), `message`, `status` (`prompt` when waiting), `session`, `sessions`, `git`,
`remote`, `toast`, `pong`.

### Slash commands
`src/config/slashCommands.ts` is the single registry. `SHELL_COMMANDS` is executed by
`index.ts` **only on an exact name match**; every other `/cmd` is forwarded to the PTY verbatim.
`//cmd` strips one slash and always forwards (`//clear`, `//help`). Popup groups agent vs shell
commands, `Tab` completes, `Enter` sends the literal text, `Escape` dismisses.

### Remote binding
Toggle ON → server mints a 6-char code, builds
`https://t.me/<bot>?start=<code>` and `http://<lan-ip>:8787/m?token=<remoteToken>&session=<id>`,
renders a QR. Telegram `/start <code>` or `/bind <code>` from `ALLOWED_USER_ID` binds that chat
to the session. Callback data format: `ap:<sessionId>:y|n`.

---

## 8. Environment facts (verified)

- Node **24**, npm 11. Electron **45.5.0**, React **19.3.1**, Vite **8.4.0**,
  Tailwind **4.3.5**, better-sqlite3 **13.2.0**, node-pty **1.1.0**, ws **8.23.1**,
  simple-git **4.1.0**, grammY **1.48**, xterm **@xterm/xterm 6.0.0**.
- Telegram bot: **@Hfcode_bot**, id `9106732207`, display name "HFcode".
  User: `635640566` (@Meowheeer).
- `free-pi` is **not on PATH** → shows as unavailable in the agent list, not an error.
- `opencode`, `clixad`, `powershell.exe` are available.
- Not a git repository (no commits); everything is uncommitted on disk.

### Gotchas already solved
- **npm `allowScripts`**: `package.json` declares the field; the `.npmrc` variant is ignored
  (warning is harmless). `better-sqlite3` loads via prebuilt resolution even though
  `build/Release/*.node` doesn't exist — **do not "fix" it**.
- **Electron binary** did not download during `npm install`; fixed by running
  `node node_modules/electron/install.js`. `node_modules/electron/dist/electron.exe` exists.
- **Daemon must not run inside Electron** — native modules are built for plain Node.
- **Killing process trees** uses `taskkill /pid <pid> /T /F` (no `tree-kill` dependency).
- **ConPTY redraws**: `polishForChat()` drops lines repeated within the last two, collapses
  blank runs. The xterm drawer is the escape hatch for raw truth.

---

## 9. Known limitations (intentional)

- Agents are launched per-session with `cmd /c`; if the CLI exits after a turn it is respawned
  on the next prompt and given a ≤1800-char recap of the last 6 messages, because a fresh
  process has no memory.
- Chat input is single-line-ified for TUI agents (inner newlines → spaces) except `powershell`,
  which keeps them.
- Telegram output is turn-locked (`activeTurn`): no prompt means no message. Each turn edits one
  `⏳ Working…` card and is finished from the `@xterm/headless` screen, not raw ANSI chunks.
- TUI chrome (box borders, spinners) can leak into chat for full-screen TUIs; `polishForChat`
  reduces but cannot eliminate it.

---

## 10. Next action

Build is complete and green. Re-verify after any change with:

```powershell
npm run typecheck
npm run build
npm run dev
```

Then open a session, run one prompt, flip Remote Control, and scan the QR from the phone.
