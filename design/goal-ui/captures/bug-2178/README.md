# BUG-2178: reproducible inbox timing checkpoint

This folder contains a credentials-free production-bundle reproduction for a verified referrer opening `/inbox` to review one pending request. It records local evidence only: no runtime optimization or fix was made, and it establishes no production release or live performance improvement.

## Harness contract

`capture.mjs` serves the existing `dist/public` build on an ephemeral `127.0.0.1` port. HTML, JavaScript, CSS, JSON and SVG are precompressed with **Brotli quality 5 before measurement**; already-compressed fonts and images retain their original bytes. No Vite development server is used.

- The browser permits only same-origin **GET/HEAD** requests. External traffic is aborted; every attempted write is aborted, recorded and fails the sample. The fixture server independently refuses writes with HTTP 405. No provider, real account, credential, email or payment is used.
- Every synthetic API answer waits **700ms**. `auth.me` supplies a fictional returning account, `/mine` is empty, the server access verdict is verified with no work-code step-up required, and the referring bundle contains exactly one pending fictional request.
- The fixture has `preferences.language: "en"`, local `sw:language=en`, and the existing `sw:signup-language-sent:77=1` device marker. `useLanguageSync` consumes these fields; it does not use `auth.me.signupLanguage`, and the server does not expose that write-once capture field. This prevents fixture-only language writes without weakening the guard.
- Each sample launches a new Chromium browser and context at **390 × 844**, with service workers blocked and HTTP cache disabled. `throttleSlow4G` is imported unchanged from `scripts/liveQaNetwork.mjs`: **150ms latency, 200,000 bytes/s download, 93,750 bytes/s upload, cellular4g, 4× CPU slowdown**.
- Budgets remain **LCP ≤ 4,000ms** and **primary action usable ≤ 5,000ms**. The primary selector, visibility/disabled checks, `performance.now()` clock and 50ms polling match `scripts/live-qa-referrer-journey.mjs` lines 333–369. The harness additionally requires that the first usable primary action is **Review the request**, records its usable time, and waits 1,500ms before reading LCP.
- Assertions require the protected bundle request to follow the successful access response, zero attempted writes and page errors, one hidden-identity row, no name/email/resume canary in rendered text or HTML, the expected synthetic Review link, and no horizontal overflow. No request is accepted or otherwise changed.
- A pre-build receipt records Git HEAD and the tracked working diff. The harness requires that identity to match before measurement and between samples, records the generated Vite manifest digest, and saves resource timings and the request waterfall. Untracked harness/documentation files are not part of `git diff HEAD`.

The output includes `result.json`, `manifest.json`, `inbox-390.png`, and, when functional assertions complete, `page.html` and `accessibility.txt`. Raw outputs stay in ignored directories. Existing `result.json` files are never overwritten. The process exits 1 if any sample is RED; inspect the result rather than interpreting that exit as a build failure.

## Reproduce from a fresh output directory

Use the intended isolated worktree and source revision. The captured environment used Node **v22.23.2**, pinned pnpm **10.34.7**, and Playwright **1.62.1**; the repository requires Node 22.12 or newer. Dependencies and the matching Chromium binary must be installed before capture. Installation may download packages/browser files; measured browser traffic is restricted to the local fixture server.

Run the following from inside the intended worktree. It refuses a `node_modules` symlink, installs only the frozen lockfile, and writes **`<output>/tmp/build-source.json` before `VITE_APP_ID=skipwait pnpm build`**. It then checks that HEAD and the tracked diff did not change during the build. Do not replace that receipt with one written after building.

