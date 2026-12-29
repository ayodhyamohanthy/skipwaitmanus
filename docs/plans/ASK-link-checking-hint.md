# ASK-link-checking-hint: the /ask job-link field says "Pick the company for this link…" while its preview is still loading

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-17100.md) · `agent/queue/ask-link-checking-hint` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/ask`, while SkipWait is reading a pasted or followed job link, the line under "Job link" tells the seeker to leave the page, search the company by name on Find, pick it there and paste the link again — for 0.3–1.8 s on a cold load and ~1.2 s after pasting a hosted board link. Then it flips to the real answer ("Matches MongoDB’s careers site", "From the posting: Software Engineer at Cloudflare"). `/start` shows a neutral "Checking the link…" for the same wait; `/ask` should too.

## Evidence (29 Dec 2026; origin/main `6db061d697`; live https://skipwait.me web `afadb20a86` / API `354040c90f`, signed out, Playwright 390x844; code read)

- **The rule.** D-437 (10/10 precheck: loading, empty and error states), D-153 (say plainly what works today), D-434 (no confusing state in a journey). The same preview is already handled this way on `/start`: `client/src/pages/goal/start/GoalStart.tsx:230` renders `{previewing ? <p className="mt-3 text-g-meta text-g-ink-3">Checking the link…</p> : null}` while the preview request is in flight, then "Company identified: MongoDB · Software Engineer 3, Enterprise Advanced".
- **The pending flag exists and is discarded.** `client/src/pages/explore/jobLinkPrefill.ts:180` `export type JobLinkPreviewState = { preview: JobLinkPreview | null; pending: boolean };`; `:187-204` `useJobLinkPreview` returns `pending: current === null` (`:203`) — true until the debounced preview settles (`:117` `DEBOUNCE_MS = 450`; `:118` `REQUEST_TIMEOUT_MS = 8000`). `client/src/pages/explore/useAskComposer.tsx:707-709`:
  `const previewState = useJobLinkPreview(url, { enabled: jobLinkPrefillEnabled() });`
  `const jobLinkPreview = previewState.preview;`
  `const hint = … : linkHint(url, linkCompany, linkTouched || attempted, jobLinkPreview);`
  — `previewState.pending` is never read.
- **`linkHint` has no pending branch.** `client/src/pages/explore/findModel.ts:85-93`: with `company === null`, it returns `{ tone: "error", text: UNREADABLE_JOB_LINK_HINT }` for a forbidden host, else `{ tone: "muted", text: UNLISTED_COMPANY_HINT }` (`:71` "Pick the company for this link. If it isn’t listed yet, search its name on Find, pick it there, then paste the link here.").
- **Why `company` is null while loading.** `client/src/pages/Ask.tsx:72` `const directory = useCompanyDirectory();` (`client/src/lib/companyDirectory.ts:73-75`), `:81` `directoryCompany = slugCompany ?? urlCompany`, `:83` `useAskComposer(directoryCompany)`, `:89-107` derives `urlCompany` from `directory.data.companies` plus a safe preview. Until `GET /api/companies` and `POST /api/job-link/preview` answer, `directoryCompany` is null → `linkCompany` null (`useAskComposer.tsx:639`) → the unlisted sentence renders (`Ask.tsx:255`; the shared `AskDrawer.tsx:327` renders the same `props.hint`).
- **Live measurements, 390x844, signed out.**
  - Cold `/ask?jobUrl=https%3A%2F%2Fwww.mongodb.com%2Fcareers%2Fjob%2F%3Fgh_jid%3D8358109`: the unlisted sentence visible in a 324x60 box at x33 y457 from 3,502 ms to 3,802 ms after navigation (300 ms; 2,975→3,283 ms and 2,726→4,505 ms in other runs), then "Matches MongoDB’s careers site"; preview request ~2.8–3.1 s, answer ~3.6–3.8 s; `/api/companies` in flight in the same window (traced run: request 3.48 s, answer 3.80 s).
  - Cold `/ask?jobUrl=https%3A%2F%2Fboards.greenhouse.io%2Fcloudflare%2Fjobs%2F8212060%3Fgh_jid%3D8212060`: unlisted sentence visible 3,191→4,258 ms (1,067 ms; other runs 2,418→3,360, 2,662→4,687, 3,985→5,770 ms), then "From the posting: Software Engineer at Cloudflare".
  - Cold `/ask?jobUrl=https%3A%2F%2Fstripe.com%2Fjobs%2Fsearch%3Fgh_jid%3D8185012`: unlisted sentence visible 2,499→4,266 ms in one run (2,348→2,602 ms in another), then "Matches Stripe’s careers site".
  - Pasting `https://boards.greenhouse.io/cloudflare/jobs/8212060?gh_jid=8212060` into the loaded `/ask` Job link field (placeholder "Paste the job posting link…"): unlisted sentence from ~0.2 s to 1,184 ms after the input (1,151 ms visible), then the posting line; the preview debounce alone is 450 ms.
  - `/start?jobUrl=<same mongodb link>`: "Checking the link…" at 0.6–0.9 s, "Company identified: MongoDB · Software Engineer 3, …" from 1.2 s — the sibling pattern.
