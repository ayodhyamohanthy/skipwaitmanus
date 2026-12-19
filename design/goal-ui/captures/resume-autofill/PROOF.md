# Resume autofill release proof (AUTOFILL-release, D-475 / D-497)

Switch: `RESUME_AUTOFILL_ENABLED = true` in `shared/resumeAutofill.ts`; rollback is setting it back to `false`. This file records the release's own proof before the flip; live captures and the 24 h Sentry watch follow the deploy (D-497).

## Read receipt and scope

- Session: DeepSeek V4.1 Flash · d7a7, 2026-12-17, branch `agent/queue/autofill-release`.
- Packet: `docs/plans/TOP-ten-ten-gaps.md` Feature 2 (`AUTOFILL-*`); decisions D-475, D-497, D-538, D-200/D-223, D-153, D-173/D-180 and the current instructions (`AGENTS.md`, `docs/BRIEF.md`, `docs/DECISIONS.md`).
- Scope: flip the shared switch, pin the shipped value and keep the explicit-false rollback in the shared and server route tests, update the affected docs, and prove the real PDF upload -> suggestion -> apply -> dismiss journey at 1280, 390 and 320. No lifecycle, money, schema, provider, secret or dependency change.

## Human and gauge

Human: a seeker uploading a PDF resume on `/onboarding` or `/ask` wants their craft, seniority and factual highlights recognised in seconds, fears invented claims or losing control, and expects editable suggestions they confirm in one tap. Nothing is saved until the seeker clicks `Use suggestions`; `Not now` / `Dismiss` hides the panel and manual entry stays unchanged. This uses endowed progress (Nunes & Drèze 2006) and the labour illusion (Buell & Norton 2011), cited in `docs/PSYCHOLOGY.md`.

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 for this release slice (server-enforced owner-only PDF, conservative facts, explicit apply/dismiss, zero layout overflow at 320/390/1280); automated checks do not replace a manual screen-reader pass.

## Local real-stack journey (built app + MySQL, synthetic PDF)

- Stack: Node 22.21.1 running the production build (`pnpm build`), local MySQL 8.0.46 scratch database `skipwait_autofill_d7a7` prepared with the base schema + 93 deploy migrations applied twice (`node scripts/e2e-server.mjs prepare`, run 2 applied 0, database ready). Dev sign-in (`POST /api/dev-auth/login`) created a fresh synthetic seeker per surface and width; no real user or payment was used.
- Fixture: `/tmp/autofill-proof-resume.pdf` (751 bytes, synthetic one-page PDF):
  `Senior Software Engineer` / `8 years of professional experience` / `Skills: TypeScript, React, Node.js` / `Experience` / `Reduced build time by 40%.`
- The real upload ran through the normal client upload (`uploadResume`) to the real server, then the real `POST /api/profile/resume-autofill` answered **200**, `cache-control: private, no-store`, with:
  `{"jobFunction":"Engineering","levelBand":"senior","yearsExperience":8,"topSkills":["TypeScript","React","Node.js"],"suggestedHighlights":["Reduced build time by 40%."]}`
- `/onboarding`: opened `Add Resume` in the checklist, uploaded the PDF, the panel labelled `Suggestions from your resume` appeared with `From your resume`, the field facts and `Use suggestions` / `Not now`. After `Use suggestions`, the panel showed `Added to Roles and Experience level. Edit them any time.` and `GET /api/profile/setup` saved `roles: ["Software Engineer"]`, `level: "Senior"` (the header showed `Setup 60% complete. Saved to your account.`). `Dismiss` removed the panel; the checklist showed `Target roles` and `Resume` as `Done`.
- `/ask`: uploaded the PDF, the same panel appeared in the `Why me` section; after `Use suggestions`, the first reason field held `Reduced build time by 40%.` (26/140) and the panel showed `Added to your Why me reasons. Edit them any time.`; `Dismiss` removed the panel.
- Overflow: `document.documentElement.scrollWidth - clientWidth` was **0** in every state at every width.
- No page errors and no 5xx responses were observed in any of the six runs (two surfaces × three widths).

### Captures (viewport heights 900 at exact CSS widths 1280, 390, 320)

| Surface | State | 1280 | 390 | 320 |
|---|---|---|---|---|
| `/onboarding` | suggestions | `onboarding-suggestions-1280.png` | `onboarding-suggestions-390.png` | `onboarding-suggestions-320.png` |
| `/onboarding` | applied + saved | `onboarding-applied-1280.png` | `onboarding-applied-390.png` | `onboarding-applied-320.png` |
| `/onboarding` | dismissed | `onboarding-dismissed-1280.png` | `onboarding-dismissed-390.png` | `onboarding-dismissed-320.png` |
| `/ask` | suggestions | `ask-suggestions-1280.png` | `ask-suggestions-390.png` | `ask-suggestions-320.png` |
| `/ask` | applied | `ask-applied-1280.png` | `ask-applied-390.png` | `ask-applied-320.png` |
| `/ask` | dismissed | `ask-dismissed-1280.png` | `ask-dismissed-390.png` | `ask-dismissed-320.png` |

The final run captured all 18 PNGs from the same checked journey; the inspected samples at each width and surface show the panel, apply status and post-dismiss state clear of fixed bars.

## Automated proof

- `shared/resumeAutofill.test.ts`: pins `RESUME_AUTOFILL_ENABLED === true` (rollback is false) plus the strict suggestion contract.
- `server/resumeAutofill.test.ts`: shipped-on default route answers an owned PDF with suggestions only (`200`, `private, no-store`); explicit `enabled: () => false` rollback keeps `404 not_found` before JSON parsing, identity, quota or file work.
- Focused suites run on the branch: `shared/resumeAutofill.test.ts` (26), `server/resumeAutofill.test.ts` (22), `server/resumeAutofillPdf.test.ts` (19), `server/resumeAutofill.facts.test.ts` (58), `client/src/components/onboarding/resumeAutofillBanner.test.tsx` (11) = **136 passed**; related onboarding/ask suites (7 files) **115 passed**; `pnpm check` clean.
- Full gate on the branch merged with the latest `origin/main`: recorded in the release pull request and the packet Status line.

## Limits and what follows

- This is local built-app proof on a scratch MySQL database, not production live proof. Production `/api/health` readiness and live 1280/390/320 captures plus the 24 h Sentry watch follow the release deploy (D-497); the rollback is `RESUME_AUTOFILL_ENABLED = false` and retains every existing code path.
- The proof uses one synthetic resume and Chromium at three widths; it does not replace manual screen-reader or real-device passes, and timing in production is not claimed beyond the existing bounded parser limits.
