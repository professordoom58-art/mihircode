# Agent Station — Session Prompt Log

Saved before context compaction. Requests are listed in order; secrets (API keys, bot tokens) are redacted and never stored here.

---

## 1. Claude-style dark UI
Match Claude Code's dark UI exactly across the Agent Station shell.

## 2. Industrial Bento redesign
Redesign the app in an Industrial Bento style.

## 3. Drop-up menus
Bottom-edge menus must open upwards, dismiss on outside click/Escape, one at a time.

## 4. Pixel-accurate Swiss-hardware Bento + free-pi via npx
Refine the Bento layout and launch `free-pi` through `npx -y free-pi-cli@latest`.

## 5. Slash-command pass-through + dark-gray background
Forward agent slash commands to the PTY while keeping app-level commands local; use a dark-gray (not pure black) palette.

## 6. Icon-set swap
Replace the icon set with a cleaner consistent family.

## 7. Calm readable redesign
Remove giant `01–04` blocks and loud colour blocks; use calm, readable typography.

## 8. Rebrand + working Chat/Code toggle
Rebrand top-left to `mihircode / Agent Station`, switch to Google Material icons, and make the Chat/Code toggle genuinely switch views.

## 9. Architecture: xterm.js terminal, real context windows, warm-gray theme
- Replace chat stream with a full-height `xterm.js` terminal (`@xterm/xterm`, FitAddon, WebLinksAddon).
- Remove chat bubbles/composer for active sessions (composer later restored).
- 36px action bar: Clear, Esc, Ctrl+C, Restart Agent, Copy Selection.
- Raw PTY sync with ring-buffer replay (~100 KB), resize propagation, clipboard handling.
- Refactor into `TerminalStage.tsx`.
- Use real agent context windows instead of a blanket 1M.
- Adopt Claude Code's warm gray palette (`#191919`, `#212121`, `#2B2B2B`, `#ECECEC`, `#A3A3A3`), Inter, 12px minimum, larger row padding.
- Keep Telegram bridge, inspectors, git working.
- Run `tsc --noEmit`.

## 10. Icon system: `react-useanimations` + SF-Symbols style
- Install `react-useanimations` + `lottie-web`.
- Unified `<AppIcon />` with animated and static modes.
- Animated: settings, refresh, activity/loading, copy, trash, searchToX, radioButton, arrowDown.
- Static SF-style registry + drop-in `assets/icons/sf/*.svg`.
- Default `#A3A3A3`, hover `#ECECEC`; never loop idle; replace icons in TitleBar, Sidebar, TerminalStage, InspectorPanel, Composer.

## 11. Persistent composer + Telegram file pipeline + audit fixes
- Always dock `<Composer />` under `TerminalStage`.
- Composer injects into the live PTY: single line + `\r` after 30ms; multi-line bracketed paste + `\r` after 50ms; app slash commands still handled by daemon; `//cmd` drops one slash.
- Telegram media (photo/document/audio/voice/video) streams into `~/Documents/mihircode-files`, then injects the local path/caption into the bound PTY and replies with a confirmation.
- `More` dropdown opens downward.
- Dispose PTY on agent switch; guard raw/replay events by active session.
- `tree-kill` process cleanup; Electron `dialog:pickFiles` + `sandbox: true`.
- CORS allowlist, WS origin validation, mask tokens in settings, Telegram 429 backoff.
- Verify with `tsc --noEmit`.

## 12. Prompt Queue + Autocompact
- Per-session FIFO queue; queue prompts while running; queue:update WS events.
- REST: remove/reorder/pause/clear queue.
- Auto-dispatch after idle (300ms, bracketed paste), autocompact before next queued prompt.
- Queue strip above Composer with Pause/Resume, Clear, reorder, Send now, remove, source badge.
- Telegram: queue reply with Cancel; `/queue`, `/clearqueue`.
- Per-agent `compactCommand`; settings `autoCompact`, threshold (default 85%).
- Cooldown; toast to Desktop/Telegram.
- Inspector Auto-compact toggle, 75/85/90 selector, Compact now.

## 13. Telegram output cleanup
- Install `@xterm/headless`, mirror PTY chunks, read rendered screen lines.
- Diff only current turn below prompt; strip TUI chrome/spinners, box drawing, `+ Thought`.
- One placeholder Telegram message per turn, edit only that message; 2s debounce; split only above 3800 chars.
- Narrow approval detection to real tool confirmation UIs.
- Clear approval state on new prompt/turn end.

## 14. Stop phantom Telegram messages
- Strict `activeTurn` lock: with no explicit user prompt, ignore all chunk/idle output.
- Never open a turn from `pty.onData` or resize; only explicit prompt/Enter.
- Final reply from headless screen, drop footer rows, take lines below prompt, dedupe, fallback `(Done — check terminal)`.
- Telegram sends `⏳ Working…`, edits that one message at idle, then goes silent.
- Verify 60s idle = zero messages; `tsc --noEmit`.