- **Not covered** (29 Dec 2026, origin/main `6db061d697`; rows, decisions and open pull requests checked): `ASK-jobs-list-known-employer` (D-9675), `ASK-preview-permitted-board-redirect` (D-1359), `ASK-link-typed-words` (D-1230), `ASK-fresh-link-wins` (D-1146), `ASK-unresolved-link-company` (D-1359), `ASK-careers-page-role-title`, `ASK-role-title-slogan`, `ASK-touch-targets` (D-1193), `ASK-usable-while-signin` (D-1181), `START-*` rows (D-754, D-1308, D-1328), open PR #4162 (the `UNLISTED_COMPANY_HINT` wording) and #4976 (`ask.test.tsx`) concern other behaviour; no row, packet, decision or open pull request names this pending state.

## What to build (`owns`)

`client/src/pages/explore/findModel.ts`, `client/src/pages/explore/useAskComposer.tsx`, `client/src/pages/Ask.tsx`, `client/src/pages/explore/findModel.test.ts`, `client/src/pages/ask.test.tsx`, this packet and its row file.

- **`findModel.ts`.** Export `CHECKING_JOB_LINK_HINT = "Checking the link…"` (the words `/start` already shows, `GoalStart.tsx:230`) and add an optional trailing `pending = false` argument to `linkHint(url, company, touched, preview?, pending?)`. When the link is valid, `company === null`, `!isUnreadableJobLink(trimmed, null)` and `pending` is true, return `{ tone: "muted", text: CHECKING_JOB_LINK_HINT }` instead of `UNLISTED_COMPANY_HINT`. Every other branch stays byte-identical: empty/invalid URL (`null`/`TARGET_ROLE_URL_ERROR`), unreadable-host error (`UNREADABLE_JOB_LINK_HINT`, even while pending), unlisted after settle, jobs-list `null`, mismatch error, board check line and the `Matches …` pass line.
- **`useAskComposer.tsx`.** Extend the options with `companyLookupPending?: boolean` (default false) and call `linkHint(url, linkCompany, linkTouched || attempted, jobLinkPreview, previewState.pending || options?.companyLookupPending === true)` at `:709`. Keep the existing `discoveryPick` branch ahead of it unchanged, and change nothing else: `linkOk`, `missing`, `blocked`, `jobLinkBlocked`, `quoteState`/price line and the `hint.tone === "error"` paths stay as they are (the pending line is `muted`, so Send is never blocked by it).
- **`Ask.tsx`.** At `:83`, pass `{ companyLookupPending: directory.isPending }` to `useAskComposer(directoryCompany, …)` so a cold `/ask?jobUrl=` load stays on "Checking the link…" until the directory has answered and the preview (or the direct host match) has settled.
- **Red-first tests.**
  - `client/src/pages/explore/findModel.test.ts`: `linkHint("https://boards.greenhouse.io/acme/jobs/1", null, false, null, true)` equals `{ tone: "muted", text: CHECKING_JOB_LINK_HINT }` and not `UNLISTED_COMPANY_HINT`; the same call with `pending` false (or omitted) returns `UNLISTED_COMPANY_HINT`; a forbidden host (`https://www.linkedin.com/jobs/view/1234567890/`) still returns `UNREADABLE_JOB_LINK_HINT` while pending; a company-known URL keeps its `Matches …` pass line whatever the flag; an empty/invalid link stays `null`.
  - `client/src/pages/ask.test.tsx`: with a deferred `/api/job-link/preview` response (and/or a deferred `GET /api/companies`) and a hosted board link in the Job link field, the field renders `Checking the link…` and not the unlisted sentence while pending; once the lookups settle with no company for the link, `UNLISTED_COMPANY_HINT` renders; a resolved preview naming the company renders the posting line as today.
  - Each fails before and passes after; existing tests in both files stay green.