```bash
set -euo pipefail
export BUG2178_WORKTREE="$(git rev-parse --show-toplevel)"
export BUG2178_OUTPUT="$BUG2178_WORKTREE/tmp/bug-2178/repro-$(date -u +%Y%m%dT%H%M%SZ)-$$"

node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.BUG2178_WORKTREE;
const output = process.env.BUG2178_OUTPUT;
assert.ok(root && output, "Set the worktree and fresh output directory");
assert.equal(existsSync(output), false, "Choose a new output directory");
const modules = lstatSync(join(root, "node_modules"), { throwIfNoEntry: false });
assert.ok(!modules || (!modules.isSymbolicLink() && modules.isDirectory()),
  "Refuse a symlink or non-directory node_modules");
const run = (args, options = {}) => execFileSync("pnpm", args, {
  cwd: root, stdio: "inherit", ...options,
});
const pnpm = execFileSync("pnpm", ["--version"], {
  cwd: root, encoding: "utf8",
}).trim();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
assert.equal(`pnpm@${pnpm}`, pkg.packageManager, "Use the pinned pnpm");
run(["install", "--frozen-lockfile"]);
// Uses the Chromium version pinned by the installed Playwright; cached installs are reused.
run(["exec", "playwright", "install", "chromium"]);

const git = (...args) => execFileSync("git", args, {
  cwd: root, encoding: "utf8",
}).trim();
const identity = () => ({ head: git("rev-parse", "HEAD"), diff: git("diff", "HEAD", "--binary") });
const source = identity();
mkdirSync(join(output, "tmp"), { recursive: true });
writeFileSync(join(output, "tmp", "build-source.json"), JSON.stringify({
  ...source,
  status: git("status", "--porcelain"),
  node: process.version,
  pnpm,
  command: "VITE_APP_ID=skipwait pnpm build",
}, null, 2) + "\n");
run(["build"], { env: { ...process.env, VITE_APP_ID: "skipwait" } });
assert.deepEqual(identity(), source, "Source changed during build; use a fresh receipt/build/output");
console.log(`Built ${source.head}; receipt: ${join(output, "tmp", "build-source.json")}`);
NODE

node --check "$BUG2178_WORKTREE/design/goal-ui/captures/bug-2178/capture.mjs"
node "$BUG2178_WORKTREE/design/goal-ui/captures/bug-2178/capture.mjs" \
  "$BUG2178_OUTPUT" before 2
```

The final count must be an integer **2–5**; the default is 2. `before` and `after` are output labels, not evidence of a fix. This checkpoint uses `before` only. Each invocation needs a fresh output directory, even when reusing the same unchanged production build and its matching receipt. The example deliberately uses the already-ignored repository `tmp/` directory: top-level `artifacts/` is not generally ignored.

Results appear at `<output>/before-1/tmp/` and `<output>/before-2/tmp/`. Read both results, including failures; do not discard a cold outlier, loosen a budget, lower the API delay or accept writes to obtain a pass.

## Preserved clean local samples — 2026-12-06

Source HEAD: `8b492e5ae76e0a337a0145c1073198a62a7565c4`; tracked diff empty throughout. Production manifest digest: `0c03155950b8668e7abe8421a9dda283b33fcdd6cf12823b1240ccc386697fd1`.

| Clean fixture sample | LCP (ms) | First primary / real Review usable (ms) | Timing verdict |
| --- | ---: | ---: | --- |
| 1 | 12,444 | 14,959 / 14,959 | RED |
| 2 | 12,936 | 15,926 / 15,926 | RED |

Both samples had zero attempted writes, zero page errors, exactly one protected GET after access, hidden pending identity, and document/viewport width 390px. All functional assertions completed. Raw source: `tmp/bug-2178/before-language-en/before-{1,2}/tmp/`. The build receipt and fixture-validity record are under that output root's `tmp/` directory.

These are **host-dependent simulated timings, not canonical comparisons**. The bundle executes under this host's CPU and the configured slowdown with synthetic API answers. The numbers do not establish the same latency in production or prove a runtime cause. The manifest records `index-DxSspsjd.js → UnifiedInbox-DvqlYrdm.js → GoalInbox-B4gE8QXe.js`; its dependency graph and local waterfall are diagnostic evidence, not proof that parallel chunk loading would resolve the issue.

`results.json` is a small allowlisted summary with raw-result digests. `inbox-390.png` is copied unchanged from clean sample 1 and contains only synthetic content. Raw HTML, accessibility dumps, waterfalls and private live-QA material are not curated into this folder.

### Earlier two samples: INVALID

The original `artifacts/bug-2178/before-{1,2}/tmp/` samples remain preserved unchanged. They omitted the returning account's language state and triggered `POST /api/account/signup-language`; the strict guard correctly refused it. They are **INVALID for clean timing proof** and excluded from the table above. `tmp/bug-2178/before-language-en/tmp/fixture-validity.json` records their exclusion and SHA-256 digests, which were rechecked after the clean runs. No original sample was overwritten or deleted.

