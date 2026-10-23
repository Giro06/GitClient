# GitClient vs GitKraken Desktop

Source: GitKraken Desktop help-center topic list and feature pages (October 2026).
✅ = done · 🟡 = partial · ❌ = missing. Priority: P1 next, P2 after, P3 maybe never.

## Already covered

| Area | GitKraken | GitClient |
|---|---|---|
| Commit graph, branch/tag pills, WIP row | ✅ | ✅ pinned trunk lane, name-stable colors, ghost labels for deleted branches, branch focus on hover |
| Open / clone / init, repo tabs | ✅ | ✅ + clone from GitHub account list |
| Stage / unstage / discard: file, hunk, line | ✅ | ✅ |
| Commit, amend | ✅ | ✅ + `claude -p` commit messages |
| Branch create / checkout / rename / delete, drag & drop merge/rebase | ✅ | ✅ |
| Push / pull / fetch, force-with-lease, set upstream | ✅ | ✅ + friendly errors with one-click fixes |
| Cherry-pick, revert, reset soft/mixed/hard | ✅ | ✅ |
| Stash push / apply / pop / drop | ✅ | ✅ |
| Tags create / push / delete | ✅ | ✅ |
| Merge conflict tool | ✅ | ✅ A/B line picks + Claude per block / whole file |
| Integrated terminal | ✅ | ✅ + Claude Code tab and bridge |
| Profiles / multiple accounts | ✅ (paid) | ✅ per-repo identity, credentials, SSH key, GitHub sign-in, org diagnosis |
| Commit search | ✅ message/author/file/code | ✅ message/author/sha, file path (glob), code change (`-S`) |

## Missing

| # | Feature | GitKraken | Priority | Notes |
|---|---|---|---|---|
| 1 | ✅ Undo / redo git actions | ✅ | done | reflog-based: commit, amend, reset, checkout, branch delete, discard |
| 2 | Interactive rebase (reorder, squash, fixup, reword, drop) | ✅ | done | also "squash selected commits", "reword older commit" |
| 3 | ✅ File history + blame | ✅ | done | from file rows and diff header; Claude "why is this line here" |
| 4 | Command palette + keyboard shortcuts | ✅ | done | ⌘P actions, ⌘⇧P repos/branches |
| 5 | Diff: side-by-side, syntax highlight, word-level changes, ignore whitespace | ✅ | done | biggest readability gap after the graph |
| 6 | ✅ Pull requests (GitHub): list, create, checkout, open | ✅ | done | uses the signed-in account's token |
| 7 | ✅ Search by file path and code change (`-S`), filter authors / hide merges | ✅ | done | |
| 8 | Hide / solo branches, show only current branch, hide remotes | ✅ | done | persistent version of hover focus |
| 9 | Compare two commits / branch vs branch | ✅ | done | multi-select in graph |
| 10 | ✅ Git LFS: status, locks, pointer files | ✅ | done | read-only `.gitattributes` parse, never installs hooks |
| 11 | ✅ Image diff | ✅ | done | side-by-side / swipe / onion |
| 12 | ✅ Worktrees | ✅ | done | add with Claude Code, open, remove |
| 13 | ✅ Auto-fetch on interval | ✅ | done | |
| 14 | Remotes: add / remove / rename / fork upstream | ✅ | done | |
| 15 | ✅ Activity log (commands run, output) | ✅ | done | terminal panel tab |
| 16 | Submodules | ✅ | P3 | |
| 17 | Commit signing (GPG/SSH) | ✅ | P3 | git already signs if configured |
| 18 | Gitflow | ✅ | P3 | |
| 19 | Issue trackers (Jira, Trello, GitHub Issues), Launchpad, Workspaces | ✅ | P3 | |
| 20 | ✅ Themes (light), density | ✅ | done | dark/light/system |
| 21 | GitLab / Bitbucket / Azure sign-in | ✅ | P3 | HTTPS + credential helper already works |
