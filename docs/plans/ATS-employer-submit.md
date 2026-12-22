# ATS-employer-submit: a SkipWait referral lands in the employer's own applicant-tracking system

Status: done — 7b1348e4e — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d880 — 2026-12-18 — branch
`agent/queue/ats-employer-submit` — design only, no code, live ATS call, outreach or spend; required CI and the live check remain pending.

Design packet for row `ATS-employer-submit`, registered by D-553 (3b) and grounded in D-179 ("We should connect to
every ats to technically validate whether referral is done", owner, Oct 24 2026). **Design and spike only:** no code,
no live ATS calls, no employer outreach, no credentials, no spending. Employer agreements and any spend stay with the
owner (D-434 (3)). The evidence is the current official vendor documentation, read on **2026-12-18**; nothing here is
integration-tested.

Growth loop: L4 (the employee referral desk) feeding L3 (a verified outcome becomes the next reason to refer).
Human: an employee who already vouches for someone wants the referral to count in their own employer's programme
without retyping the candidate; the seeker wants their application in the employer's real pipeline, truthfully
tracked, with no surprise about who sent what. The behavioural principle is friction removal plus a single trusted
hand-off; nothing is fabricated, ranked or paid.

## 1. The moment this serves

Today an accepted SkipWait referral is worked out between the referrer and the seeker: the referrer can mark the
request "Referred" (a self-report, which D-179 says must never be shown or treated as ATS-confirmed) and the seeker
applies through the employer's careers site. The employer's own referral programme is the place where the referral
actually counts — and the only place that can confirm it.

This design answers the narrow question D-553 (3b) asks: **when an employer has knowingly connected its own ATS, and
the referrer and seeker both agree, can SkipWait write that accepted referral into the employer's ATS as that
employee's referral, using the employer's own API credentials and consent?** It does not decide pricing, employer
agreements, employer analytics, or any credit/reward change, and it does not replace the candidate-uploaded receipt
proof already live under D-475 (`ATS_RECEIPT_PROOF_ENABLED = true`).

What it must never become (D-323, D-040, D-055, D-179):

- not a sold referral and never a referrer payout; the employee earns only their employer's own programme bonus;
- not a claim of employer approval, endorsement or a job outcome; copy names the provider and the action only;
- not a background scrape or a shadow integration: only an employer-authorized API call;
- not money-coupled: no credit, refund, plan or reward keys off an ATS submission or confirmation;
- never a fabricated or silently inferred success: a state is shown only after the provider's API acknowledges it.

## 2. What current official docs say (read 2026-12-18)

Provider API capability is uneven. Two of the four named providers document a real **attributed referral** creation
path; the other two document only a source tag on an ordinary application/opportunity.

| Provider | Native referral attributed to the referring employee? | Documented path | What SkipWait can truthfully call it |
| --- | --- | --- | --- |
| Greenhouse | **Yes** | Harvest v3 `POST /v3/candidates` or `POST /v3/applications` with `referrer_id` | "Sent to <Company>'s Greenhouse as your referral" |
| Ashby | **Yes** | `POST https://api.ashbyhq.com/referral.create` with `creditedToUserId` | "Sent to <Company>'s Ashby as your referral" |
| Lever | **No documented create** (referrals read-only) | `POST /opportunities` can set `origin: "referred"` and `sources`; `POST /postings/:posting/apply` can set `source` | Source-tagged application only, or no ATS submit |
| Workable | **No documented referral create** | `POST .../jobs/{shortcode}/candidates` with `sourced`, `domain` source and stage | Source-tagged candidate only, or no ATS submit |

### 2.1 Greenhouse (Harvest v3 — the current API)

The Harvest v1/v2 page carries a deprecation banner naming 31 August 2026 and tells callers to migrate to Harvest
v3; v3 docs live at <https://harvestdocs.greenhouse.io> (also served as markdown, e.g.
`.../reference/post_v3-applications.md`).

- **Attribution field.** `POST /v3/applications` (`harvest:applications:create`) creates an application for an
  existing candidate; required `candidate_id` + `job_id`; optional `referrer_id` — *"Id of the referrer credited with
  the application, not a user id… From `GET /v3/referrers`"* — plus `source_id` (`GET /v3/sources`
  `harvest:sources:list`) and `created_at`. `POST /v3/candidates` (`harvest:candidates:create`) creates a candidate
  together with one application, whose `application` object accepts the same `referrer_id`/`source_id`; use
  `POST /v3/applications` when the candidate already exists.
- **Referrers.** `GET /v3/referrers` (`harvest:referrers:list`) lists referrers — *"the people credited with
  referring candidates, including outside referrers who are not Greenhouse users"* — with `id`, `user_id`, `name`,
  timestamps. `POST /v3/referrers` (`harvest:referrers:create`) creates an outside referrer by `name` or returns the
  existing same-name one; it is for people without a Greenhouse account and is not an employee identity match.
- **Matching a SkipWait referrer.** The connecting employer's workspace is the authority. Resolve the referrer's
  **verified work email** (D-030/D-057) through the employer's users/emails (`GET /v3/users` needs
  `harvest:users:list`; the user-emails scope is listed as `harvest:user_emails:list`) and/or a referrer row with that
  `user_id`, then use that numeric `referrer_id`. If the email matches no single referrer/user, do not guess: no
  write, offer the self-report fallback.
- **Job matching.** Only the connected organization's job: resolve the targeted job through `GET /v3/jobs`
  (`harvest:jobs:list`) or the job's own Greenhouse job id from the posting SkipWait already detected. Unmatchable
  or closed job → no write.
