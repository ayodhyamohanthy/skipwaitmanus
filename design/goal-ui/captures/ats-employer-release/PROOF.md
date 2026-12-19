# ATS-EMPLOYER-release proof (2026-12-19)

Session: `ZCode · 6694` — branch `agent/queue/ats-employer-release`, PR #3255 (packet
`docs/plans/ATS-employer-submit.md` §13, D-179, D-553 (3b), D-497).
Switch: `ATS_EMPLOYER_SUBMIT_ENABLED = true` in `shared/atsEmployerSubmit.ts` (pinned in
`shared/atsEmployerSubmit.test.ts`); setting it `false` is the one-line rollback (routes answer 404
before body parsing/identity, both UI components render nothing and fetch nothing).

## Environment

- **Real server:** `dist/index.js` built from this branch with `pnpm build` (Node v22.21.1,
  `NODE_ENV=test`, `TZ=UTC`, dev sign-in plane because no WorkOS keys, fictional accounts only).
- **Real database:** MySQL 8.0.46, throwaway database `skipwait_atsrelease_proof` whose 188-table
  schema was cloned from the prepared local e2e schema (`skipwait`), including the 0174 ATS tables.
- **Real client:** the built client bundle served by the server; real conversation pages
  (`/conversation/:requestId`) render the real `AtsSubmitCard` and `AtsSubmitStatus`.
- **Real code under test:** routes (`server/atsEmployerRoutes.ts`), orchestration service
  (`server/atsEmployerSubmit.ts`), org-scoped store and AES-256-GCM credential vault
  (`server/atsEmployerStore.ts`, `server/atsCredentialVault.ts`), and the two sole-provider adapters
  (`server/atsGreenhouse.ts`, `server/atsAshby.ts`).
- **Simulated boundary only:** the external provider HTTP APIs — Greenhouse OAuth token + Harvest v3
  endpoints and Ashby `referralForm.info` / `user.list` / `referral.create` / `referral.list` — are
  answered by a local HTTP simulator (`proof.mjs`) implementing the documented request and response
  shapes; a Node `--import` preload shim redirects only `auth.greenhouse.io`,
  `harvest.greenhouse.io` and `api.ashbyhq.com` to it. No live provider call, real employer
  credential, signed employer agreement, real person, payment, email or spend is involved.
- An employer-consented connection in the proof is created by a fictional employer representative
  (verified work-email profile at the company domain) through the real session-gated
  `POST /api/employer/ats/connections`: minimum capability scopes, consent record
  (`connectedByEmail`, `agreementVersion`), credential sealed in the vault. The owner-reserved
  employer agreement and a live Greenhouse/Ashby sandbox workspace are not exercised here and stay
  with the owner (D-434 (3)).

## Run

```bash
# from the worktree root, with ATS_EMPLOYER_SUBMIT_ENABLED = true built
pnpm build
/Users/ayodhya/.local/node22/bin/node design/goal-ui/captures/ats-employer-release/proof.mjs
/Users/ayodhya/.local/node22/bin/node design/goal-ui/captures/ats-employer-release/capture.mjs
```

`proof.mjs` writes `proof-results.json` (86 checks); `capture.mjs` writes `results.json` and the 34
PNG captures beside this file.

## Composed sandbox proof (`proof.mjs`, 86 checks)

Two fictional companies (one Greenhouse, one Ashby), fictional representative/seeker/referrer
accounts created through the real dev sign-in plane.

- **Switch on and session gate:** signed-out `/api/employer/ats/connections` and
  `/api/company-referrals/:id/ats-consent` answer 401 (not the dark 404); every answer carries
  `private, no-store`.
- **Employer connection:** representative starts with none; missing scopes refused (`scope_missing`);
  a scope outside the capability matrix refused (`invalid_input`); connecting Greenhouse with the
  seven minimum scopes returns active `attributed_referral`; response never exposes the credential or
  `credentialRef`; the stored ciphertext is sealed (`v1:…`) and never plaintext; consent records the
  representative's verified work email; another company's representative sees none of this
  company's connections and cannot disconnect them.
- **Greenhouse journey:** seeker sees `awaiting_seeker_consent` with exact available fields; another
  seeker cannot read the consent; a referrer outside the request cannot send it; sending before
  consent is refused (`seeker_consent_missing`); seeker approves the exact fields and the replay is
  idempotent; referrer sees `ready_to_send` with the exact-fields preview and the plain copy
  (`Send Asha to Grove Probe Co's Greenhouse as your referral`); send reaches `sent_to_ats` with the
  provider application reference `8001`; provider log proves Basic-auth client-credentials token,
  `GET /v3/user_emails?…verified=true`, `GET /v3/jobs?ids=…`, visible SkipWait source, exactly one
  `POST /v3/candidates` carrying `referrer_id: 9001`, `source_id: 77`, `job_id` and only the
  approved candidate fields; replay returns the same receipt with zero provider calls; stored
  submission is `sent` with both provider ids and one attempt; sent copy says "Sent to <Company>'s
  <Provider> as your referral" and never claims acceptance; seeker sees `sent_to_ats`.
