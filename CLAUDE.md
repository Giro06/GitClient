# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

GitKraken-style visual Git client for macOS + Windows: Electron + React + TypeScript (electron-vite). The repo is public: never commit tokens, personal paths or account data.

## Commands

- `npm run dev` — run the app with hot reload
- `npm run build` — build main/preload/renderer into `out/`
- `npm run typecheck` — `tsc --noEmit` over `src` and `test`
- `npm test` — vitest; single file: `npx vitest run test/merge.test.ts`; single test: `npx vitest run -t "stages exactly one hunk"`
- `npm run dist:mac` / `npm run dist:win` — electron-builder packages
- Headless screenshot for checking UI: `GITCLIENT_SHOT=out.png GITCLIENT_REPO=/path/to/repo npx electron .` (after `npm run build`). Optional `GITCLIENT_JS` runs in the page before capture, `GITCLIENT_JS_WAIT` ms delays it. Renderer console is forwarded to stdout in this mode.

## Architecture

- `src/main/git.ts` — all git reads. Spawns the `git` CLI (args arrays, never a shell string) with `GIT_TERMINAL_PROMPT=0` and `GIT_OPTIONAL_LOCKS=0`; parses `log --date-order` (stash excluded), `for-each-ref`, `status --porcelain=v2 -z`. `snapshot()` is the single read the UI refreshes from.
- `src/main/index.ts` — window, IPC handlers, one fs watcher per open repo (sends `repo-changed` with the repo path), node-pty terminals, headless `claude -p` runs. On macOS it imports the login shell's PATH so `git`/`claude` resolve from a GUI launch. `ensureSpawnHelper()` restores node-pty's `spawn-helper` exec bit (lost when npm skips install scripts → "posix_spawnp failed").
- `src/preload/index.ts` exposes `window.api` (typed by `Api` in `src/shared/types.ts`). Mutations go through the generic `api.git(repo, args)`.
- Renderer (`src/renderer/src`):
  - `App.tsx` — repo tabs (persisted in localStorage). Every tab's `RepoView` stays mounted while hidden so its terminal/state survive; only the active tab reacts to Claude bridge events.
  - `repo.tsx` — `RepoContext` (snapshot, selection, diff/merge view, `run()` = git + toast + refresh) and `useActions()` with every high-level git action (checkout, merge, rebase, push with upstream/force-with-lease handling, drag-and-drop branch menus...).
  - `graph.ts` — lane layout: sweeps commits top→bottom, each row stores its own segments (top→mid→bottom) so rows render independently in the virtualized `GraphView`. WIP is a pseudo-commit (`WIP`) whose lane is dashed.
  - `diff.ts` — unified-diff parser and `buildPatch()` for hunk/line staging (applied with `git apply --cached [-R] --recount`).
  - `merge.ts` + `components/MergeTool.tsx` — 3-way merge tool parsing conflict markers from the worktree file (diff3 base supported), per-line A/B picks, per-block or whole-file Claude resolution, manual edit; save writes the file and `git add`s it when no markers remain.
  - `profiles.ts` + `components/Profiles.tsx` — work/personal accounts stored in the app's userData (`profiles.json`), applied per repo only via `git config --local` (user.name/email, `credential.username`, `core.sshCommand`, `gitclient.profile`); suggested by matching the remote URL.
  - `bridge.ts` — Claude Code bridge: `sendToClaude(text)` types a prompt into the embedded `claude` terminal (bracketed paste). Headless `claude -p` is used for commit messages and merge resolution.
  - `i18n.ts` — EN/TR strings; `tr` must have every key of `en` (type-enforced). Use `t('key', params)` for all UI text; switching language reloads the window.
- Tests (`test/`) run against real throwaway repos from `test/helpers.ts` (`tempRepo()`), not mocks.
