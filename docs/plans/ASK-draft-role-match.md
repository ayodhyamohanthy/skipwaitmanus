# ASK-draft-role-match: keep the chosen role when a draft loads

**Registration only · 23 Dec 2026 · `todo` · Tier 2 · L6.** [D-1162](../decisions/D-1162.md) · `agent/queue/ask-draft-role-match` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in seeker choosing a new job expects to write for that role and fears sending the wrong pitch. A referrer needs relevant reasons. [Endowed progress (Nunes & Drèze, 2006)](../PSYCHOLOGY.md) helps when the saved work belongs to this opening. Keep the seeker in control of their words.

## Reproduce the finding

23 Dec 2026, Vitest 4.1.12 / jsdom, `31d4d7fd8` (same relevant code at `c81901947`). Render the real `Ask` and `useAskComposer` with signed-in auth and GET fixtures for the directory, company, profile, balance and draft. Return a day-old Wipro product designer draft with three reasons from both `/api/ask-drafts` reads. Use `prepareJobsResultsReferral` and `jobsResultsAskHref` in `client/src/pages/jobs/jobsResultsClient.ts` for the new engineering job. Check the form after both reads settle. Never press Send.

| Selection | Observed | Target on repeat |
| --- | --- | --- |
| TCS, 3 trials with immediate responses and 3 holding both reads until TCS appears | 6/6 TCS links with Wipro heading and design reasons | 6/6 TCS headings and links, empty reasons |
| Wipro, different role URL | 3/3 inherited design reasons | 0/3 inherited reasons |
| TCS with no draft; plain `/ask` with only the Wipro draft | 3/3 fresh; 3/3 restored | Keep 6/6 correct |

Zero sends in 15 trials. Live signed-in behavior and delivery are unverified. The fresh prefill has `companySlug: null`, a validated link and an empty note. `client/src/pages/Ask.tsx:75–81` falls back to the draft slug. `client/src/pages/explore/useAskComposer.tsx:545–550` fills blank reasons by company alone.

## Future acceptance and rollback

1. First reproduce both failures in `client/src/pages/ask.remoteDraft.test.tsx`. Assert the link, heading, role, verified audience, reasons and validation before and after late reads. Add a matching normalized URL, different posting IDs on one host, conflicting company, pending hosted preview and user edits including intentionally cleared fields.
2. Preserve the explicit validated selection and active edits across both reads. On plain `/ask` restore the account draft. For a selected job fill only untouched fields for the same normalized role URL and compatible company. Keep direct-domain checks and safe hosted-link preview resolution; an unresolved company stays unresolved. A mismatch alone must never discard or overwrite stored work.
3. Keep D-954's direct route, D-1146's separate `/start` writer, D-1101 sign-in return and one-hour device draft, extension fallback, post and discovery flows, resume references and explicit save/discard. No automatic send, API, storage, login, identity, privacy, pricing, quote, charging or delivery change.
4. **10/10 (D-437):** loading, missing draft, error, retry and offline preserve the selected job and edits. Verify keyboard and screen-reader labels, visible focus above the phone keyboard, long translations and small screens. Run the new suite, `ask.test.tsx`, `ask.startHandoff.test.tsx`, `pnpm check`, `pnpm build` and exact-head CI.

BrowserStack `skipwait-devices-51365692959` failed at the iOS step and supplies no proof here. On the exact release, repeat signed in with controlled drafts and real reads on desktop and BrowserStack iOS/Android. Record session IDs and counts. Keep only fictional fixture captures at 1280/390 in `design/goal-ui/captures/ask-draft-role-match/`; exclude account screenshots and personal data. **Rollback:** revert the client draft-selection change without clearing stored drafts.

## Status

- ASK-draft-role-match: in progress — Kimi k3.1 pro · 8972 — 2026-12-24 — branch agent/queue/ask-draft-role-match — a chosen job link now decides the company (Ask.tsx no longer borrows the account draft's slug) and the account draft fills only untouched fields, with its reasons only for the same normalized role URL (`normalizeTargetRoleUrl`) and never over the seeker's own edits (`reasonsEdited`); red-first `client/src/pages/ask.remoteDraft.test.tsx` 6 failed then 10/10, 77/77 in the eight ask suites and 57/57 in the ten explore ask-drawer suites; check, tokens, migrations, triggers and build pass.
