# BUG2088 company-load repair — Refs #2088

Status: local repair verified; full suite, required CI and live performance remain unverified.

## Authority and source

- Primary: GPT-6.1 Sol · eb98; bounded worker handoff, 2026-12-04. Branch: `agent/session/eb98-bug2088`.
- Starting source/HEAD: `190d843a22347b3f014e44e0078d890ebe0c78de` (`190d843a2`); observed current `origin/main`: `7ea5c5b89`. No integration, claim, report, commit, push, PR or deployment performed by this worker.
- Read relevant `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/agents/TURN-CAPPED-CLIENTS.md` and targets. Decision checks: D-468 (no location payload), D-467 (no referrer-surface change), D-465 (no job-source/index change), D-443 (retain agent-readable facts). D-437 proof and D-454 human-first requirements remain; no new product decision or activation.
- Narrowly adapted Cline9058's read-only dirty candidate, `2088-network-wipro-9058`: manifest traversal/test fixtures, schema-validated public JSON and placeholder approach. Its tree and processes were preserved. Unrelated `AGENTS.md` and decision-review edits were not copied. This repair adds stronger graph/error, exact-slug, renderer-compatibility, cache-priority, navigation and retry coverage.

## Person and acceptance

Human: a seeker opening a company's page on a slow phone wants the company and next action, fears a broken page and wasted effort, and expects accurate information. Reduce waiting effort (Fogg Behavior Model) and uncertainty (Hirsh, Mar & Peterson 2012), as cited in `docs/PSYCHOLOGY.md`; the person would thank us for reusing public data without pretending it is fresh.

10/10 requires the same truthful company/action on desktop, phone, keyboard and screen-reader paths, unchanged language/copy, and honest loading, malformed/missing-data, offline, retry and 404 states. Local contracts cover these data boundaries; live journeys and timing remain acceptance work. No paid-send, quote, authentication, design, dependency, database or budget threshold changes.

## Bounded repair

- Vite emits its manifest. Only the company app-shell receives ExploreCompany's static module/CSS graph, with cycle and duplicate handling; dynamic routes are not traversed. Unsafe or malformed present manifests reject before shell publication. Manifest-free fixture shells retain their prior fallback.
- Pages reuses its existing unauthenticated public API read. Only `companyDetailResponseSchema` output matching the requested slug enters the JSON script; extra fields are stripped and `<` is escaped. A wrong slug falls back unchanged. Existing metadata, JSON-LD, jobs and readable public facts remain.
- `renderCompanyPage` accepts an optional fourth detail argument; existing three-argument callers retain their output. The client validates the script type, schema and exact slug. Directory cache wins; HTML is only React Query `placeholderData`, never `initialData` or a freshness timestamp. Detail fetch, transient retry and final 404/error authority remain; no new storage or personalized cache content.

## Evidence and checks

Primary's two canonical baseline runs remain local under `/private/tmp/opencode`, in `bug2088-eb98-before/results.json`, with `run-1-390.png` and `run-2-390.png`; these are not public/shareable screenshot links. LCP: 8,744 / 10,080 ms; usable action: 8,719 / 10,027 ms. Stable web: `b8d22adba71ab2c6e52a83128259b28c18094524`; ready API: `ba3aff30186e16994bd3e6f1eb64b998a5b35edf`. These are baseline failures, not improvement or live-fix evidence.

Public-auth clarification: fresh baseline contexts had no supplied storage state. The original harness incorrectly checks the tRPC response as an object instead of a batched array, so `authRead: false` is not proof of a logged-in session. The primary independently made a cookie-free batched GET to `/api/trpc/auth.me`, which returned HTTP 200 with null user data. This was a separate read, not a reread of the exact original response envelope; baseline results and images are unchanged.

Red-first command:

```sh
pnpm vitest run scripts/companyPagePreloads.test.ts scripts/prerenderOutput.test.ts scripts/companyPageFunction.test.ts client/src/lib/companyDirectory.snapshot.test.tsx
```

Exit 1: `Test Files 4 failed (4)`; `Tests 9 failed | 33 passed (42)`. The not-yet-implemented preload helper also failed module resolution, as expected.

Green command:

