# Test plan: scenarios, not just features

The feature tests (`test/e2e/*.spec.ts`) drive every button on a tiny local repo with a fast local
remote. The bugs users actually hit came from **conditions** those tests never create:

| Bug users hit | Condition no test had |
|---|---|
| Daily GitHub sign-in (twice) | time passing (8 h token expiry); git erasing a credential after a 401 |
| Teammate's push never appears | slow remote + a big pack + repeated clicks → 45 parallel downloads |
| Clone "does not come down" | big repo, no progress, quit mid-clone → orphan git processes |
| Push "fails" | stale credential, picked account vs repo owner |
| posix_spawnp / Electron abort / "Object has been destroyed" | app lifecycle: install without scripts, quit with live children, window gone |
| LFS hook erased credentials | a read (viewing a repo) with a hidden side effect |

So every scenario below is a combination of **a user flow × a condition**, and every E2E run checks
**invariants** that would have caught the bugs above even in tests written for something else.

## Invariants (checked after every E2E test, in `fixtures.ts`)

1. No `UNCAUGHT_MAIN`, no renderer page errors (exists).
2. **No git process left behind** after the app quits (orphan fetch/clone).
3. **No parallel remote commands on one repo** at any moment (recorded by the main process in test mode).
4. **Credential store untouched** unless the test signs in/out: no erased or added entries.
5. **No hooks installed, no files written** in the repo by read-only actions (viewing, refreshing).
6. No `tmp_pack_*` garbage left in `.git/objects/pack`.

## Test harness pieces

| Piece | What it simulates |
|---|---|
| `test/e2e/gitServer.ts`: smart-HTTP git server (`git http-backend` behind node `http`) | slow link (bytes/s throttle), hang after N bytes, drop connection, 401/403/404 per user/token, latency |
| `fakeGitHub.ts` + OAuth endpoints (`GITCLIENT_GITHUB_WEB`) | device flow, expiring tokens, refresh/rotation, revoked tokens, org OAuth restriction |
| Clock control (`GITCLIENT_TEST` IPC `test-advance-clock`) | 8 h / days passing without waiting |
| `bigRepo()` helper | many commits/branches/files, binary blobs of tens of MB |
| Process probe (`ps` children of the app pid) | invariants 2 and 3 |

## Scenario catalog

Status: ✅ covered · 🟡 partial · ❌ missing. P1 = would have caught a real bug / likely next one.

### A. Network
| # | Scenario | Pri | Status |
|---|---|---|---|
| A1 | Fetch a big push over a slow link: progress visible, one download, branch appears | P1 | ❌ |
| A2 | Click Fetch, ⌘L and auto-fetch while a fetch runs: one git process | P1 | 🟡 (local remote only) |
| A3 | Pull while auto-fetch runs: pull waits, then succeeds | P1 | ❌ |
| A4 | Remote hangs mid-transfer: UI stays usable, op can be cancelled, no orphan | P1 | ❌ |
| A5 | Offline / DNS failure: readable error, auto-fetch stays quiet, recovers when back | P2 | 🟡 |
| A6 | Push a big commit over a slow link: progress, buttons locked, success toast | P2 | ❌ |
| A7 | Clone a big repo: progress, cancel cleans the folder, retry works | P1 | ❌ |

### B. Accounts & time
| # | Scenario | Pri | Status |
|---|---|---|---|
| B1 | Token expires after 8 h: renewed by refresh token, fetch keeps working, no sign-in | P1 | 🟡 (unit only) |
| B2 | Refresh token rotated twice (two days): still signed in | P1 | 🟡 (unit only) |
| B3 | Refresh rejected / token revoked: account shows signed out, sign-in fixes it | P1 | 🟡 |
| B4 | git erases the credential after a real HTTP 401: restored, next fetch works | P1 | 🟡 (simulated reject) |
| B5 | Two accounts; repo owned by an org only one can read: right account used | P1 | ❌ |
| B6 | Org blocks the OAuth App: diagnosis with the approval link, no credential erased | P2 | 🟡 |
| B7 | Terminal `git push` in the embedded shell uses the same, fresh token | P2 | ❌ |

### C. Lifecycle
| # | Scenario | Pri | Status |
|---|---|---|---|
| C1 | Quit while fetch / clone / push runs: children killed, no orphans | P1 | ❌ |
| C2 | Restart after a half-finished clone: folder detected, clone offered again | P2 | ❌ |
| C3 | 7 tabs open: only the active one auto-fetches; switching tab catches up once | P1 | 🟡 |
| C4 | Machine sleeps for hours (timers jump): one catch-up fetch, token renewed first | P2 | ❌ |
| C5 | Window closed on macOS while ops run, reopened from the dock | P2 | 🟡 |

### D. Repo shapes
| # | Scenario | Pri | Status |
|---|---|---|---|
| D1 | 20k commits, 300 branches: graph loads, scroll and search stay fast | P2 | ❌ |
| D2 | Unity project: thousands of `.meta`, big binaries, LFS pointers | P2 | 🟡 |
| D3 | Mid-merge / mid-rebase / detached HEAD at startup | P2 | 🟡 |
| D4 | `index.lock` held by another process (Unity, IDE): readable error, retry | P2 | ❌ |
| D5 | Editor writes thousands of files (Unity import): watcher does not storm refreshes | P1 | ❌ |

### E. Teammates
| # | Scenario | Pri | Status |
|---|---|---|---|
| E1 | Teammate pushes a new branch: appears after auto-fetch, banner for tracked branch | P1 | 🟡 |
| E2 | Teammate force-pushes my tracked branch: diverged state explained, safe options | P2 | ❌ |
| E3 | Teammate deletes a remote branch I have checked out: prune, upstream gone shown | P2 | ❌ |

## Rules
- A bug report becomes a scenario here first (row + failing test), then the fix.
- New features list which conditions (A–E) they touch and add those rows.
- `npm run check` runs everything; slow-link tests keep data small (a few MB at a throttled rate) so the suite stays under ~2 min.