- **Auth and consent.** Harvest v3 is OAuth 2.0 Bearer: partner integrations use Authorization Code (requires a
  signed Greenhouse partnership agreement, <https://harvestdocs.greenhouse.io/docs/harvest-partner-oauth>); a
  customer-built integration in the employer's own account can use OAuth 2.0 Client Credentials created under
  Greenhouse **API Credentials → Harvest V3 (OAuth)**, token at `https://auth.greenhouse.io/token`
  (`grant_type=client_credentials`, optional `sub=<user_id>` naming the authorizing user), then
  `Authorization: Bearer <token>`. No public unauthenticated path exists for this write.
- **Limits.** Fixed 30-second windows with `X-RateLimit-*` headers (docs example `X-RateLimit-Limit: 75`); token
  requests have a separate 60-second window; `429` carries `Retry-After`.

Source: <https://harvestdocs.greenhouse.io>, <https://harvestdocs.greenhouse.io/reference/post_v3-applications.md>,
`.../reference/post_v3-candidates.md`, `.../reference/get_v3-referrers.md`, `.../reference/post_v3-referrers.md`,
`.../reference/get_v3-users.md`, `.../docs/authentication.md`, `.../docs/api-rate-limiting.md`,
`.../docs/harvest-partner-oauth.md` (read 2026-12-18).

### 2.2 Ashby

Ashby's API uses HTTP Basic auth with an API key as the username and a blank password; permissions are per-key,
grouped by module (`Candidates` write includes `referral.create`, `applicationForm.submit`, `application.create`,
`candidate.create`; read includes `referral.list`, `application.info`; `user.list` requires `organizationRead`;
`referralForm.info` requires `hiringProcessMetadataRead`).

- **Attribution path.** `POST https://api.ashbyhq.com/referral.create` (*"Creates a referral"*, requires
  `candidatesWrite`) with a JSON `ReferralCreateRequest`:
  - `id` — *"The id of the referral form, from `/referralForm.info`"*;
  - `creditedToUserId` — *"The id of the user submitting the referral"* (an Ashby user UUID);
  - `fieldSubmissions` — array of `{ path, value }` matching the referral form's fields (the job field's value is
    the open job id; candidate details go in the form's own fields);
  - optional `createdAt`.
  The response is an Application carrying `creditedToUser` and `source`. `referralForm.info` fetches the default
  form and its field paths. `user.list` (paginated, returns email) maps the referrer's verified work email to a
  single Ashby user id; ambiguous or missing → no write.
- **`applicationForm.submit` is not the referral path.** It submits a completed application form for a job posting
  (`jobPostingId`, `applicationForm.fieldSubmissions`, optional `utmData`) with no referring-employee field.
- **Read-back and events.** `referral.list` (requires `candidatesRead`) returns referral submissions including
  `applicationId`, `referralType` and the credited user; `referral.delete` can clear attribution. Webhooks include
  `referralCreate` (fires for `referral.create`), `applicationSubmit`, `applicationUpdate`, `candidateStageChange`
  and `candidateHire` (webhook settings need `apiKeysWrite`).

Source: <https://developers.ashbyhq.com/reference/referralcreate.md>,
`.../reference/applicationformsubmit.md`, `.../reference/referralforminfo.md`, `.../reference/userlist.md`,
`.../reference/referrallist.md`, `.../reference/authentication.md` (read 2026-12-18).

### 2.3 Lever

- **Auth.** Lever API root `https://api.lever.co/v1`: API keys use HTTP Basic (key as username, blank password),
  created in Settings → Integrations and API; integrations use OAuth Bearer through Lever's registered partner
  program (`https://auth.lever.co/authorize`, scopes like `opportunities:write:admin`, `postings:write:admin`,
  `referrals:read:admin`, `users:read:admin`).
- **Referrals are read-only.** The API index lists only "Retrieve a single referral" and "List all referrals"
  (`referrals:read:admin`); referral responses carry `referrer` (a Lever user UID, or a name field for manual
  referrals) and `user` (creator), but **no create-referral endpoint is documented**.
- **Closest writes.** `POST /opportunities` (`perform_as` is required; `origin` accepts `referred`; `sources` is a
  string array; `owner`/`followers` are user ids; no `referrer` field) records an opportunity with
  `origin: "referred"` and a `sources` tag, and can be performed as the matched referring user if their verified work
  email resolves through `GET /users` — but Lever does not label that as a referral form/credited referrer.
  `POST /postings/:posting/apply` (cite: Lever API docs "Apply to a posting") accepts `source` (adds a source tag),
  `referer` (URL), `customQuestions`, `personalInformation`, etc., and no employee referrer field.
- **Limits.** Docs advise clients to expect bursts up to 20 requests/second (varies with load) and retry with
  exponential backoff; webhooks exist.

Source: <https://hire.lever.co/developer/documentation> sections "Apply to a posting", "Create an opportunity",
"Referrals", "Authentication / OAuth", "Rate limiting" (read 2026-12-18).

### 2.4 Workable

- **Auth.** `Authorization: Bearer <access_token>`; scopes such as `w_candidates` and `r_candidates`; endpoints are
  documented as "Accessible with all token types"; API base `https://{subdomain}.workable.com/spi/v3`.
- **No referral API.** The Workable API index (`https://workable.readme.io/llms.txt`) has no referrals endpoint.
  `POST /accounts/{subdomain}/jobs/{shortcode}/candidates` (`w_candidates`) creates a candidate; the closest
  attribution fields are root `sourced` (default `true` = uploaded; `false` = applied, sends the "thank you for
  applying" email), `candidate.domain` (*"The source of the candidate"*), `recruiter_key`, and an optional stage.
  There is no referrer/referred-by field and `PATCH` on a candidate adds none. Workable webhooks cover candidate
  events, not referral attribution.

Source: <https://workable.readme.io/reference/job-candidates-create.md>,
`.../reference/update-candidate.md`, `.../reference/generate-an-access-token.md`,
<https://workable.readme.io/llms.txt> (read 2026-12-18).

### 2.5 Recommendation from the evidence

1. **Build only the truthful referral write first:** Greenhouse Harvest v3 and Ashby — the two providers whose
   current API records the referring employee on the application/referral.
2. **Do not write to Lever or Workable in this feature.** Their public APIs cannot record the employee as the
   referrer; a "source: SkipWait" tag or `origin: referred` would be a different, weaker fact. If an employer on
   Lever or Workable is connected, show only the existing paths: the referrer marks referred (self-report, labeled
   "Reported — not ATS-confirmed", D-179) and/or the candidate-uploaded receipt proof (D-475). Revisit only if the
   vendor documents a referral-create endpoint or an employer-specific API/partnership grants one.
3. **Never use the provider's public job-board apply path** for referral attribution (it has no employee field and
   is the candidate's own application). `applicationForm.submit` (Ashby) and `POST /postings/:posting/apply`
   (Lever) are the candidate's application, not the employee's referral.

## 3. Employer consent and credential model

The employer is the controller of its ATS and the only party that can authorize this write. The employee's consent
and the seeker's consent are each necessary but neither makes an employer connection.

- **Who connects.** An authorized representative of the employer (not a single employee referrer) connects the
  employer's ATS workspace in an employer/admin surface inside SkipWait. Before any connection exists, the owner
  has a signed employer participation agreement (D-434 (3)); agreement text, pricing and any spend stay with the
  owner and are out of scope here.
- **Proof of control.** The employer representative signs in with a verified work email at the company's domain
  (D-030/D-057 identity rules) and confirms control of the workspace through the provider's own OAuth flow
  (Greenhouse partner/customer OAuth, Lever OAuth) or, where the provider has no OAuth (Ashby API key, Workable
  token), by pasting a **newly created, least-privilege key** into the connection form, shown once and stored
  encrypted. A SkipWait referrer can never connect or supply credentials for their employer.
- **Scopes requested (minimum).** Greenhouse: `harvest:candidates:create`, `harvest:applications:create`,
  `harvest:referrers:list` (plus `harvest:referrers:create` only if the employer's agreement allows outside
  referrers; default off), `harvest:users:list`, `harvest:user_emails:list`, `harvest:jobs:list`,
  `harvest:sources:list`. No list-applications/candidates scope and no HR/EEOC/offer access is requested. Ashby:
  Candidates write for `referral.create`, `referral.list` read, `organizationRead` for `user.list`,
  `hiringProcessMetadataRead` for `referralForm.info`. Anything broader is refused by the connection UI.
- **What is stored.** An `atsEmployerConnections` row per (company, provider, workspace): provider, workspace/account
  id, employer company, granted scopes, consent record (who connected, when, agreement/terms version), status
  (`active`, `needs_reauth`, `revoked`), last verified timestamp, and an opaque credential reference. Access and
  refresh tokens are stored encrypted at rest (AES-256-GCM, random nonce per record, server-only
  `ATS_CREDENTIALS_KEY` in `.env.example` and forwarded through `src/worker.ts`; never in logs, Sentry, git or client
  responses). A credential is unsealed only in the server adapter for the one request that needs it.
- **Consent record per submission.** The submission itself records both sides: the referrer's explicit action ("send
  this referral to <Company>'s <Provider>") and the seeker's explicit approval of the exact fields sent, with
  timestamps and a digest of what was sent. No submission on a silent/automatic trigger.
- **Revocation and re-auth.** The employer representative can disconnect at any time; that immediately blocks new
  submissions, erases or invalidates the stored credential, and leaves existing ATS records to the employer.
  `401` marks `needs_reauth`; `403` missing-scope/permission marks `scope_missing` and shows the missing permission
  to the employer representative, never as a seeker-facing error. Tokens are refreshed before expiry where the
  provider issues refresh tokens (Greenhouse partner tokens 1 h / refresh 14 days; custom client-credentials tokens
  re-requested; Ashby keys do not expire by default and are rotated by reconnecting).
- **Isolation.** Every submission re-checks that the job belongs to the connected company (by verified company
  domain and provider workspace), that the referrer's verified work email belongs to that same company, and that the
  request is accepted and not withdrawn. A submission can never cross companies even if an id is forged.

## 4. What the referrer and seeker see

Copy follows D-153 (intent first, promise only what works) and D-323 (never imply a referral, yes or outcome is
guaranteed or bought). Provider names are used plainly ("Greenhouse", "Ashby"); no employer logos or claims.

### Referrer (after accepting a request, on the review/conversation card)

- **Eligible:** "Send <Seeker first name> to <Company>'s Greenhouse as your referral" with a preview of exactly what
  will be sent: candidate name, email, resume file name, the seeker's note (and only the fields the employer's form
  requires). Button: **Send referral to <Provider>**. Caption: "Sent under <Company>'s own Greenhouse connection;
  you earn <Company>'s employee referral bonus under their rules."
- **Not eligible — no employer connection / unsupported provider:** the card says nothing misleading. The existing
  "Mark as referred" action stays, labeled "Reported by you — not confirmed by <Company>'s system" (D-179), with a
  single line explaining the employer has not connected an ATS here yet (never "not supported" when it is merely
  unconnected).
- **Not eligible — referrer not matched:** "We couldn't confirm your employee record at <Company> in
  <Provider>. Mark it as referred yourself and apply through <Company>'s careers site." No name-only guessing.
- **Submitting:** button disabled with "Sending to <Provider>…" (no double click; idempotent).
- **Sent:** "Sent to <Company>'s Greenhouse as your referral on 18 Dec, 3:42 pm" with the provider's application
  reference when returned, and a quiet link back to the conversation. Never says "the company accepted" or "you
  were referred".
- **Failed:** plain reason and next step — e.g. "Greenhouse didn't accept this referral: the job is closed." /
  "We couldn't confirm the connection. <Company> needs to reconnect Greenhouse." / "Something went wrong on
  Greenhouse's side; we'll retry safely." Always keeps "Mark as referred yourself" available, labeled as reported.
  A failure never leaves a half-state the user cannot understand.

### Seeker (request status and conversation)

- Before submission: "Your referrer can send your application into <Company>'s Greenhouse as their referral. You
  choose whether to share these fields." with the exact field list and **Allow sending my application** /
  **Not now**. The existing rule that a referrer sees no resume/name before acceptance (D-019(e)) is unchanged; this
  consent is asked after acceptance, before any ATS write.
- After a successful ATS write: "Your referrer sent your application to <Company>'s Greenhouse as their referral on
  18 Dec." with a link to the job posting (D-562 title link) for the candidate's own tracking. Never shows the
  referrer's ATS account, email or colleague details, and never promises a response.
- Self-report stays distinct: "Your referrer reported submitting your referral — not confirmed by <Company>'s
  system." (D-179).
- If the seeker withdraws before sending, the request is cancelled for submission; if it was already sent, the page
  says plainly that the employer's ATS holds its own copy (erasure on our side only removes SkipWait's receipt).
