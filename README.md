# mihircode · Agent Station

**mihircode** is a local-first, multi-agent coding shell for Windows. It runs real CLI
coding agents inside native terminals, keeps every workspace and session in local SQLite,
and can bridge any session to Telegram or a phone-sized web view.

Built with **Electron + React + node-pty + better-sqlite3**, packaged as a double-clickable
Windows installer. Current stack: Electron 45, React 19, Vite 8, Tailwind 4, node-pty 1.1,
better-sqlite3 13, xterm.js 6.

Run **opencode**, **free-pi**, **Perch**, **Freebuff**, **Freecode**, **clixad**,
**PowerShell**, or your own custom CLI from one app.

---

## What it does

- **Native PTY terminals** via xterm.js and ConPTY — full ANSI/TUI support, replay buffer,
  resize, clipboard, and session restart.
- **Multi-agent workspaces** with tabbed sessions, per-workspace history, live status, and
  a prompt queue.
- **Files explorer and editor** — browse, create, rename, copy, delete, reveal in Explorer,
  and edit text files without leaving the app.
- **Live Preview** — a **Preview** tab right beside **Terminal** and **Files**. It finds the
  dev server your agent just started (or serves the workspace's `index.html` straight from
  the daemon), refreshes whenever files change, and frames the page as desktop, tablet or phone.
- **Local models and custom CLIs** — register your own executable, arguments, model flag,
  and extra model IDs in Settings. Custom CLIs appear beside the built-ins.
- **Plugins, MCP and skills** — add MCP servers (stdio or HTTP), register plugins, and see
  locally installed `SKILL.md` packages (including REA and Remotion skills) in one panel.
- **Remote Control** — bind a session to a private Telegram bot or the built-in LAN mobile
  page for prompts and file uploads.
- **Git awareness** — branch, ahead/behind, numstat changes, and per-turn diffs.
- **Four themes** — **Bento**, **Matrix** (with subtle number-rain background),
  **Neo-Brutalism**, and **Liquid Glass**.
- **Local only** — preferences, secrets, sessions, messages, and artifacts stay on this PC.

---

## Themes

Four built-in looks, switchable in **Settings → Appearance**.

| Bento | Matrix |
| --- | --- |
| [![Bento theme: warm charcoal bento panels with a terminal stage](docs/screenshots/theme-bento.webp)](docs/screenshots/theme-bento.webp) | [![Matrix theme: dark panels over green digit rain](docs/screenshots/theme-matrix.webp)](docs/screenshots/theme-matrix.webp) |
| **Neo-Brutalism** | **Liquid Glass** |
| [![Neo-Brutalism theme: cream panels, thick black outlines, hard shadows](docs/screenshots/theme-neo-brutalism.webp)](docs/screenshots/theme-neo-brutalism.webp) | [![Liquid Glass theme: frosted translucent panels over a blurred wallpaper](docs/screenshots/theme-liquid-glass.webp)](docs/screenshots/theme-liquid-glass.webp) |

Click any shot for the full-size image.

---

## Repository layout

| Path | Purpose |
| --- | --- |
| `desktop/` | The mihircode desktop app (Electron, React renderer, Node daemon) |
| `docs/screenshots/` | Theme screenshots used by this README (WebP) |
| `.github/workflows/build.yml` | GitHub Actions Windows installer build |
| `src/`, `scripts/` | Legacy Telegram-only bridge kept for reference; not used by the desktop app |

Detailed developer documentation lives in [`desktop/README.md`](desktop/README.md).

---

## Run from source

Requirements: Windows 10/11, Node.js 20+, and whichever CLI agents you want to use on `PATH`.

```powershell
cd desktop
npm install
npm run dev
```

This starts Vite on `http://localhost:5173` and launches Electron. The Electron main process
starts the local daemon on `127.0.0.1:8787`; the packaged build loads the same UI over that
address instead of `file://`, so the app always has a real origin.

Useful commands:

```powershell
npm run typecheck    # TypeScript only
npm run build        # typecheck + renderer bundle
npm run server       # daemon only, via tsx
npm run pack         # unpacked app in release/win-unpacked/ (no installer)
npm run dist         # Windows NSIS installer in release/
```

---

## Build the installer

```powershell
cd desktop
npm run dist
```

Outputs:

- `desktop/release/mihircode-<version>-setup.exe` — NSIS installer
- `desktop/release/win-unpacked/` — portable application folder

The package includes the Electron runtime, bundled daemon, only the Windows x64 SQLite/PTY
native modules, one English locale, and the circular mihircode icon from `desktop/build/icon.png`.

On first launch the app:

1. Creates `%APPDATA%\mihircode\data\hfcode.db`.
2. Defaults the workspace root to the user's Documents folder.
3. Detects installed CLI agents and registers them automatically.
4. Starts the daemon and desktop UI.

No system-wide Node installation is required for the packaged app. The current installer is
unsigned, so Windows SmartScreen may warn until a signing certificate is configured.

GitHub Actions builds the same installer on pushes to `main` or `master`, or manually through
`workflow_dispatch`.

---

## Remote access

Telegram is optional. Configure a bot token and allowed numeric user ID in **Settings**, then
enable **Remote Control** on a session. The LAN mobile page is served from the same daemon and
uses the session token shown in the app.

---

## Security posture

- The daemon listens on `127.0.0.1:8787` (plus the LAN address for the optional `/m` mobile
  page). Loopback means the desktop renderer; every other caller needs the session's
  `remoteToken`.
- `Origin: null` is refused, so a sandboxed iframe on a random website cannot drive your local
  agents over `/ws`. The packaged app loads its UI from the daemon over loopback HTTP.
- Bot tokens and the remote token are masked (`••••••••last4`) in every settings response and
  broadcast; the raw values never reach the renderer or the phone.
- The file API and the preview route (`/p/<sessionId>/...`) resolve real paths, so a symlink or
  NTFS junction inside a workspace cannot read or write outside your workspace roots. Preview
  requests from another device also need the session's `remoteToken`.
- Telegram accepts updates from `ALLOWED_USER_ID` only; everyone else is dropped silently.
- Agents run with your Windows user privileges — mihircode is a shell, so treat prompts like a
  local terminal session.

---

## Notes

- Never commit `.env`, SQLite databases, logs, or installer output.
- CLI tools remain external dependencies; mihircode detects them but does not install them.
- The legacy root Telegram bridge is stopped and separate from the desktop product.
