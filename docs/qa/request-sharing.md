# Request sharing QA proof (SHARE-qa, D-507)

Packet: `docs/plans/SHARE-waiting-request.md` §6 step 6. Switch: `REQUEST_SHARING_ENABLED = false`; this row does not activate sharing, post publicly, charge real money or change a production setting.

## What was proved

`e2e/request-sharing.e2e.ts` runs five composed cases against real MySQL, the real request-share store/eligibility/routes, the real referrer session gate and the real React screens. Where sharing must be on, the switch is forced on only inside the isolated QA process/Vite transform; the shipped switch stays false.

1. **Owner preview, create, replay, cap and public lifecycle** — explicit preview text and digest; a changed digest (`preview_changed`) returns 409 and takes no cap slot; create returns the canonical link; replay (`already_created`) returns no URL/token; a second create while active returns `link_active`; the public landing exposes only company/role with `private, no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow, noarchive` and no token/seeker/job-text canary; resolve is 401 signed out, 403 `work_email_code_required` without a work-email-code session through the real `installReferrerSessionGate`, `not_available` for a wrong-company account, and `review` with `/queue?request=<id>` for the same-company work-code session; owner metadata is active and token-free; revoke is immediate and idempotent; public reads/resolve/create/revoke move no ledger row, request status or transition event.
2. **Honest request states and denials** — waiting and held resolve dynamically; a 31-day-old waiting request resolves `awaiting_reconfirm`; a prior pass keeps the request waiting for someone else; missing/unsafe role evidence becomes `an open role` in both preview and created post; own-employer sharing is refused; a two-way block hides the public page and resolve (`not_available`) while blocked.
3. **D-507 publication binding** — moving `delta-move.example` to another listed company closes the token (public 404, resolve `not_available`) and owner metadata reports `publicationCurrent: false`; renaming the company does the same. The previewed text is byte-for-byte the created `text` and the UI textarea.
4. **Real UI at 1280/390/320** — the real `/requests` share sheet previews and creates through the real API proxy, shows the created link, reopens with active metadata and no token recovery, revokes and creates again; the public `/request-share/:token` page shows only the safe facts, a generic title with no token, work-email sign-in with returnTo, and the referrer continues to `/queue?request=<id>`.
5. **Real-server composed journey** — on the prepared local `skipwait` database with a unique fictional suffix: public landing/resolve while waiting; `openCompanyReferralAvailability` hands the waiting ask to the verified employee and charges once under `ask-delivery:<requestId>#1`; repeating availability charges nothing extra; the work-code resolve returns normal review; `listCompanyReferralInbox` lists the ask; before acceptance and after claim the seeker name is null and `getAccessibleReferralAttachment` is undefined; acceptance grants document access; revoking the grant locks documents again; a claimed decline (`role_not_a_fit`) keeps the charge spent and writes the pass row; a claimed ask cannot be withdrawn; an allocated unclaimed ask withdraws and refunds exactly its one credit; a never-delivered waiting ask withdraws with no charge. All seeded rows and sharing rows are cleaned up in `finally`.

## Commands and results

Isolated MySQL + browser suite (local prepared MySQL 8, `E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait`):

```
pnpm exec playwright test -c e2e/playwright.config.ts e2e/request-sharing.e2e.ts
# 5 passed (7.3s) on the final local run; the same file also ran with an isolated throwaway config
pnpm check
node scripts/design-token-audit.mjs
bash scripts/lint-deploy-migrations.sh
node scripts/check-deploy-triggers.mjs
```

Captures written to `design/goal-ui/captures/request-sharing/`:

- `share-preview-1280.png`, `share-preview-390.png`, `share-preview-320.png` — owner preview before create.
- `share-created-1280.png`, `share-created-390.png` — created link with byte-identical share text.
- `share-landing-1280.png`, `share-landing-390.png` — public trailing landing with safe facts and work-email continuation.

Before the local suite, the same MySQL instance still held the earlier SHARE-ui/QA data from `e2e/request-sharing-store.e2e.ts`; the new file creates and drops its own `sw_share_qa_*` database and cleans its real-server rows.