- Loading, empty, error, offline and retry states on every screen (D-019), no dead ends (D-153).

### Employer representative (connection settings)

- Connect / reconnect / disconnect, the granted scopes, who connected and when, and the last health check. No
  personal candidate data appears here; this surface is the employer/owner lane, not the referrer app.

## 5. Privacy, security and data minimisation

- **Fields sent:** only candidate identity the employer's application requires — full name, email address, phone
  (only if the seeker already provided it and the form requires it), the resume file, and the seeker's note/pitch
  mapped to the form's own fields. Never demographic/EEO answers (those stay the candidate's own choice on the
  employer's site), never salary, never other companies or other requests.
- **Fields read:** the minimum to match — the employer workspace's job, the referring employee's user/referrer id,
  the referral form definition and the created receipt. No bulk candidate lists, no other candidates' data, no
  pipeline/offer/HR data. This honours D-179's warning that Harvest access is broad: SkipWait asks for write+match
  scopes, not read-all.
- **Minimal receipt storage:** `atsEmployerSubmissions` holds request id, employer connection id, provider, ATS job
  id, ATS candidate/application/referral id (when the provider returns one), the idempotency key hash, a digest of
  the sent fields, state (`queued`, `sending`, `sent`, `failed`, `needs_reauth`, `reconcile_pending`), closed error
  code, attempt count and timestamps. The resume and form payload are not copied into SkipWait's database.
