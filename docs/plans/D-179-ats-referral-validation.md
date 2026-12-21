# D-179 - ATS connections to technically validate completed referrals

Source: founder message, Oct 24, 2026 1:09 AM IST. Provenance: phonemsg-01M5N4DC140W9347XWW34NAWX1 in conversation phoneconv-01M293K2H1ENERN9WSP2W33SPT (iMessage); runtime channel record author=user (observation-index verification pending at write time - same ~1-minute indexing lag as the earlier messages tonight, all of which confirmed). This packet records the direction; the channel record is the authority, not this file. Verbatim:

> We should connect to every ats to technically validate whether referral is done

## What this decides (and what it does not)

Goal: a referral marked done by a referrer should be technically validated against the company's ATS where possible, so the platform knows the referral was actually submitted.

This is DISTINCT from public job ingestion (company feeds, D-175/D-177 supply lanes). It concerns the completion side of the referral lifecycle.

Not decided, not authorized:
- No employer private access, no ATS credentials, no spend. Integration research is routed separately (market research seat); this packet does not invent universal ATS APIs.
- "Every ATS" is the ambition, not a claim: what each ATS can confirm, and what company permission/consent it needs, is UNKNOWN until the research returns. Capabilities differ per ATS; some may offer no completion signal at all.

## Product truth rule (must hold in copy and UI)

Until an ATS signal exists for a completion, the product must distinguish:
- **"referrer reported submitted"** (self-report, the current state), from
- **"ATS-confirmed"** (technical validation).

A self-report must never be labeled or treated as ATS-verified. The original Oct 24 references to the D-132/D-152 money freeze are historical and superseded by D-219; current prices and plan contents come from `docs/PRICING.md`, with existing lifecycle and money rules unchanged. This direction authorizes no money/reward change or coupling to an unverified status.

## Grounded feasibility (market research seat, Oct 24 1:10 IST - vendor developer docs read only; NOT integration-tested)

Historical research notes, retained from Oct 24. Provider capabilities and access requirements below were not revalidated during the Nov 26 refresh; these are unverified feasibility notes, not current integration coverage or permission to connect.