## 15. Remove colored dots + white pill switcher + More dropdown
- Remove all colored status/agent dots in TitleBar, Sidebar, Composer, Inspector.
- Top-left agent switcher becomes a recessed dark pill track with a raised white active pill; no dots.
- Fix `More` clipping: Dropdown supports `side`, renders in a body portal positioned from `getBoundingClientRect`, clamped to viewport; `More` uses `side="down"`.

## 16. Top bar cleanup
- Remove the agent switcher from TitleBar; keep only `mihircode / Agent Station`.
- Use `grid-cols-[1fr_auto_1fr]` to true-center the session title + `Local session NN`.
- Right column: sidebar/inspector toggles, overflow menu, window controls.

## 17. OpenCode default model + fallback
- Discover exact model IDs with `opencode models`.
- Set global default to DeepSeek V4.1 Flash Free.
- Add `@renjfk/opencode-model-fallback` mapping to OpenRouter Particle-1, 429 retries, 3600s cooldown, fallback notifications.
- Check workspace overrides; merge, don't wipe providers/MCP/keys.

## 18. OpenLLM install (WSL2) and connect key
- Read `https://www.openllm.sh/llms.txt`, install full setup with vendor CLIs, no vendor sign-ins.
- Installer rejected Windows/MINGW; installed inside WSL2 Ubuntu.
- Connect the provided OpenLLM API key to OpenCode as an OpenAI-compatible provider and add `openllm/deepseek-v4.1-flash` as a later fallback after Particle-1.
- **Secret redacted: OpenLLM API key was supplied in chat and written only to the local OpenCode config.**

## 19. CLI Agents quick-launch box
- Add an `Agents` box between top sidebar actions and Workspaces.
- Recessed box, header + “Double-click to start”.
- 2×2 grid of terminal agents; single click selects default; double click creates and launches a session in the current workspace.

## 20. Add new CLI agents + auto-title sessions
- Register `perch`, `freebuff`, `freecode`; verify `clixad`.
- Exact binaries, args, install hints, models, `/compact`.
- Expose through registry everywhere: New tab picker, Composer, EmptyState.
- Missing binary prints its install hint in the terminal.
- Add `titleLocked` + safe migration.
- Generate 2–3 word titles from first 4 meaningful prompts; ignore slash commands, `y/n`, greetings.
- Instant local extractor; 3-word Title Case; backfill existing New session rows.
- Broadcast session updates live.
- `tsc --noEmit`.

## 21. Backend worker (`opencode run` + Nemotron)
- New `backendWorker.ts` for non-blocking utility jobs.
- Default `openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, overridable via `settings.backendModel`; Super fallback; verify real slug once.
- Spawn `opencode run -m <model>` with `shell: false`, prompt via stdin, ANSI strip, `tree-kill` timeout (12s), max concurrency 2.
- Use for title refinement, autocompact fallback, session recaps.
- Expose `backendModel` in SettingsModal.
- `tsc --noEmit`.

## 22. Real models in Composer
- Remove placeholder models (`deepseek/deepseek-chat`, `anthropic/claude-sonnet-4`, `openai/gpt-5`).
- OpenCode models: CLI default, DeepSeek V4.1 Flash Free, Particle-1 free, Nemotron 3 Nano free.
- Include all agents in Composer.
- Remove colored `OC`/`FP`/`CX`/`SH` badges.
- Add cached `GET /api/agents/opencode/models` from `opencode models` (5 min cache).
- Merge live models, pin favorites; show active model next to CLI default or on the Composer button.
- `tsc --noEmit`.

## 23. Collapsible Inspector cards
- `CollapsibleCard` wrapper for Remote control, Context, Git, Connectors.
- Header: rotating Phorosphor `CaretRight`, title, at-a-glance summary, inline actions with `stopPropagation`.
- Collapsed summaries: Live/Offline, `N%`, `branch · count`, `4 / 4`.
- Persist `{remote, context, git, connectors}` in localStorage `hfcode.inspector.sections`.
- `tsc --noEmit`.

## 24. Always-visible multi-agent tab bar
- Always render tab strip above the terminal, even with one session.
- Tabs: `Agent · Session Title`, spinning indicator when running, close button.
- Active/inactive tab styling per spec.
- Move `+` picker immediately after last tab; keep Clear/Esc/Ctrl+C/Restart/Copy pinned right; pid as active-tab tooltip.
- `tsc --noEmit`.

---

## Implementation notes / next actions
- Backend worker, live model endpoint, collapsible inspector, and tab bar were in progress when this log was written.
- Existing verification recipe: `npx tsc --noEmit`, `npx vite build`, relaunch `npx electron .`, daemon health at `http://127.0.0.1:8787/api/health`.
- Never commit credentials; OpenCode config lives outside the repo at `%USERPROFILE%\.config\opencode\opencode.jsonc`.