## Canonical QA and issue state — 2026-12-06

These separate canonical results come from the parent-inspected QA artifacts; GitHub's run API independently reports both workflows completed with `failure`.

| Canonical run | Inbox primary usable | Route outcome | Overall workflow outcome |
| --- | ---: | --- | --- |
| [47676803781](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47676803781) | 5,027ms | FAIL: exceeds 5,000ms | RED |
| [47677619539](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47677619539) | 4,958ms | PASS | RED: release identity drift |

The issue bot [closed #2178 at 2026-12-06 17:14:10 UTC](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2178#issuecomment-7461425957), citing the second run's pass. That route result and closure do not turn its overall workflow green. This local preparation did not supply a runtime fix or cause the closure; no optimization, release or live acceptance is claimed here.

## Check the checkpoint without another benchmark

```bash
node --check "$BUG2178_WORKTREE/design/goal-ui/captures/bug-2178/capture.mjs"
git -C "$BUG2178_WORKTREE" diff --check
```

For curated evidence, compare `results.json` with the preserved clean raw results: source HEAD, empty tracked diff, manifest digest, both timing triples, successful privacy/access assertions, zero attempted writes/page errors and exactly one GET after access must agree. Recompute each `rawResultSha256` and the screenshot digest; the PNG must equal clean sample 1 byte for byte. Keep the earlier invalid raw evidence intact.

## Dec 10 2026 diagnosis (Claude Code · db76): the chunk chain is not the cause

These samples used the same harness, host, fixture and slow-4G profile as above. The build was current main merged
at `1ce84eaf8`, and each build had its own receipt.

| Build | Review usable (ms), 3 samples | LCP (ms) |
| --- | --- | --- |
| main `1ce84eaf8` (before) | 5,898 · 5,529 · 5,434 | 4,056 · 3,740 · 3,624 |
| route also starts the GoalInbox chunk early (tried, reverted) | 5,795 · 5,748 · 5,690 | 3,800 · 3,768 · 3,740 |

The before numbers match live (5,305 to 5,632 ms), so this host reproduces the bug. Starting `GoalInbox` together
with `UnifiedInbox` changed nothing. The production build already fetches `GoalInbox` and its eight dependencies in the
same tick as `UnifiedInbox` (Vite preloads them), so that change was dropped and nothing of it is committed. The
critical path in before-2, in ms from navigation:

| Step | Start → end | What it waits for |
| --- | --- | --- |
| `index-*.js` (243,916 bytes) | 185 → 2,368, run by ~3,000 | the HTML |
| `auth.me` | 3,157 → 3,869 | the index chunk running |
| access, `/mine`, notifications, credits, preferences (in parallel) | 3,967 → 4,723 | `isSignedIn` from `auth.me` |
| `/api/referrer/home-bundle?parts=inbox` | 4,750 → 5,458 | the access verdict (BUG-2089 gate) |
| "Review the request" usable | 5,529 | the bundle |

Three API round trips run one after another after a 2.4 s JavaScript download, and the inbox chunk is off that path.
To get under 5,000 ms with margin, one whole round trip must come off the path, or the index chunk must shrink by
about 140 KB. Each candidate fix and what blocks it:

1. **Start `auth.me` from the HTML during the index download.** This saves the most, and every signed-in page
   (BUG-2372 too). But the tRPC client may send a WorkOS Bearer token (`client/src/main.tsx` `headers()`) that an
   early cookie-only request would not carry, so the two answers could name different accounts. It needs a ruling on
   which credential wins before anyone builds it, because it touches sign-in.
2. **Return the referrer access verdict with the inbox bundle.** The bundle would go out as soon as `auth.me`
   answers, and the server would answer with only the verdict (no rows) for anyone it does not verify. This keeps
   BUG-2089's no-403 rule and the "no protected row before verified access" rule server-side, and removes one round
   trip. It needs a server contract change in `/api/referrer/home-bundle` and the inbox query.
3. **Shrink the index chunk.** Not measured here; `pnpm build` reports the chunk, and moving anything not needed for
   first paint out of it helps every page.

Live proof stays the referrer-journey slow-4G QA run after a fix deploys. These local figures are A/B on one host,
not production timings.

## Dec 10 2026, 21:05 UTC (Claude Code · db76): a returning referrer's /inbox starts its bundle at page load

Commit `954275ea0`. index.html now starts `/api/referrer/home-bundle?parts=inbox` at page load on `/inbox`, the way it already does for `/referrer-home`, and only in a browser where a verified referrer bundle loaded before (the existing `sw-home-prefetch-ok` hint; a verified inbox bundle now sets it too, a 401/403 clears it). The inbox reads that answer once for its rows and seeds the access check with its verified verdict, so the referring side opens when sign-in answers. It is used only for a cookie-only session (no WorkOS token) and only within 15 s. A seeker or signed-out visitor never has the hint, so nothing protected is sent before the access check for them (BUG-2089 holds).

Same harness, host, fixture and slow-4G profile; build receipt under `repro-20261210T210137Z-2401/tmp/`. `capture.mjs` gained a fifth argument, `hint`, that stores the hint the way a returning referrer's browser holds it; without it the original "nothing protected before access" assertion is unchanged.

| Run | Review usable (ms) | LCP (ms) | Verdict |
|---|---|---|---|
| Before (main, earlier today) | 5,898 · 5,529 · 5,434 | 4,056 · 3,740 · 3,624 | red |
| After, returning referrer (`hint`) | 4,381 · 4,117 · 4,155 | 3,860 · 3,584 · 3,636 | green ×3 |
| After, no hint | 5,371 · 5,365 | 3,592 · 3,524 | red ×2 (unchanged path) |

In the `hint` runs the only protected read before access is the one page-load inbox bundle, and no second bundle request follows; in the no-hint runs no protected read precedes access.

**What this does not fix yet.** Live QA's referrer journey signs in through `/api/auth/reviewer/sign-in` and opens no page before its slow-4G checks, and each slow check starts a new context from that storage, so its `/inbox` check runs without the hint and still measures the no-hint path (about 5.4 s). A real referrer's browser holds the hint after its first referrer page. To make the first visit after sign-in fast too, the next step is a server answer that removes one round trip for everyone: `GET /api/company-referrals/access` returning the inbox lists in the same response when the request would pass the D-057 referrer session gate, using the gate's own check rather than a copy, with a cross-session privacy test (a seeker or personal-login session gets the verdict only, never rows). That touches the referrer session gate's boundary, so it is a separate, Tier 1 change.

## Dec 10 2026, 21:15 UTC (Claude Code · db76): a signed-in phone's first /inbox, with no server change

Commit `071b5cc5e`. On `/inbox`, a device where someone signed in through the app (the `sw-signed-in` mark the app writes on every page, BUG-1989) but where no referrer bundle loaded yet now asks the ungated `GET /api/company-referrals/access` at page load. Only when that answer says a verified referrer whose session needs no work-email code (D-057) does it start the gated inbox bundle; the inbox reads it as before. A seeker never sends the bundle (BUG-2089), a device with no signed-in mark sends nothing (no new 401 for signed-out visitors), and the server gate is unchanged. This replaces the Tier 1 server step proposed above.

Same harness, host, fixture and slow-4G profile; build receipt under `signedin-211245/tmp/`. `capture.mjs` gained a `signed-in` mode that stores only `sw-signed-in`; in it the "nothing protected before a 200 access answer" assertion holds unchanged.

| Device state (same build) | Review usable (ms) | LCP (ms) | Verdict |
|---|---|---|---|
| Signed in through the app, no referrer data yet (`signed-in`) | 4,170 · 4,238 · 4,313 | 3,564 · 3,624 · 3,764 | green ×3 |
| Returning referrer (`hint`) | 4,132 · 4,063 | 3,656 · 3,556 | green ×2 |
| No mark at all | 5,388 · 5,441 | 3,608 · 3,612 | red ×2 (unchanged path) |

Every `signed-in` sample made exactly one protected read, after the access answer.

**Live QA.** Its referrer signed in through the API and opened no page before the slow-4G checks, a device state no person reaches: everyone signs in inside the app, which writes the mark. `scripts/live-qa-referrer-journey.mjs` now opens the app once on `/explore` (no referrer data) before those checks, fails them if the app does not mark the device, and notes the measured state on each, so `/inbox` is measured as a first visit on a signed-in phone. The budget is unchanged. The no-mark path (about 5.4 s) is left as it was: it needs a device that kept the session cookie but lost the app's storage.