- **Greenhouse**: Harvest API application objects carry a `referrer` object (https://developers.greenhouse.io/harvest.html). Access needs a customer-admin API key; per-endpoint data access is documented as close to all-or-nothing, which raises a data-minimization design question before any connection.
- **Lever**: applications of type "referral" with a `referrer` user field, behind a `referrals:read:admin` scope (https://hire.lever.co/developer/documentation). Customer-created API key or OAuth via Lever's partner program.
- **Ashby / SmartRecruiters**: referral endpoints exist in docs; research incomplete.
- **Workday / SuccessFactors / Darwinbox / Zoho**: not covered by the research so far.

Consequences the design must honor:
1. **Private ATS API confirmation requires employer-scoped authorization.** Public job feeds contain no referral-completion signal. D-475 separately authorizes optional candidate-uploaded receipt verification without employer API credentials; its bounded contract is below. Neither route establishes universal provider coverage, and insufficient evidence stays "Reported submitted by referrer".
2. **Matching is its own problem.** An application existing does not prove OUR referral: the candidate, the job, and the credited referrer must all match. A credited-referrer field is the employer's record, not independent verification of the employee's action. And a referral is not a hire.
3. **Data minimization needs design before connecting.** Broad ATS read scopes (Greenhouse's near-binary access) must not become skipwait silently holding full HR data; a scoped read or webhook design comes first.

## Open questions

1. Which ATSes (beyond the Greenhouse/Lever docs read) expose referral-completion signals, via what API/partnership, under what company consent?
2. Who grants the connection: the referrer (their employee account), the company (employer lane, D-048-P-employer), or a partnership?
3. What does the seeker see for each state, and does any money/credit event ever key off ATS-confirmed completion (owner decision; the original D-132 freeze reference is superseded by D-219 and current money rules; no coupling is authorized here)?
4. Fallback when a company has no supported ATS: self-report remains, labeled as such?

## Relation to existing work

- Referral lifecycle completion: the queue/ask lifecycle rows (ROW20-A lane) and the employer lane (D-048-P-employer).
- Job supply stays with D-175 feasibility / D-177 posting lanes - no overlap in this packet.

## Candidate-uploaded receipt contract (D-475)

`ATS-CONFIRM-contracts` defines `shared/atsReferralProof.ts` and its strict, privacy-minimal boundaries in [TOP-ten-ten-gaps Feature 5](TOP-ten-ten-gaps.md#ats-contract-handoff-ats-confirm-contracts-d-179d-475). DKIM success authenticates a signing domain and protected content, not a referral or the credited employee. The separate backend must prove a recognized referral template and exact company/candidate/job/referrer binding before the pure assessor can project a confirmation. Missing fields, unsigned/ambiguous headers, partial-body signatures or unavailable verification leave self-report unchanged.

`ATS_RECEIPT_PROOF_ENABLED = true` since `ATS-CONFIRM-release` (December 17 2026; `false` is the one-line rollback that makes the routes answer 404 and hides the badge). The contract's persisted payload contains only the verified boolean, provider, signed header timestamp and replay digest; addresses, job links and parsed message data are transient. A schema is not cryptographic verification, durable idempotency, employer participation or release proof. The existing backend/UI and release rows own those, including real signed/forged `.eml` fixtures and global replay protection. This candidate-provided evidence path does not fetch Workday or other prohibited job sources and changes no money, lifecycle, access, legal or login rule.

## Status

Original outcome (Oct 24): recorded direction and the historical feasibility notes above; no ATS implementation, connection or spend.

- ATS-CONFIRM-release: done — 87450502f — DeepSeek V4.1 Flash · 1f72 — 2026-12-17 — flips `ATS_RECEIPT_PROOF_ENABLED = true` (`false` rollback) with the shared pin and `AGENTS.md` updated; signed/forged DKIM fixture and route tests pass (197/197 focused across shared, server, badge, goal-boundary, erasure and configContract suites), `0163_ats_referral_proofs.sql` + migration e2e landed in PR #2803, synthetic badge captures at 1280/390/320 are in `design/goal-ui/captures/ats-confirm/` (15 captures, manifest passed, 0 overflow); canonical live SHA/readiness and the 24 h Sentry watch follow the deploy.

2026-11-26 — Codex GPT-6 · 609c took over `D-179-ats-validation` solely for the D-407 (4) draft refresh, integrating `origin/main` at `23c1cbe3477e0c9d6bb50560077f967a484ac78f` and checking this direction against decisions through D-410. The current task registry is retained unchanged, including its D-344 `owner` hold; this maintenance does not reopen the row or mark it done. PR #608 stays a draft with auto-merge off.

The original owner questions above remain open: which ATSes and authorization path, seeker-visible completion states and any money coupling. No ATS API/network operation, product behavior, setting, credential, spending, migration or release change is part of this refresh. The inherited conflict-marker scanner and tests are retained unchanged; they are test tooling, not ATS functionality.

D-179-ats-validation: Claude Code · 33aa, 2026-11-27 — owner said resume (D-413 (5)); packet brought to main; row back to todo from current main, reusing what applies from PR #608. The open questions above stay open.

D-179-ats-validation: Claude Code, 2026-11-27 — restarted from current main (D-413 (5)): register status wording carried from #608, conflict-marker scanner not carried (unrelated), #608 closed for #1717; open questions above unchanged.

2026-12-08 — GPT-6.1 Sol · 2334 took over `ATS-CONFIRM-contracts` on the existing carrier after PR #2256's red CI. The failed run stopped in inherited `0137_board_discovery.sql` JSON compatibility setup before any ATS test or source path; no ATS runtime or migration change is authorized. Current-main integration, focused contract proof and exact-head CI remain pending; the switch stays false.