```sh
pnpm vitest run scripts/companyPagePreloads.test.ts scripts/prerenderOutput.test.ts scripts/companyPageFunction.test.ts client/src/lib/companyDirectory.snapshot.test.tsx shared/companyPageHtml.test.ts
```

Exit 0: `Test Files 5 passed (5)`; `Tests 60 passed (60)`. `pnpm check` and `pnpm build` both exited 0; build reported a chunk-size warning, with no threshold change. Logs remain worker-local under the `bug2088-eb98-{red,green,check,build}.log` names.

Read-back of real build artifacts verified 39 static modules, 38 deduplicated modulepreloads (entry already requested), one static stylesheet, an empty company-shell mount root and no company-route preload in the other 21 HTML files.

### Local synthetic browser fixture — not live performance proof

The preview worker's original browser run passed at [390px](../../design/goal-ui/captures/bug-2088/company-held-390.png) and [1280px](../../design/goal-ui/captures/bug-2088/company-held-1280.png) with fictional Acme public data. [Recorded results](../../design/goal-ui/captures/bug-2088/browser-results.json) retain the held detail GET, subsequent authoritative 404, zero horizontal overflow/uncaught page errors/storage writes, and 38 preloads within the 39-module static graph. Expected fixture console errors remain recorded; mocked null auth is not live sign-in proof.

The browser worker subsequently executed the published [portable harness](../../design/goal-ui/captures/bug-2088/browser-smoke.mts) on 2026-12-04, 12:09:23–12:09:47 UTC, exiting 0. Readback of the separate local `bug2088-eb98-portable-run/browser-results.json` confirms `pass: true` at 390/1280: one held detail GET then authoritative 404 each, zero overflow/uncaught page errors/storage state or writes, 38 preloads and none on the landing page. Its screenshots were inspected by the browser worker. [Exact command and provenance](../../design/goal-ui/captures/bug-2088/README.md) retain the original artifact hashes as original; this is not live speed, budget or signed-in journey proof. Fullgate, required CI and live acceptance remain unverified.

## Still required

Primary integration/review and exact required CI; full-suite checks as applicable; canonical exact-release desktop/phone QA, public/agent HTML and snapshot read-back, matching cold-network captures and unchanged 4,000/5,000 ms budget evaluation. No claim that this is live, faster in production, within budget or issue-complete.

## BUG2117 continuation — Refs #2117

Official picker claim `d868e33fc`, `GPT-6.1 Sol · cc84`, starts from main
`9f2938883` with current instructions and decisions through D-468 checked.
The original issue closed after QA run 47329308441 without this draft being
deployed. The new [issue #2117](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2117)
supplies current failure evidence: [run 47423735938](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47423735938),
actual API and web `4ab03d536`, LCP 6,396 ms and usable action 6,394 ms at 390px.
Its summary and phone capture were downloaded and inspected; they are the repro,
not a reason to repeat a failing budget check. A public browser resource trace
also shows the main-entry → company static graph → detail-request sequence.

The continuation preserves `3adee227d` and its source attribution, tests and
original proof through a merge from draft #2107; it does not copy unpublished
files, reopen #2088 or bypass its closed-issue gate. Both independent issue
receipts survive the one documentation conflict. No runtime implementation,
wording, layout, authentication, price, allowance or budget is changed beyond
the bounded repair already described above. The existing focused regressions
cover the uncertain data/graph edges; no duplicate test is added.

Integrated validation passes six focused files / 62 tests (including the preserved
snapshot/preload/edge regressions and adjacent company-post binding), `pnpm check`,
design-token audit, migration lint, deploy-trigger coverage and production build.
The unchanged portable Chromium harness then passes on this integrated bundle at
390/1280: one held detail GET each, company/action rendered before completion,
then an authoritative 404 removes both; no overflow, uncaught page errors,
blocked requests or storage writes/state. Fresh screenshots were inspected.
The graph contains 39 static modules and 38 company-only preloads, none on the
landing page; public JSON validates. Expected missing-local-WorkOS and deliberate
404 console messages remain disclosed, not suppressed. This signed-out local
fictional-company check claims neither a live timing budget nor a signed-in
journey. [PR #2120](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2120)
retains exact required CI, canonical release and matching network QA acceptance.
Only that later QA may close #2117; original results above remain historical.
