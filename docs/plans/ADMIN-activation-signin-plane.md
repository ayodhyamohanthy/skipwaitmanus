# ADMIN-activation-signin-plane: the activation funnel "Signed in" step counts referrer sign-ins as seeker sign-ins

| Field | Value |
|---|---|
| Task / tier | `ADMIN-activation-signin-plane` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-activation-signin-plane` / `agent/queue/admin-activation-signin-plane` |
| Depends on | none |
| Checked | main `ad00f0649`, D-643 |

## Why

The D-054 activation funnel (`GET /api/admin/flow-health` → `health.activationFunnel`) is the
seeker activation funnel: visit → sign-in → ask drafted → request sent → seen by a verified
referrer → accepted → referred (D-054; `shared/activationFunnel.ts:5-17`). Its "Signed in" step
counts every successful auth event in `ACTIVATION_SIGN_IN_ACTIONS`, whatever plane recorded it:

- `ACTIVATION_SIGN_IN_ACTIONS` (`shared/activationFunnel.ts:26-33`) includes
  `auth.password_sign_in`, `auth.password_sign_up`, `auth.social_sign_in`,
  `auth.seeker_email_code`, `auth.work_email_code_verified` and `auth.passkey_sign_in`.
- `parseMetadata` (`shared/activationFunnel.ts:101-112`) reads only `reason`, `emailKey` and
  `maskedEmail`; it drops `plane`, though `recordAuthEvent` writes `metadata.plane`
  (`server/authEvents.ts:180-184`).
- Referrers record `plane: "referrer"` on their sign-ins: `server/_core/otpLogin.ts:70-72` records
  `auth.work_email_code_verified` with `plane: "referrer"` on every verified work-email code;
  `server/_core/referrerPassword.ts:78-80` records work-email password sign-ins with
  `plane: "referrer"`; `server/_core/passkeyReferrer.ts:174` records referrer passkey sign-ins with
  `plane: "referrer"`. Admin/reviewer events record their own planes.
- Seeker sign-ins record `plane: "seeker"`: `server/_core/passwordResponses.ts:151`,
  `server/_core/seekerEmailCode.ts:61`, `server/_core/passkeyLogin.ts:143` and
  `server/_core/workosAuth.ts:626` (social).
- `buildActivationFunnel` (`shared/activationFunnel.ts:136-152`) filters only outcome, action and
  the window, then parses metadata for `check_email`; it never checks `plane`. Every referrer who
  verifies a work-email code, signs in with their work-email password or a referrer passkey joins
  the "Signed in" person set, while the next measured step "Request sent" counts seeker requests
  only. On a window with 10 seeker sign-ins, 10 referrer code sign-ins and 5 requests the panel
  reports 20 signed in and a 25% conversion to request sent; the seeker figures are 10 and 50%.

The existing activation funnel tests (`shared/activationFunnel.test.ts`) pin sign-in counting from
`actorUserId`/`emailKey`/`maskedEmail` and anonymous events but never give a sign-in event a
referrer/admin plane. The separate lifetime four-number funnel is a different block (D-637).

The administrator-only flow-health endpoint was not read live by a session; the finding is proven
from the checked code paths and event writers.

## What to build (`owns`)

- **`shared/activationFunnel.ts`**: parse `plane` in `parseMetadata`; in the sign-in person loop
  count only seeker-plane events:
  - `plane === "seeker"` → count (when the action is in the set, outcome success, in window, and
    not the seeker email code's `check_email` send);
  - `plane` present and not `"seeker"` (`"referrer"`, `"admin"`, `"reviewer"`) → never count;
  - `plane` absent (older rows) → count only actions that are seeker-only by construction:
    `auth.social_sign_in`, `auth.seeker_email_code` (not `check_email`) and
    `auth.password_sign_up`; never count `auth.work_email_code_verified` and do not guess
    `auth.password_sign_in`/`auth.passkey_sign_in` without a plane.
  Keep the distinct-person key (`actorUserId` → `emailKey` → `maskedEmail` → own anonymous
  event), the action set and every other step, window and schema unchanged.
- **`shared/activationFunnel.test.ts`**: red-first cases — a referrer `auth.work_email_code_verified`
  with `plane: "referrer"` does not count; referrer password and passkey sign-ins with
  `plane: "referrer"` do not count; admin/reviewer planes do not count; seeker password, social,
  email-code and passkey sign-ins with `plane: "seeker"` count and keep the existing dedupe per
  person; no-plane legacy social/seeker email code count, no-plane `work_email_code_verified` does
  not; every existing step count stays unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No client copy, API shape, schema, migration, switch, environment
key, dependency, price, money, login, identity, privacy, legal, matching or ranking change.

## 10/10 precheck (D-437)

- **Truth:** the activation funnel's "Signed in" counts seeker sign-ins only, so its conversion to
  "Request sent" is not diluted by supply-side sign-ins; the lifetime funnel is unchanged (D-637).
- **Any admin, desktop or phone:** same `activationFunnel` fields, labels and panel; only the
  sign-in count becomes truthful.
- **Edge states:** events without a plane follow the seeker-only action rule; admin/reviewer and
  referrer planes never count; unknown people still never merge; empty window returns zeros.
- **No new cost or risk:** one metadata field in the existing pure builder; no new query, table,
  route, switch, provider or dependency.
- **Privacy:** aggregate counts only; the plane is a closed enum already stored; no address or id
  leaves the builder.

## Acceptance

- Red-first `shared/activationFunnel.test.ts`: a referrer work-email code sign-in changes the
  `sign_in` count before the fix and not after; all existing activation funnel tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy an administrator readback of
  `GET /api/admin/flow-health` (signed-in runner or owner) shows `activationFunnel` sign-in and
  conversion consistent with seeker sign-ins only.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- `shared/activationFunnel.ts:5-17,26-33,101-112,136-152`;
  `server/authEvents.ts:180-184`; `server/_core/otpLogin.ts:70-72`;
  `server/_core/referrerPassword.ts:78-80`; `server/_core/passkeyReferrer.ts:174`;
  `server/_core/passwordResponses.ts:151`; `server/_core/seekerEmailCode.ts:61`;
  `server/_core/passkeyLogin.ts:143`; `server/_core/workosAuth.ts:626`;
  `shared/activationFunnel.test.ts`.
- D-054 (activation funnel definition), D-393 (plane labels), D-018, D-637, D-437, D-085, D-153.

## Status

- ADMIN-activation-signin-plane: in progress — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — branch agent/queue/admin-activation-signin-plane — red-first tests written (3 failed before the plane filter: referrer/admin/reviewer planes counted, conversion diluted 20 vs 10, legacy no-plane counted 6 vs 3); `parseMetadata` now reads `plane` and the sign-in loop counts only `plane: "seeker"` (legacy no-plane rows count only seeker-only actions: social, seeker email code, password sign-up); `shared/activationFunnel.test.ts` 11/11 and `pnpm check` clean; full gate, PR and admin readback pending.
