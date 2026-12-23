# ASK-ai-summary-consent: who sees the summary before accepting?

**Status: `todo` · registration only, 23 Dec 2026.** [D-1159](../decisions/D-1159.md) · Tier 2 · L6 · no dependencies · `agent/queue/ask-ai-summary-consent`. Runtime work requires a separate assignment.

**Human (D-454):** A seeker preparing or returning to a request wants to show relevant experience without handing strangers the file. Reduce uncertainty ([Hirsh, Mar & Peterson, 2012](../PSYCHOLOGY.md)) by explaining both audiences at the choice. They should be able to leave it off without pressure or losing their draft.

## Baseline, 23 Dec 2026

Signed out in Chrome on live web `21e3717c3`, search **Product Manager** from `/` → `/explore?q=Product+Manager&location=India` → **Ask for a referral** for Product Manager at Sarvam AI. At 1280×850 and 390×844 the same dialog said “Your name and resume are shared only if one accepts.” The unchecked AI note said “Your resume stays locked until you accept.” Wrong actor: **2/2**; explicit pre-acceptance summary disclosure: **0/2**. One session, two viewport checks, no send or payment.

The narrow viewport was a fallback, not a phone. [BrowserStack run 51354920443](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51354920443): iOS skipped; Android session `4795f33496ac4ff6e4fe77e4e9e8ec887ef8cce5` timed out at sign-in. Device proof is **unverified**. Main `094a3a66c` matched the copy; 0 of 1,491 queue rows and 0 of 95 open PRs covered it. `0c6b6f448` added two unrelated agent rows.

## Contract for the future build

Change only `VOUCH_AI_CONSENT_NOTE` in `shared/vouchEvidence.ts:33–36` and tests. Keep the label “Include an AI summary of my resume for this role”. Use this description:

> Off by default. If you opt in, verified referrers who can review this request may see the AI summary before they accept. AI uses your resume and the job post. It can be wrong. Only the referrer who accepts can open your resume.

`client/src/components/ask/EvidenceChoices.tsx:104–109` already links the visible note to the checkbox. `client/src/pages/Ask.tsx:336` and `client/src/pages/explore/AskDrawer.tsx:402` share it. `server/vouchEvidenceService.ts:53–59,89–95` checks claimed detail or unclaimed preview before reading evidence; a pending brief can start then. The [18 Dec local proof](../../design/goal-ui/captures/vouch-evidence/PROOF.md) showed a fixture summary in the queue and claimed review before acceptance, not a live provider result.

Keep the separate reviewer `VOUCH_AI_BRIEF_NOTE` (“until you accept”), per-request consent, D-626 signed-out choice and D-019(e) file access unchanged. No combined consent, employer-choice, UI wiring, send, login, access, API, provider, payment, Privacy or other legal change. No new tracking, switch or migration.

## Proof and rollback

- **Red first:** in `shared/vouchEvidence.test.ts` replace the nonempty check with the exact seeker note and contrast the unchanged reviewer wording. In `client/src/components/ask/evidenceChoices.test.tsx` assert the checkbox by role, exact accessible name, description and unchecked state, plus the visible note. Use independent literals, not imported expectations. Reject “until you accept” for the seeker only. Cover the `/ask` page and the `/explore` and `/explore/:slug` drawers, signed out and signed in, in `client/src/pages/ask.test.tsx` and `client/src/pages/exploreDrawer.test.tsx`.
- **Controls:** check on → off, fresh request off, no summary without consent, employer selection independent, switch off hides the choice. Run the above Vitest suites plus `client/src/components/referrer-review/vouchEvidence.test.tsx`, `server/vouchEvidenceService.test.ts` and `server/vouchEvidenceRoutes.test.ts`: unauthorized reads return no evidence and trigger no generation. Use fixtures only; no real send, provider call or payment.
- **10/10 target (D-437):** repeat the same two Chrome checks: 0/2 wrong actor, 2/2 clear on timing. Check keyboard, screen reader, phone wrapping at 390/320, supported languages and loading, empty, failed, offline and retry states. No clipping or accidental opt-in. Run `pnpm check`, `pnpm build` and exact-head CI. Verify the exact live web SHA with sanitized 1280/390 captures and BrowserStack by default; record session IDs showing this control or explain the gap and leave device proof unverified.
- **Rollback:** revert only this copy change and its tests through a protected PR, then recheck both entry paths. Do not disable D-572 or alter stored choices.