- **Logs / Sentry:** no tokens, secrets, candidate name/email, resume contents or raw provider bodies; provider
  request ids only, with existing telemetry scrubbing.
- **Cross-user / cross-company isolation:** employer connection routes are company scoped (MySQL has no RLS —
  explicit ownership predicates and tests, per AGENTS §3); submit routes require the accepted request's referrer or
  seeker session; every test includes a forged-id cross-user and cross-company attempt.
- **Erasure:** privacy erasure removes the person's `atsEmployerSubmissions` rows and their consent record (provider
  records belong to the employer, and the seeker page says so plainly); connection credentials are encrypted and
  removable by the employer; a revocation stops all future sends.

## 6. Failure paths, idempotency and reconciliation

Every externally visible mutation is idempotent and reconciled (AGENTS §0a). One submit row per request with a
unique idempotency key (request id + provider + connection id + job id, hashed); a second tap/retry re-reads that
row, never re-POSTs blindly.

- **Pre-flight** (before any provider call): connection active and scopes complete; job belongs to the connected
  company and job is open; referrer is an active verified employee at that company whose verified work email maps
  to exactly one provider user/referrer; seeker consent present and not withdrawn; request status is accepted.
  Any check fails → no write, a closed error code and a truthful user message, self-report fallback stays.
- **Retries and ambiguous outcomes.** A timeout or 5xx leaves `reconcile_pending`: before any second create, read
  back through the provider's narrow read (`GET /v3/applications`/candidate lookup as scoped for Greenhouse; a
  stored `referral.list` lookup for Ashby, and the `referralCreate`/`applicationSubmit` webhook when configured). If
  the result is still unknown, show "We're checking this submission with <Provider>" and reconcile again on a
  bounded schedule; never create a duplicate and never claim success. If a candidate exists but the application
  failed, reuse the stored candidate id (Greenhouse `POST /v3/applications`) rather than creating a second
  candidate.
- **Closed error codes and user copy:**
  - `auth_expired` (401) → connection `needs_reauth`; referrer is told the employer must reconnect, not that they
    did something wrong.
  - `scope_missing` / `permission_denied` (403) → connection `scope_missing`; employer sees the missing
    scope/permission; referrer keeps self-report.
  - `job_closed` / `job_not_found` (404/409/422 where documented) → "the job is no longer open"; no retry.
  - `form_field_missing` / `validation_failed` (400/422) → closed code naming the field, never the candidate's
    values; ask the seeker/referrer to complete that one detail or fall back.
  - `rate_limited` (429) → honour `Retry-After`; queued, no user error unless it persists.
  - `provider_unavailable` (5xx/timeout) → bounded retry with exponential backoff, then `reconcile_pending` as
    above.
  - `duplicate_application` → treat as already sent if the provider says the person already has an application for
    that job; show the honest state, never create a second one.
- **Concurrency and rate limits.** At most one in-flight submission per employer connection (serialize with the
  stored row's lease); honour Greenhouse's fixed 30 s windows / 60 s token window and 75-request example; Lever's
  ~20 rps guidance does not apply because Lever is not written; stay conservative for Ashby (no published limit
  found — one request at a time, backoff on 429/5xx).
- **No silent failure (D-019, AGENTS §0a):** every failure is logged with a closed code, alerted through the
  existing Sentry path when it is a connection/integration failure, and shown in plain words where the user acts.
- **No dead ends:** every failure state offers the truthful fallback (self-report labeled reported, or candidate
  receipt proof under D-475) and the seeker's own application link.

## 7. What "done" means and how this relates to D-179 verification

- This feature produces one new truthful state: **"Sent to <Company>'s <Provider> as your referral"** — set only
  after the provider's API returns the created application/referral with the referrer attributed (Greenhouse
  `referrer_id` / Ashby `creditedToUser`). It does not call that "ATS-confirmed completion"; a referral is not an
  interview or a hire (D-179).
