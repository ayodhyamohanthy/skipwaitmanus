# VOUCH-evidence release proof (2026-12-18)

Session: `new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 0ebf` (takeover from `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d436`)
Branch: `agent/queue/vouch-evidence`, PR #3240 (packet `docs/plans/VOUCH-evidence.md`, D-572)
Switch: `VOUCH_EVIDENCE_ENABLED = true` in `shared/vouchEvidence.ts`; setting it `false` is the one-line rollback (evidence/employer routes answer 404, both review surfaces and the settings/composer/intro-call entries render nothing, send refuses any `evidence` field with `400 evidence_unavailable` before side effects).

## Environment

- Real server: `dist/index.js` built from this branch with `pnpm build` (Node v22.21.1, `NODE_ENV=test`, `TZ=UTC`, dev-auth plane because no WorkOS keys, fictional accounts only), real built client, real MySQL 8.0.46 in a throwaway database `skipwait_vouchproof` whose 185-table schema was cloned from the already prepared local e2e schema (including the 0173 VOUCH tables; this row adds no migration). No real person, employer, payment, email or AI provider was reached.
- Fictional fixture per width and run: seeker `vouch.seeker.<suffix>@mail.test`, referrer `vouch.referrer.<suffix>@example.com` verified at `example.com`, saved past employer `Northwind Past Labs` at `acmepast.prooffixture`, job link `https://example.com/`. The referrer session completed the real D-057 work-email step-up through `e2e/openReferralsStepUp.ts` (in-process code outbox).
- Simulated external boundaries only (all inside `capture.mjs`, real server code runs):
  - **ZeptoMail HTTP**: the real ZeptoMail request builder ran; the outbound `https://api.zeptomail.com/v1.1/email` call was answered by a local Node preload shim that recorded the recipient, subject and body in `/tmp`. The 6-digit code was read from the captured subject; no email left the machine.
  - **DNS MX for the fictional work domain**: the same preload shim returned a fixture MX for `*.prooffixture` (the real `hasDeliverableMailDomain` check still runs; a bare `.example` domain is refused by its reserved-domain rule).
  - **AI provider**: a local OpenAI-compatible HTTP server at `127.0.0.1` answered `/v1/chat/completions`. The real `routeChat`/`admitAiProviderAttempt` path sent one request per request with `model: "gpt-5.4-mini"`, `max_completion_tokens: 700`, both inputs labelled untrusted data, and a fixed valid JSON brief came back (the brief text is a fixture, not real model output).
- Local-only browser noise filtered by exact text/route and recorded in `results.json`: the local Express server applies `server/securityHeaders.ts` CSP (stricter than the production Pages middleware in `functions/_middleware.ts`), and WorkOS is absent locally, so 504 browser messages across the 3 widths were CSP inline style/script/font blocks, the `VITE_WORKOS_CLIENT_ID is not set` dev-plane warning, or the WorkOS-absent `/api/account/sessions` 503. In addition, 6 expected 404 responses were audited by path: one `/api/company-referrals/:id/preview` per width (existing `threadApi.loadThread` fallback probe after acceptance) and one `/api/giving-card/request/:id` per width (renders nothing for a non-opted-in referrer). Any other console error, 404 or 5xx fails the proof.

## Composed journey (seeker → referrer) at 1280, 390 and 320

Each width used fresh accounts, request and suffix. Database assertions ran against real rows; HTTP assertions parsed real responses.

1. **Seeker verifies a past employer in Settings** — `/settings?section=account`, click **Add a past employer**, enter `Northwind Past Labs` + work email, **Send verification code** (POST 200, captured email contains the 6-digit code), enter the code and **Verify work email**. The list shows `Northwind Past Labs · acmepast.prooffixture · verified 2026-12-18` and the exact note "SkipWait confirmed control of an email address at this domain on this date. It does not confirm a job title, dates or current employment." `GET /api/seeker/verified-employers` returns `{id, companyName, emailDomain, verifiedAt, createdAt}` and never the raw work-email address.
2. **Seeker sends with evidence in the real composer** — `/ask`: job link `https://example.com/`, DOCX resume uploaded through the real chunked/encrypted upload, three reasons, pinned showcase piece selected, the verified past employer ticked, AI summary consent unchecked by default then ticked. The observed `POST /api/company-referrals` body carried `evidence: {pastEmployerIds:[id], aiBriefConsent:true}` and `workItemIds:[id]` and no raw work email. The server answered 201 with a request id; `askPastEmployers` snapshotted the employer, and `askEvidenceBriefs` started `pending`.
3. **Referrer opens the queue request** — the verified `example.com` referrer opens `/queue?request=:id`. The first authorized evidence read triggered the single AI brief generation (polled until `ready`; exactly one provider call per request). The shared `VouchEvidence` section rendered once: pinned work (the send-time snapshot), the verified past employer (`Northwind Past Labs · acmepast.prooffixture · 2026-12-18`) with the exact note, and the AI summary with "Written by an AI model from the resume and job post. It can be wrong. The resume itself stays locked until you accept." The response and DOM carried no work email, seeker name or resume filename before acceptance.
4. **Claimed review card** — after the real claim, `/referrer?request=:id` shows `FitPacket` plus the same shared evidence section; still no seeker name or resume filename. Choosing **Profile match** and **Approve referral** posted `POST /review` with `vouchBasis: "profile_match"`; the row became `approved` with the referrer id.
5. **Accepted conversations** — both the referrer (after **Message Job Seeker**) and the seeker (`/conversation/:id`) show **Suggest a 15-min call** with "Fills the message box. Nothing is sent until you press Send." Clicking it filled the Message box with an editable draft matching `^Would a 15-minute intro call help\? I can do .+ or .+ \([^)]+\)\. I'll send a meeting link when you pick one\.$`; zero POSTs to the conversation route occurred and no message was sent.

