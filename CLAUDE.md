# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

GitKraken-style visual Git client for macOS + Windows: Electron + React + TypeScript (electron-vite). The repo is public: never commit tokens, personal paths or account data.

## Commands

- `npm run dev` — run the app with hot reload
- `npm run build` — build main/preload/renderer into `out/`
- `npm run typecheck` — `tsc --noEmit` over `src` and `test`
- `npm test` — vitest unit/integration tests; single file: `npx vitest run test/merge.test.ts`; single test: `npx vitest run -t "stages exactly one hunk"`
- `npm run test:e2e` — Playwright drives the real built Electron app (`test/e2e`, builds first); single test: `npx playwright test test/e2e/merge.spec.ts:26`. `npm run test:all` runs both.
- `npm run check` — typecheck + unit + E2E; run before every commit. Every feature or bug fix ships with a unit test and, if it touches the UI, an E2E test that drives the real app.
- `npm run dist:mac` / `npm run dist:win` — electron-builder packages; `npm run install:mac` builds and copies the app to /Applications
- CI (`.github/workflows/ci.yml`) runs typecheck + unit + E2E on macOS **and Windows** on every push. Windows is otherwise untested locally: keep shortcuts `metaKey || ctrlKey`, use `MOD` in E2E, never pass prompt text as a command-line argument (cmd.exe), forward slashes in git config values.
- Headless screenshot for checking UI: `GITCLIENT_SHOT=out.png GITCLIENT_REPO=/path/to/repo npx electron .` (after `npm run build`). Optional `GITCLIENT_JS` runs in the page before capture, `GITCLIENT_JS_WAIT` ms delays it. Renderer console is forwarded to stdout in this mode.

## Architecture

- `src/main/git.ts` — all git reads. Spawns the `git` CLI (args arrays, never a shell string) with `GIT_TERMINAL_PROMPT=0` and `GIT_OPTIONAL_LOCKS=0`; parses `log --date-order` (stash excluded), `for-each-ref`, `status --porcelain=v2 -z`. `snapshot()` is the single read the UI refreshes from.
- `src/main/index.ts` — window, IPC handlers, one fs watcher per open repo (sends `repo-changed` with the repo path), node-pty terminals, headless `claude -p` runs. On macOS it imports the login shell's PATH so `git`/`claude` resolve from a GUI launch. `ensureSpawnHelper()` restores node-pty's `spawn-helper` exec bit (lost when npm skips install scripts → "posix_spawnp failed").
- `src/preload/index.ts` exposes `window.api` (typed by `Api` in `src/shared/types.ts`). Mutations go through the generic `api.git(repo, args)`.
- Renderer (`src/renderer/src`):
  - `App.tsx` — repo tabs (persisted in `prefs.json`, see `prefs.ts`). Every tab's `RepoView` stays mounted while hidden so its terminal/state survive; only the active tab reacts to Claude bridge events.
  - `repo.tsx` — `RepoContext` (snapshot, selection, diff/merge view, `run()` = git + toast + refresh) and `useActions()` with every high-level git action (checkout, merge, rebase, push with upstream/force-with-lease handling, drag-and-drop branch menus...).
  - `graph.ts` — lane layout: sweeps commits top→bottom, each row stores its own segments (top→mid→bottom) so rows render independently in the virtualized `GraphView`. WIP is a pseudo-commit (`WIP`) whose lane is dashed.
  - `diff.ts` — unified-diff parser and `buildPatch()` for hunk/line staging (applied with `git apply --cached [-R] --recount`).
  - `merge.ts` + `components/MergeTool.tsx` — 3-way merge tool parsing conflict markers from the worktree file (diff3 base supported), per-line A/B picks, per-block or whole-file Claude resolution, manual edit; save writes the file and `git add`s it when no markers remain.
  - `profiles.ts` + `components/Profiles.tsx` — work/personal accounts stored in the app's userData (`profiles.json`), applied per repo only via `git config --local` (user.name/email, `credential.username`, `core.sshCommand`, `gitclient.profile`); suggested by matching the remote URL.
  - `bridge.ts` — Claude Code bridge: `sendToClaude(text)` types a prompt into the embedded `claude` terminal (bracketed paste). Headless `claude -p` is used for commit messages and merge resolution.
  - `prefs.ts` — UI state that must survive restarts (tabs, per-repo panels, widths, language) lives in `userData/prefs.json` via the main process, not localStorage (the dev-server origin changes with its port).
  - `i18n.ts` — EN/TR strings; `tr` must have every key of `en` (type-enforced). Use `t('key', params)` for all UI text; switching language reloads the window.
- `src/main/github.ts` — "Sign in with GitHub" via OAuth device flow; the token goes into git's own credential helper (`git credential approve`, keyed by login) so multiple accounts and the terminal share it. Needs a public OAuth App client ID (`src/shared/config.ts` or Accounts dialog → `settings.json`).
- `src/renderer/src/gitErrors.ts` maps raw git stderr to translated messages + one-click fixes (sign in, push -u, pull --rebase, stash); the raw text stays in the toast.
- Tests run against real throwaway repos from `test/helpers.ts` (`tempRepo()`), not mocks. Credential tests isolate git via `GIT_CONFIG_GLOBAL`/`GIT_CONFIG_NOSYSTEM` so the real keychain is never touched.
- E2E (`test/e2e/fixtures.ts`): each test gets a temp repo (`test.use({ seed: { run(r) {...} } })` for pre-launch setup) and an app launched with `GITCLIENT_TEST=1` (main-process errors logged as `UNCAUGHT_MAIN` instead of a dialog; the fixture fails the test on those or on renderer page errors), `GITCLIENT_USER_DATA` (isolated profile) and `GITCLIENT_CLAUDE_BIN` (a fake `claude` that echoes input / prints a fixed `-p` answer).
- Main-process gotchas covered by E2E: node-pty callbacks run from native code and must never throw (a throw aborts Electron), and terminals are drained in `before-quit` before Node tears down; never send to a window without checking it still exists (macOS keeps the app alive after the window closes).