- **Not in scope:** no other copy change, no preview-route or `/start` change, no new API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the field says "Checking the link…" only while a lookup is actually pending; it never claims a match before the preview or directory answers, and never tells the seeker to leave `/ask` while their link is still being read.
- **Any entry path and device:** cold `/ask?jobUrl=` (landing bar, `/start` Continue, `/jobs` detail "Request a referral", a pasted link on a loaded `/ask`), signed out and signed in, 320/360/390 and 1280; unreadable hosts and invalid links keep their error inline.
- **Accessibility and phone rules:** the line is existing muted hint text inside the field's described-by area; no new control, no layout change, no horizontal overflow at 320/360/390.
- **Empty, error, offline:** no preview answer (failed request/timeout) settles to today's unlisted sentence or `jobLinkLine` fallback; a pending state never becomes an error and never blocks Send.

## Acceptance

- Red-first tests in `client/src/pages/explore/findModel.test.ts` and `client/src/pages/ask.test.tsx` fail before and pass after; those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused vitest on the two files, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844 signed out: cold `/ask?jobUrl=https%3A%2F%2Fwww.mongodb.com%2Fcareers%2Fjob%2F%3Fgh_jid%3D8358109` and `…boards.greenhouse.io%2Fcloudflare%2Fjobs%2F8212060%3Fgh_jid%3D8212060` show "Checking the link…" (never the unlisted sentence) until the resolved line appears; pasting the board link into a loaded `/ask` shows "Checking the link…" during the debounce+request and then the posting line; a company-less resolved no-match still ends on the unlisted sentence; overflow 0.
- No other copy, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `6db061d697`: `client/src/pages/explore/findModel.ts:71,84-93`; `client/src/pages/explore/useAskComposer.tsx:639,707-709`; `client/src/pages/explore/jobLinkPrefill.ts:117-118,180,187-204`; `client/src/pages/Ask.tsx:72,81,83,89-107,255`; `client/src/pages/explore/AskDrawer.tsx:327`; `client/src/pages/goal/start/GoalStart.tsx:230`; `client/src/lib/companyDirectory.ts:73-75`.
- Live https://skipwait.me (web `afadb20a86` / API `354040c90f`) at 390x844, Playwright signed out: the measurements in Evidence above; the cited client files are identical between that web build and origin/main `6db061d697`.
- Related rows and decisions: D-17100, D-437, D-153, D-434, D-200, D-085, D-515, D-9675, D-1359, D-1193, D-1368.

## Status

- ASK-link-checking-hint: in progress — DeepSeek V4.1 Flash · 5b2a — 2026-12-29 — branch agent/queue/ask-link-checking-hint.