## Checks

`design/goal-ui/captures/vouch-evidence/results.json` records every capture: 24 states across 3 widths, each `overflow: 0`, `a11y: []` (axe tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`), `consoleErrors: []`, `pageErrorsOr5xx: []`. AI provider calls: 3 (one per request). Expected 404 probes: 6 (2 per width, as listed above). Filtered local-environment messages: 504 (counted, as explained above).

## Defects found and fixed by the composed proof

- `client/src/pages/goal/settings/VerifiedEmployersSection.tsx`: the code-send reply parser was a strict `{verificationId}` object while the server returns `{sent, verificationId, emailDomain, expiresAt}`, so a successful send showed "We could not send the verification code." It now reads the required id and strips additive fields; `verifiedEmployersSection.test.tsx` mocks the full server reply.
- `client/src/components/ask/EvidenceChoices.tsx`: the employer-list option parser was strict over `{id, companyName, emailDomain, verifiedAt}` while the list route also returns `createdAt`, so the settings refetch showed "We could not load your verified employers." It now strips additive fields; the settings test fixtures include `createdAt`.

The browser bundle was rebuilt after each fix; both failures were reproduced live before the fix and the full journey passed after it.

## Rollback / switch-off coverage (unit tests, not a second deployment)

While `VOUCH_EVIDENCE_ENABLED = false`: `server/vouchEvidenceRoutes.test.ts` pins 404 on every evidence/employer route before identity and `400 evidence_unavailable` on send with no creation or charge; `client/src/pages/goal/settings/verifiedEmployersSection.test.tsx`, `client/src/components/ask/evidenceChoices.test.tsx` and `client/src/components/referrer-review/vouchEvidence.test.tsx` pin that each surface renders nothing and makes no request. `shared/vouchEvidence.test.ts` pins the switch at `true`.

## Captures (`design/goal-ui/captures/vouch-evidence/`)

- `seeker-settings-empty-{1280,390,320}.png` — Settings Account with the verified-employers section and honest note before adding one
- `seeker-settings-code-{1280,390,320}.png` — code entry after the real send
- `seeker-settings-verified-{1280,390,320}.png` — verified employer row (company, domain, date)
- `seeker-ask-evidence-{1280,390,320}.png` — composer with pinned work, ticked verified employer and AI consent
- `referrer-queue-evidence-{1280,390,320}.png` — queue detail: pinned work, verified past employer, ready AI summary
- `referrer-claimed-review-{1280,390,320}.png` — claimed review card with FitPacket and shared evidence, locked resume
- `referrer-conversation-intro-call-{1280,390,320}.png` — accepted referrer conversation with the filled draft
- `seeker-conversation-intro-call-{1280,390,320}.png` — accepted seeker conversation with the filled draft
- `results.json` — per-state overflow/axe/console, AI calls, expected 404 probes and local-noise count
- `capture.mjs` — the one-off composed journey runner (see Reproduce)

## Reproduce

```bash
# Local MySQL 8 on 127.0.0.1:3306 (root/e2e) with a prepared `skipwait` schema, then clone its schema:
mysql -h 127.0.0.1 -u root -pe2e -e "DROP DATABASE IF EXISTS skipwait_vouchproof; CREATE DATABASE skipwait_vouchproof CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
mysqldump -h 127.0.0.1 -u root -pe2e --no-data --skip-add-drop-table --skip-comments --skip-triggers skipwait \
  | mysql -h 127.0.0.1 -u root -pe2e skipwait_vouchproof

pnpm build   # with VOUCH_EVIDENCE_ENABLED = true
PROOF_DB_URL=mysql://root:e2e@127.0.0.1:3306/skipwait_vouchproof \
  node design/goal-ui/captures/vouch-evidence/capture.mjs   # Node >= 22.12
```

This is local sandbox proof, not production acceptance. Exact-head required CI, protected landing and the canonical live readback remain separate and are reported in the PR/`--report` note (D-520, D-547).
