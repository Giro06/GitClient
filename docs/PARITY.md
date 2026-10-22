# GitKraken parity checklist

Source of truth for "does GitClient do what GitKraken does". Derived from GitKraken Desktop's own UI
strings (context menus, panels, key bindings) on this machine, October 2026. Out of scope on purpose:
paid cloud features (Cloud Patches, Workspaces, Launchpad, Teams), issue trackers, AI "recompose".

Every row is a target. `test/e2e/parity.spec.ts` checks each one in the real app: the action is
offered where GitKraken offers it **and** doing it changes the repo the way GitKraken would.

## Local branch (sidebar and graph pill)

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Checkout {branch} (hidden when already checked out) | ✅ |
| Pull (fast-forward if possible) | ✅ |
| Push / Push {branch} to… | ✅ |
| Set Upstream | ✅ |
| Fast-forward {a} to {b} | ✅ |
| Merge {a} into {b} | ✅ |
| Rebase {a} onto {b} | ✅ |
| Interactive Rebase {a} onto {b} | ✅ |
| Create branch here | ✅ |
| Reset {branch} to this commit (soft / mixed / hard) | ✅ |
| Rename {branch} | ✅ |
| Delete {branch} | ✅ |
| Delete {branch} and origin/{branch} | ✅ |
| Copy branch name | ✅ |
| Hide / Show in the graph · Solo | ✅ |
| Start a pull request (GitHub) | ✅ |

## Remote branch

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Checkout (creates tracking branch) | ✅ |
| Merge / Rebase / Fast-forward | ✅ |
| Delete from remote | ✅ |
| Copy branch name | ✅ |
| Hide / Solo | ✅ |

## Commit (graph row)

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Checkout this commit | ✅ |
| Create branch here · Create tag here · Create annotated tag here | ✅ |
| Cherry pick commit | ✅ |
| Revert commit | ✅ |
| Reset {branch} to this commit (soft / mixed / hard) | ✅ |
| Rebase {branch} onto this commit | ✅ |
| Edit commit message (HEAD = amend, older = reword) | ✅ |
| Squash commit (into its parent) · Drop commit | ✅ |
| Interactive Rebase children of commit | ✅ |
| Compare commit against working directory | ✅ |
| Copy commit sha | ✅ |
| Multi-select: Cherry pick N · Squash N · Drop N · diff between 2 commits | ✅ |

## Stash · Tag · File · Remote

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Apply / Pop / Delete stash · Edit stash message | ✅ |
| Checkout the commit at tag · Push tag · Delete locally · Delete from remote · Copy tag name | ✅ |
| File: History · Blame · Restore file from this commit · Copy file path · Open in file manager | ✅ |
| Remote: Add · Edit · Remove · Fetch | ✅ |

## Work in progress

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Stage / unstage file, hunk, line · Stage all · Unstage all · Discard | ✅ |
| Commit · Amend · Stash with message | ✅ |
| Auto stash before checkout / merge / rebase when local changes are in the way | ✅ |

## Diff view

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Hunk / Inline / Split view | ✅ |
| Ignore whitespace · Word wrap | ✅ |
| Next / Previous change | ✅ |
| Word-level highlight | ✅ |

## Tabs · Panels · Keyboard

| GitKraken | GitClient (⬜ todo · ✅ tested) |
|---|---|
| Close other tabs · Close tabs to the right · Reopen closed tab (⌘⇧T) | ✅ |
| Toggle left panel (⌘J) · details panel (⌘K) · terminal | ✅ |
| ⌘B branch · ⌘L fetch · ⌘F search · ⌘⇧S stage all · ⌘⇧U unstage all · ⌘⇧M commit message · ⌘⏎ commit · ⌘⇧⏎ stage all + commit · ⌘Z / ⌘⇧Z · j / k · Esc | ✅ |
| Command palette (⌘⇧P) · Open repo finder (⌘⇧O) · Keyboard shortcuts (⌘/) | ✅ |
| Zoom in / out / reset | ✅ |
| Graph column settings (show / hide author, date, sha) | ✅ |