## Live dark pre-release probe

Manual-dispatch mode `request-sharing` in `.github/workflows/live-qa.yml` runs `scripts/live-qa-request-sharing.mjs`. It is read-only (no sign-in, share link, request, post, spend or ledger call), checks release identity, all six routes answer the early 404 `not_available` gate with safe token headers, and `/request-share/<token>` returns the shell with no token in title/head. Once sharing appears enabled it exits red and hands off to the D-393 demo-only enabled journey owned by release acceptance; it never claims that journey passed.

Local run against canonical `https://skipwait.me` on 2026-12-17:

```
LIVE_QA_TRIGGER=workflow_dispatch node scripts/live-qa-request-sharing.mjs
# release ok — api 609b9fa2 web 49cf6451
# public-token-route-off, resolve-route-off, owner-preview-off, owner-metadata-off,
# owner-create-off, owner-revoke-off, public-shell-no-token-facts, no-writes: all ok
```

## Not proved here / remaining

- The enabled live journey on D-393 demo accounts (public landing → work-email code → inbox → native decision on the deployed sandbox) is owned by the release acceptance after `REQUEST_SHARING_ENABLED` is flipped; sharing remains off in this row. The live probe only proves the dark gate.
- The browser test keeps non-sharing endpoints stubbed (`auth.me`, `/api/company-referrals/mine`, device-prompt availability) so it can render the real pages without a full seeded app; all `/api/company-referrals/:id/share-link*` and `/api/request-shares/*` calls go to the real route/store code.
- The local harness does not test a real inbound email provider or payment provider; no real payment, public post or external contact is made.
- Required CI, full Vitest, build and landing checks run on the PR; production deployment of any changed doc/workflow/script does not enable sharing because `shared/requestSharing.ts` still exports `false`.

## Release acceptance: enabled D-393 demo journey (SHARE-waiting-request)

`REQUEST_SHARING_ENABLED = true` (rollback: `false`). The manual `request-sharing` Live QA mode in `.github/workflows/live-qa.yml` now runs the D-393 demo-only enabled journey when the public token route is no longer the early 404 gate, using the masked demo passwords:

1. Demo seeker and demo referrer sign in through `/api/auth/reviewer/sign-in`; identities are re-verified.
2. The demo seeker creates a fresh sandbox request (free allowance, validated Wipro sandbox company, demo resume, replay-safe key).
3. Owner preview returns the exact public text and `publicationDigest`; create returns the one-time link.
4. The anonymous public landing answers `state: "open"` with only company and role, `private, no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive`, and no token in the body.
5. The demo referrer resolves the token with the work-email-code session to `/queue?request=<id>` and accepts with the honest vouch answer.
6. The owner revokes; the public landing answers 404 `not_available` and resolve answers `not_available`.
7. Cleanup steps back the accepted request and withdraws it; the run confirms the request is withdrawn.

No external post, real employee contact or real-money QA. The dark probe stays in place while sharing is off.

### Enabled live journey result

Manual `live-qa.yml` mode `request-sharing` [run 50257568032](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50257568032) completed **success** on release API `6f858f80` / web `14c09a99` (contains `f48dc54d` and the script fixes `cb3643b8`, `f8fecb5d`, `0285c9d2`):

- `demo-sign-in` ok; `request-created` ok (request 190); `owner-preview` ok (HTTP 200); `owner-create` ok (HTTP 201 created).
- `sandbox-anonymous-hidden` ok (HTTP 404, D-393 sandbox isolation); `public-landing` ok (HTTP 200, only company/role with `private, no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive`, no token).
- `referrer-resolve` ok (HTTP 200 `review`); `referrer-claim` ok (HTTP 200); `referrer-accept` ok (HTTP 200).
- `owner-revoke` ok (HTTP 200); `revoked-link-closed` ok (landing HTTP 404; resolve `not_available`); `cleanup` ok (request 190 withdrawn).

The 24 h scoped Sentry watch follows the flip as monitoring (D-497).