- Later verification (separate rows, not this design's build scope) can use the provider reads/webhooks already
  listed (`application.info`/`applicationUpdate`/`candidateStageChange`/`candidateHire` for Ashby; the scoped
  Greenhouse application read or employer webhooks) to mark a completion ATS-verified only where the employer's
  agreement and both people's consent allow it; any money/reward coupling would need a new owner decision, and D-179
  says self-report is never treated as ATS-verified.
- Acceptance for the build rows: red-first contract and fixture tests; real-MySQL migration apply-twice for the
  store; cross-user/cross-company denial tests; adapter tests against recorded-shape fixture responses (no live
  calls); a composed sandbox proof with an employer-consented Greenhouse or Ashby sandbox connection; 1280/390
  captures of every state; exact-head required CI; live readback only after release. **No live employer call,
  outreach, credentials or spend happens in this design row.**

## 8. Build rows this packet splits into

Registered in `docs/plans/assignments.json` by this packet (`syncedTo: D-569`), all `status: todo`, tests first, each
one agent's slice. Switch: `ATS_EMPLOYER_SUBMIT_ENABLED = false` in `shared/atsEmployerSubmit.ts`; false is the
rollback at every row.

1. **`ATS-EMPLOYER-contracts`** (Tier 2, lane `ats-employer-contracts`, no dependency) — strict shared contracts
   and the capability matrix (Greenhouse/Ashby attributed referral; Lever/Workable source-tag only, never labeled a
   referral), connection/consent/submission receipt/truth-label types, closed error codes and the off switch;
   red-first tests. Owns `shared/atsEmployerSubmit.ts`, its test, this packet and `assignments.json`.
2. **`ATS-EMPLOYER-store`** (Tier 1, lane `ats-employer-store`, depends `ATS-EMPLOYER-contracts`) — additive
   `atsEmployerConnections`/`atsEmployerSubmissions` schema, next-free guarded migration and MySQL apply-twice e2e,
   org-scoped store with cross-company isolation, encrypted credential vault (`ATS_CREDENTIALS_KEY`, `.env.example`,
   `src/worker.ts`, config-contract test), consent record, reconcile fields, privacy erasure. Schema code lands only
   after the migration is verified; no live provider call.
3. **`ATS-EMPLOYER-greenhouse`** (Tier 2, lane `ats-employer-greenhouse`, depends `ATS-EMPLOYER-contracts`) —
   Harvest v3 adapter: verified work email → referrer_id, job lookup, `POST /v3/candidates` / `POST
   /v3/applications` with `referrer_id` + `source_id`, narrow-scope client, idempotent retry/reconcile, closed
   errors; fixture tests only.
4. **`ATS-EMPLOYER-ashby`** (Tier 2, lane `ats-employer-ashby`, depends `ATS-EMPLOYER-contracts`) — Ashby adapter:
   `referralForm.info` field paths, `user.list` verified-email → single `creditedToUserId`,
   `referral.create` with `fieldSubmissions`, `referral.list` reconcile and webhook-shaped fixtures; closed errors;
   fixture tests only.
5. **`ATS-EMPLOYER-submit`** (Tier 1, lane `ats-employer-submit-service`, depends `ATS-EMPLOYER-store`,
   `ATS-EMPLOYER-greenhouse`, `ATS-EMPLOYER-ashby`) — orchestration service and session-gated routes: employer
   representative connect/reconnect/disconnect with scopes and consent; seeker consent capture/withdrawal; referrer
   send of an accepted request; truthful receipts and states; per-connection serialization; cross-company and
   cross-user tests; mount only in `server/_core/index.ts`. No money change.
6. **`ATS-EMPLOYER-ui`** (Tier 2, lane `ats-employer-ui`, depends `ATS-EMPLOYER-submit`) — goal-UI referrer send
   card, seeker consent/status, employer connection states; loading/empty/error/offline/retry; "Reported — not
   ATS-confirmed" label preserved; 1280/390 captures; no goal primitive changes.
7. **`ATS-EMPLOYER-release`** (Tier 2, lane `ats-employer-release`, depends `ATS-EMPLOYER-ui`) — flip
   `ATS_EMPLOYER_SUBMIT_ENABLED = true` only after an employer-consented sandbox proof on Greenhouse and Ashby (owner
   agreement; no spending), 1280/390 captures, exact-head required CI and the live check; 24 h Sentry watch follows as
   monitoring only (D-497); false is the one-line rollback.

Not built (and why): Lever and Workable writes (no documented attributed-referral API; see §2.3, §2.4) and any
candidate-facing job-board apply (it is the candidate's own application, not the employee's referral).

## 9. Open questions for the owner (not blocking the design)

1. Employer agreements and any provider/partnership fees are owner-reserved (D-434 (3), D-031); this packet assumes
   the owner signs and pays for nothing itself.
2. Should an employer's agreement allow SkipWait to create an Ashby/Greenhouse *outside* referrer for an employee
   who has no provider user record? Default here: **no** — no credit without an exact verified-email match.
3. Is a candidate-visible "sent to ATS" state enough, or does the owner want an explicit opt-in before every single
   submission (default here: seeker opts in once per request, with exact fields shown, and can withdraw before
   send)?
4. Any future verification/money coupling is out of scope and would need a new decision; D-179's label rules stay.

## 11. Build notes for ATS-EMPLOYER-submit (build-ahead, 2026-12-18)

Written while the row is ahead of its dependencies (D-315). The service and routes cannot compile until
`ATS-EMPLOYER-contracts` (`shared/atsEmployerSubmit.ts`), `ATS-EMPLOYER-store` (`server/atsEmployerStore.ts`) and
the two adapters (`server/atsGreenhouse.ts`, `server/atsAshby.ts`) land on main. This section fixes the boundary the
service expects so the dependency rows and the next session agree; it adds no code.

### Expected dependency surface

- **Contracts (`@shared/atsEmployerSubmit`):** `ATS_EMPLOYER_SUBMIT_ENABLED` (false), `atsEmployerConnectionSchema`,
  `atsEmployerSubmissionConsentSchema`, `atsEmployerSubmissionReceiptSchema`, `atsEmployerTruthLabelSchema`,
  `atsEmployerSubmitErrorCodeSchema`, `atsEmployerConsentIsActive`, `atsEmployerSupportsAttributedReferral`,
  `ATS_EMPLOYER_CAPABILITIES`, `ATS_EMPLOYER_CONSENT_FIELDS`.
- **Store (`server/atsEmployerStore.ts`):** company-scoped connection read/upsert/disconnect (status, scopes, consent,
  credentialRef, lastVerifiedAt); submission row keyed by the unique idempotency key hash with state, closed error
  code, attempt count, provider ids and timestamps; per-connection lease for serialization; consent record
  (approved fields, fields digest, seeker approved/withdrawn timestamps); erasure removes the person's submissions and
  consent. No credential plaintext, resume or form payload in the row.
- **Adapters (`server/atsGreenhouse.ts`, `server/atsAshby.ts`):** narrow-scope client; verified work email → single
  provider referrer/user id (ambiguous or missing → `referrer_not_matched`); job lookup inside the connected
  workspace (`job_not_found` / `job_closed` / `job_company_mismatch`); attributed create (Greenhouse
  `referrer_id` + `source_id`; Ashby `referral.create` with `creditedToUserId`); read-back reconcile; closed error
  codes only. Lever and Workable are never written (`provider_unsupported`).

### Routes (session-gated; mounted only in `server/_core/index.ts`; 404 before body parsing/identity while off)

- **Employer representative (verified work email at the company domain, employer/admin role):**
  `GET /api/employer/ats/connections`, `POST /api/employer/ats/connections` (connect/reconnect with scopes and
  consent), `POST /api/employer/ats/connections/:connectionId/disconnect`. Company scope comes from the server
  identity, never the body; a SkipWait referrer cannot connect for their employer.
- **Seeker (request owner):** `GET /api/company-referrals/:requestId/ats-consent`,
  `POST /api/company-referrals/:requestId/ats-consent` (approve the exact fields), `POST .../ats-consent/withdraw`.
- **Referrer (accepted request's referrer):** `GET /api/company-referrals/:requestId/ats-submit` (truth label and
  receipt), `POST /api/company-referrals/:requestId/ats-submit` (send). The route re-checks the accepted request,
  active claim, both canonical participants, two-way blocks, own-employer exclusion and the referrer's verified work
  email before any provider call.

### Pre-flight order and closed errors

1. Switch on; connection exists and is `active` with every required scope (`connection_not_active`,
   `scope_missing`, `auth_expired`).
2. Provider supports attributed referral (`provider_unsupported` for Lever/Workable).
3. Request is accepted and not withdrawn (`request_not_accepted`).
4. Seeker consent present, active and matching the fields digest (`seeker_consent_missing`).
5. Job belongs to the connected company and is open (`job_company_mismatch`, `job_not_found`, `job_closed`).
6. Referrer's verified work email maps to exactly one provider user/referrer (`referrer_not_matched`).
7. Create; a timeout/5xx leaves `reconcile_pending` and reads back before any second create
   (`duplicate_application` is treated as already sent); 401 → `needs_reauth`, 403 → `scope_missing`,
   429 honours `Retry-After`, 400/422 → `form_field_missing`/`validation_failed`.

### Idempotency, isolation and money

- One submission row per request; idempotency key hash = sha256 of
  `requestId|provider|connectionId|atsJobId`; a replay returns the stored receipt and never re-POSTs. At most one
  in-flight submission per connection (lease).
- Every route is company- or request-scoped from the server identity; tests cover forged request/connection ids
  across users and companies.
- No credit, refund, plan, reward or legal change; the self-report "Reported — not ATS-confirmed" label stays
  available on every failure path.

## 12. Build notes for ATS-EMPLOYER-ui (build-ahead, 2026-12-18)

Dependencies are merged on main: `ATS-EMPLOYER-contracts` (`shared/atsEmployerSubmit.ts`) and
`ATS-EMPLOYER-submit` (`server/atsEmployerSubmit.ts`, `server/atsEmployerRoutes.ts`). This section fixes the
component boundary and the states the UI must cover.

### Components and mount points

- **`client/src/components/referrer-review/AtsSubmitCard.tsx`** (referrer, after acceptance): reads
  `GET /api/company-referrals/:requestId/ats-submit` and renders the truth label from `atsEmployerTruthLabels`
  (`not_connected`, `unsupported_provider`, `referrer_not_matched`, `awaiting_seeker_consent`, `ready_to_send`,
  `sending`, `sent_to_ats`, `failed`, `reconcile_pending`, `reported_by_referrer`). For `ready_to_send` it shows the
  exact fields preview (full name, email, phone only if provided, resume file name, note) and the one action
  **Send referral to <Provider>** (`POST .../ats-submit`); while sending the button is disabled with
  "Sending to <Provider>…". The self-report fallback ("Mark as referred", labeled "Reported by you — not confirmed by
  <Company>'s system") stays available in every failure state. Renders nothing and fetches nothing while
  `ATS_EMPLOYER_SUBMIT_ENABLED` is false.
- **`client/src/components/requests/AtsSubmitStatus.tsx`** (seeker, request status and conversation): reads
  `GET /api/company-referrals/:requestId/ats-consent`; before sending shows the exact field list with **Allow sending
  my application** (`POST .../ats-consent`) and **Not now**; after approval shows the sent-to-ATS status or the
  withdraw action (`POST .../ats-consent/withdraw`); after a send shows "Your referrer sent your application to
  <Company>'s <Provider> as their referral" with the job link and never the referrer's ATS account or email. Keeps
  the reported-not-confirmed line distinct. Renders nothing and fetches nothing while the switch is false.
- **Mount points:** `client/src/pages/conversation/ReferrerConversation.tsx` and
  `client/src/pages/conversation/SeekerConversation.tsx`, beside the existing `AtsProofBadge` after acceptance.
- **Coverage:** add one `docs/plans/GOAL_UI_COVERAGE.md` line per new component (goal tokens only, no primary commit
  added to the page, no goal-primitive change).

### States and copy rules

- Loading skeleton, not-connected/unsupported/not-matched empty states, awaiting consent, ready, sending, sent,
  failed with the closed error copy from `atsEmployerTruthLabels`, reconcile-pending, offline line and a retryable
  error state; no dead ends (D-019, D-153).
- Never "offer", never "the company accepted", never "ATS-confirmed completion"; "Sent to <Company>'s <Provider> as
  your referral" appears only after the provider acknowledged the attributed referral (D-179, D-323).
- 1280 and 390 captures of every state under `design/goal-ui/captures/ats-employer-submit/` once the dependency lands.

## 13. Build notes for ATS-EMPLOYER-release (build-ahead, 2026-12-18)

Written while the row is ahead of its dependency (D-315). Nothing here can run until `ATS-EMPLOYER-contracts`,
`-store`, `-greenhouse`, `-ashby`, `-submit` and `-ui` land on main and the owner-reserved employer agreements and
sandbox access exist (D-434 (3)). This section is the release checklist; it adds no code and flips no switch.

### Prerequisites (all must be true before the flip)

1. `shared/atsEmployerSubmit.ts` and its test are on main with `ATS_EMPLOYER_SUBMIT_ENABLED = false`; the store,
   adapters, submit routes and UI rows are done and green on main.
2. An employer-consented **Greenhouse** sandbox connection and an employer-consented **Ashby** sandbox connection
   exist for the proof (owner agreement; no live employer call, outreach, credential or spend happens in a session).
3. The composed sandbox proof passes for both providers: connect → seeker consent → referrer send → truthful
   `sent_to_ats` receipt with the provider reference → read-back reconcile; failure paths (auth_expired,
   scope_missing, job_closed, referrer_not_matched, seeker_consent_missing, rate_limited, provider_unavailable,
   duplicate_application) show the closed copy and keep the self-report fallback.
4. 1280 and 390 captures of every state exist under `design/goal-ui/captures/ats-employer-release/` (referrer card,
   seeker consent/status, employer connection states, failure and reconcile states).
5. Exact-head required CI is green on the flip commit and the live release is healthy.

### Flip and rollback

- Flip `ATS_EMPLOYER_SUBMIT_ENABLED = true` in `shared/atsEmployerSubmit.ts` and pin it in
  `shared/atsEmployerSubmit.test.ts`; no other runtime change in the release PR.
- Rollback is the one-line switch back to `false`: the routes answer 404 and both UI components render nothing;
  existing provider records stay with the employer, and SkipWait's receipts remain readable only through the
  ordinary request pages.
- After the flip: live readback on the canonical origin (switch on, routes answer, signed-out 401, dark states gone),
  then the 24 h Sentry watch as monitoring only (D-497); it keeps nothing open.
- No money, credit, reward, login or legal change; employer agreements and any provider/partnership fees stay with
  the owner (D-434 (3)).

### Release record (December 19, 2026)

- `ATS-EMPLOYER-release`: done — ZCode · 6694 — 2026-12-19 — branch `agent/queue/ats-employer-release`, PR #3255 — all six dependency PRs are merged on main (#3190, #3264, #3256, #3262, #3252, #3253); flipped `ATS_EMPLOYER_SUBMIT_ENABLED = true` in `shared/atsEmployerSubmit.ts` and its test pin (false is the one-line rollback). Proof `design/goal-ui/captures/ats-employer-release/PROOF.md`: `proof.mjs` 86 checks on the real built server + real MySQL 8 (`skipwait_atsrelease_proof`, schema cloned from the prepared e2e schema) + the real store/vault/adapters, with only the Greenhouse OAuth/Harvest v3 and Ashby HTTP endpoints answered by a local simulator implementing the documented shapes: employer connect (minimum scopes, consent record, sealed credential, cross-company denial), Greenhouse and Ashby seeker consent → referrer send → truthful `sent_to_ats` receipt with provider reference → replay without a second create, every closed failure path (auth_expired, scope_missing, job_closed, referrer_not_matched, seeker_consent_missing, rate_limited, provider_unavailable, duplicate_application, form_field_missing, job_company_mismatch, request_not_accepted, withdrawal, changed values, revoked connection), and Ashby read-back reconcile through `referral.list`. `capture.mjs`: 34 real-page captures (17 states × 1280/390) in `design/goal-ui/captures/ats-employer-release/`, 0 overflow, 0 axe WCAG 2.2 AA findings, 0 console errors, 56 unrelated expected 404 probes audited by path (`results.json`). Found defect (recorded, follow-up row `ATS-EMPLOYER-429-retry`; outside this row's owns): a Greenhouse 429 before any write leaves `reconcile_pending/rate_limited`, but the retry claims the row (clearing `errorCode`) and answers `reconcile_pending/provider_unavailable` instead of retrying the create; no duplicate create ever happens. The provider boundary was locally simulated — no live provider call, real employer credential, signed employer agreement, real person, payment or spend occurred; the owner-reserved real employer agreement and live Greenhouse/Ashby sandbox workspace remain owner-coordinated (D-434 (3)), and there is no employer-connection UI in this feature (connection states are API-only and proven in `proof.mjs`). No money, credit, reward, login, price, legal, schema, migration, dependency or env-key change.

## 10. Sources (read 2026-12-18)

- Greenhouse Harvest v3: <https://harvestdocs.greenhouse.io/> (index <https://harvestdocs.greenhouse.io/llms.txt>),
  <https://harvestdocs.greenhouse.io/reference/post_v3-applications.md>,
  <https://harvestdocs.greenhouse.io/reference/post_v3-candidates.md>,
  <https://harvestdocs.greenhouse.io/reference/get_v3-referrers.md>,
  <https://harvestdocs.greenhouse.io/reference/post_v3-referrers.md>,
  <https://harvestdocs.greenhouse.io/reference/get_v3-users.md>,
  <https://harvestdocs.greenhouse.io/reference/get_v3-jobs.md>,
  <https://harvestdocs.greenhouse.io/reference/get_v3-sources.md>,
  <https://harvestdocs.greenhouse.io/docs/authentication.md>,
  <https://harvestdocs.greenhouse.io/docs/api-rate-limiting.md>,
  <https://harvestdocs.greenhouse.io/docs/harvest-partner-oauth.md>; Harvest v1/v2 deprecation banner:
  <https://docs.greenhouse.io/harvest.html>.
- Ashby: <https://developers.ashbyhq.com/llms.txt>, `.../reference/referralcreate.md`, `.../reference/referrallist.md`,
  `.../reference/referralforminfo.md`, `.../reference/applicationformsubmit.md`, `.../reference/userlist.md`,
  `.../reference/authentication.md`.
- Lever: <https://hire.lever.co/developer/documentation> (Apply to a posting, Create an opportunity, Referrals,
  OAuth/authentication, rate limiting).
- Workable: <https://workable.readme.io/llms.txt>, <https://workable.readme.io/reference/job-candidates-create.md>,
  <https://workable.readme.io/reference/update-candidate.md>,
  <https://workable.readme.io/reference/generate-an-access-token.md>.
- Repo context: `docs/plans/D-179-ats-referral-validation.md`, `shared/atsReferralProof.ts`,
  `server/careersSiteDetect.ts` and `server/boardDiscovery.ts` (existing Greenhouse/Lever/Ashby/Workable job-board
  detection, read-only job feeds), `docs/plans/DESK-strategy.md`.

## Status

- ATS-EMPLOYER-contracts: done — 0f4f9ed37 — verified 2026-12-23 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · 9753 against main `54caaa8e4` — [#3190](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3190) (head `e272d5875`) is merged as `0f4f9ed37`, an ancestor of main; its exact-head required CI passed on `e272d5875` (typecheck, three unit shards, unit+component+route, e2e journeys, production build, queue gate, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On main `shared/atsEmployerSubmit.ts` carries the capability matrix (Greenhouse and Ashby `attributed_referral`; Lever and Workable `source_tag_only`, never labeled a referral), employer connection and two-sided consent, submission receipt, truth-label schemas and closed error codes; `ATS_EMPLOYER_SUBMIT_ENABLED` is `true` since ATS-EMPLOYER-release (false is the one-line rollback). Focused suites `shared/atsEmployerSubmit.test.ts` (20), `server/atsEmployerRoutes.test.ts` (9) and `server/atsEmployerSubmit.test.ts` (24) pass 53/53. Live API `a4f3ebfaa`: `/api/health/ready` answers 200 ready and `/api/employer/ats/connections`, `/api/company-referrals/1/ats-consent` and `/api/company-referrals/1/ats-submit` answer 401 `Sign in to continue.` (mounted, auth-guarded). Prior implementation evidence (new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · ea00, 2026-12-18): `shared/atsEmployerSubmit.ts` + 20 red-first tests; check 0, token audit OK, migration lint OK, deploy triggers OK, build 0; full vitest 23,080 passed / 59 skipped with 3 macOS-host script failures outside this diff.
- ATS-EMPLOYER-store: done — 182e32d24 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 397e — 2026-12-18 — branch agent/queue/ats-employer-store, [PR #3264](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3264) — migration 0174_ats_employer_submit.sql (guarded two tables, real-MySQL apply-twice/drift 5/5), Drizzle/reconcile models, AES-256-GCM vault on ATS_CREDENTIALS_KEY (.env.example + src/worker.ts + config contract), org-scoped connection/credential/consent/receipt/lease store and privacy erasure; dependency ATS-EMPLOYER-contracts merged (PR #3190), adapted with shared-contract compatibility test; 249+ focused tests + migration e2e 5/5 green; check/build/audits OK; exact-head required CI and live check pending.
- ATS-EMPLOYER-ashby: built — f34cfef93 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · e37e — 2026-12-18 — branch agent/queue/ats-employer-ashby — [PR #3256](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3256): `server/atsAshby.ts` + 18 fixture tests (Basic auth allowlist, referralForm.info field paths, user.list exact verified-email match, referral.create attribution/closed errors, referral.list reconciliation and referralCreate webhook parsing); latest main merged (ATS-EMPLOYER-contracts PR #3190 and ATS-EMPLOYER-store PR #3264 landed) with the packet status conflict resolved; required exact-head CI and live proof pending; no live call, credential or switch change.
- ATS-EMPLOYER-greenhouse: built, main merged for landing — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · a8bf (conflict resolution: CEO review D-623) — 2026-12-19 — branch agent/queue/ats-employer-greenhouse, [PR #3262](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3262) — `server/atsGreenhouse.ts`: Harvest v3 token client (client credentials + optional sub), 7-scope check with optional `harvest:referrers:create`, exact verified-work-email → active user → single referrer_id (never guesses or creates an outside referrer), open-job lookup, visible SkipWait source lookup across paginated lists, `POST /v3/candidates` or stored-candidate `POST /v3/applications` with `referrer_id`/`source_id` and success only when the provider echoes the referrer, closed error mapping (401/403/404/409/422/429/5xx/timeout, Retry-After, field name only), and `GET /v3/applications` reconcile read-back; 27 fixture tests pass (no live call), `pnpm check`, token audit, migration lint, deploy triggers and build pass; full vitest 23,494 passed/59 skipped with the 3 known macOS script flakes and 5 parallel flakes passing alone (159/159). Its only main conflict was this shared status list; the code merged clean, every error-code string it uses is in `shared/atsEmployerSubmit.ts`'s closed set, and the submit service maps them exactly as it does the landed Ashby adapter's. Required exact-head CI on the merged head and the landing follow; no switch, live call, credential or external-referrer-by-name change.
- ATS-EMPLOYER-submit: in progress — takeover — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch `agent/queue/ats-employer-submit-service`, [PR #3252](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3252) — build-ahead (D-407 (4)): current `origin/main` `2169800c8` merged into the draft cleanly and the §11 service boundary/route plan kept; `ATS-EMPLOYER-contracts`, `ATS-EMPLOYER-store` and `ATS-EMPLOYER-ashby` are merged on main while `ATS-EMPLOYER-greenhouse` is still a draft, so the service and routes still cannot compile on main; no code added in this takeover; draft only, never landed or marked done until the dependencies land.
- ATS-EMPLOYER-submit: done — 1265fc1bb — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 2655 — 2026-12-19 — branch agent/queue/ats-employer-submit-service, [PR #3252](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3252) — §11 built on merged main: server/atsEmployerSubmit.ts (employer representative company derived from the verified work email and directory; connect/reconnect/disconnect with capability scopes and consent; seeker exact-field consent digest and withdrawal on the single submission row; referrer truth label/preview and idempotent send with pre-flight company/workspace/block/own-employer/referrer-work-email checks; Greenhouse + Ashby dispatch through the sole-provider adapters with closed failure mapping, per-connection lease and reconcile-before-retry) and server/atsEmployerRoutes.ts (8 session-gated routes, early 404 gate before body parsing/identity while ATS_EMPLOYER_SUBMIT_ENABLED=false, private no-store, mounted only in server/_core/index.ts). 32 new tests: server/atsEmployerSubmit.test.ts (23) + server/atsEmployerRoutes.test.ts (9); all 109 ATS-suite tests pass; `pnpm check` 0. No schema, migration, dependency, env, price, money, login, identity, privacy or legal-text change; switch stays false. Exact-head CI, landing and live check follow.
- ATS-EMPLOYER-ui: done — f890323d8 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0896 — 2026-12-19 — branch `agent/queue/ats-employer-ui`, [PR #3253](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3253) — built on merged main: `client/src/components/referrer-review/AtsSubmitCard.tsx` (truth label from `atsEmployerTruthLabels`, exact-fields preview, one idempotent send, closed failure copy, reported-by-you fallback) and `client/src/components/requests/AtsSubmitStatus.tsx` (exact available fields, Allow / Not now, withdraw, truthful sent/failed/reconcile states, job link), mounted after acceptance in `ReferrerConversation.tsx` and `SeekerConversation.tsx` beside `AtsProofBadge`; both render nothing and fetch nothing while `ATS_EMPLOYER_SUBMIT_ENABLED` stays false. 20 component tests + boundary 82/82 + conversation suites 52/52 + `pnpm check` 0; 32 captures (16 states × 1280/390) in `design/goal-ui/captures/ats-employer-submit/` with `PROOF.md` and `results.json` (overflow 0, console errors 0); coverage lines in `GOAL_UI_COVERAGE.md`. The `ready_to_send` caption says `<Company>’s employee referral rules apply` instead of promising a bonus (D-153/D-040). No schema, migration, route, switch, env key, dependency, price, money, login, identity, privacy or legal-text change; exact-head CI, landing and live employer-consented send proof belong to landing/`ATS-EMPLOYER-release`.
- ATS-EMPLOYER-release: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch `agent/queue/ats-employer-release` — build-ahead (D-315): dependency `ATS-EMPLOYER-ui` is not done and `ATS-EMPLOYER-contracts`/`-store`/`-greenhouse`/`-ashby`/`-submit` are not on main, so the switch flip, sandbox proof, captures and live readback cannot run yet; draft only, never landed or marked done until the dependencies land and the owner-reserved employer agreements/sandbox access exist.
- ATS-EMPLOYER-release: done — ZCode · 6694 — 2026-12-19 — branch `agent/queue/ats-employer-release`, PR #3255 — flipped `ATS_EMPLOYER_SUBMIT_ENABLED = true` in `shared/atsEmployerSubmit.ts` (test pin updated; false is the one-line rollback) after the composed proof and 34 captures: see `design/goal-ui/captures/ats-employer-release/PROOF.md` (86 checks, 0 overflow/a11y/console errors). Found defect recorded as follow-up row `ATS-EMPLOYER-429-retry` (Greenhouse 429 retry wedges at reconcile_pending; no duplicate create). No money, credit, reward, login, price, legal, schema, migration, dependency or env-key change; exact-head CI, landing and live readback follow.
- ATS-EMPLOYER-429-retry: done — 01391dc50 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0896 — 2026-12-19 — branch `agent/queue/ats-employer-429-retry` — `sendReferral` now carries the pre-claim `errorCode` into `dispatchGreenhouse` so a Greenhouse 429 before any write retries the create afresh instead of wedging at `reconcile_pending/provider_unavailable`; the ambiguous 5xx path still keeps `reconcile_pending` and never duplicates. Red-first `server/atsEmployerSubmit.test.ts`: the new 429 → retry test failed with `reconcile_pending/provider_unavailable`, then passed; focused ATS suites 78/78; `pnpm check` 0. Release proof re-run on the built server + real MySQL 8 (`proof.mjs`): 89/89 checks, 0 defects; 429 retry now posts exactly one candidate create, makes no reconcile read, settles `sent`/`sent_to_ats` with its provider reference and replays without a second create; PROOF.md defect note updated. No schema, migration, route, price, money, login, identity, privacy or legal-text change.