- **Greenhouse closed failure paths:** 401 token → connection `needs_reauth`, receipt
  `needs_reauth/auth_expired`, closed reconnect copy; 403 → connection `scope_missing`, receipt
  `failed/scope_missing`, provider scope text never leaks; closed job → `failed/job_closed` with no
  write; no matching referrer → `failed/referrer_not_matched` with no write and the reported
  fallback copy; 429 on create → `reconcile_pending/rate_limited`; 5xx on create →
  `reconcile_pending/provider_unavailable` and a retry never posts a second candidate; 409 →
  `failed/duplicate_application`; 422 → `failed/form_field_missing` naming no candidate value;
  consent withdrawal and changed field values refuse to send without fresh consent; job link outside
  the connected workspace refuses `job_company_mismatch`; a pending request refuses consent
  (`request_not_accepted`); disconnect marks `revoked` and refuses new consent (`connection_not_active`).
- **Ashby journey:** connect with the four minimum permissions; seeker approves full name, email and
  note; referrer sees `ready_to_send`; send reaches `sent_to_ats` with a UUID application reference;
  provider log proves HTTP Basic api key, `referralForm.info` → `user.list` → `referral.create`, the
  form id, `creditedToUserId`, and `fieldSubmissions` mapped to the form paths with no unapproved or
  resume data; replay returns the same receipt with zero provider calls.
- **Ashby closed failure paths and reconcile:** 401 `needs_reauth/auth_expired`; 403
  `failed/scope_missing` without leaking permission text; no matching user → `referrer_not_matched`;
  closed job → `job_closed`; duplicate → `duplicate_application`; 429 → `reconcile_pending/rate_limited`;
  a 5xx **after** the provider created the referral leaves `reconcile_pending`, and the next send
  reads back through `referral.list`, resolves to `sent` with the provider reference and does not
  create a second referral.

## Captures (`capture.mjs`, 17 states × 1280 and 390 = 34 PNGs)

Real conversation pages on the real server/MySQL; real controls clicked (Allow sending my
application, Withdraw permission, Send referral to Greenhouse / Ashby). Every capture records
`overflow: 0`, `a11y: []` (axe tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`; a
target-size finding caused only by the fixed phone bottom bar is remeasured clear of it with the
existing `remeasureBottomBarTargets`), and `consoleErrors: []` in `results.json`. 56 expected 404
probes from unrelated existing page features were audited by exact path
(`/api/company-referrals/:id/preview`, `/api/company-referrals/:id/outcomes` while its switch is
off, `/api/giving-card/request/:id` for a non-opted-in viewer) and counted in `results.json`; any
other 4xx/5xx fails the proof.

- **Seeker (`AtsSubmitStatus`):** `seeker-awaiting-consent`, `seeker-consented`, `seeker-withdrawn`,
  `seeker-sent-to-ats`, `seeker-failed` (job closed + reported-not-confirmed line),
  `seeker-reconcile-pending`, `seeker-ashby-sent-to-ats`, `seeker-not-connected` (no ATS section is
  shown when no ATS is connected).
- **Referrer (`AtsSubmitCard`):** `referrer-ready-to-send` (exact-fields preview + Send button),
  `referrer-sent-to-ats` (reference), `referrer-failed`, `referrer-reconcile-pending`,
  `referrer-referrer-not-matched` (failed-send copy), `referrer-ashby-ready-to-send`,
  `referrer-ashby-sent-to-ats`, `referrer-not-connected`, `referrer-unsupported-provider` (Lever).
- **Employer connection states:** there is no employer-connection UI in this feature (API-only);
  `active`, `needs_reauth`, `scope_missing` and `revoked` are proven by the `proof.mjs` checks and
  the stored rows.

## Defects found

- **Greenhouse 429 retry wedges at `reconcile_pending` (registered as follow-up row
  `ATS-EMPLOYER-429-retry`).** After a pre-write 429 the receipt is
  `reconcile_pending/rate_limited` as designed, but the next send claims the row — and
  `claimSubmission` clears `errorCode` — so `dispatchGreenhouse`'s
  "`errorCode === "rate_limited"` is safe to retry the create afresh" branch never matches, and the
  retry answers `reconcile_pending/provider_unavailable` instead of creating. Safety holds: the
  proof asserts the retry never posts a second candidate. The fix is in `server/atsEmployerSubmit.ts`
  (outside this release row's owns), so it is recorded here and queued rather than patched here.
- **Reconcile limits recorded honestly:** Greenhouse's ambiguous 5xx cannot read back from a fresh
  send because no candidate id is stored until a create succeeds (the retry stays `reconcile_pending`
  and never duplicates); Ashby's read-back reconcile works end to end and is proven above. The
  `referrer_not_matched` truth-label state is reachable only when the local work-email profile does
  not match the company, which the conversation detail's employment gate refuses first; the
  reachable mounted state is the failed send with the same closed copy (`referrer-referrer-not-matched`).

## Rollback

Set `ATS_EMPLOYER_SUBMIT_ENABLED = false` in `shared/atsEmployerSubmit.ts` (one line, through the
protected release path). Routes answer 404 before body parsing/identity, both components render
nothing and fetch nothing; existing provider records stay with the employer and SkipWait receipts
remain readable only through the ordinary request pages. No money, credit, reward, login, price,
legal-text, schema, migration, dependency or env-key change.
