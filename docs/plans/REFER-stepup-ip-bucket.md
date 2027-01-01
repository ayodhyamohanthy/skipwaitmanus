# REFER-stepup-ip-bucket: the work-email step-up code limiter refuses a whole office behind one NAT after five sends

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-stepup-ip-bucket` · no dependencies.

**Human:** a verified referrer at an office or campus behind one public address asks for a work-email step-up code; four colleagues asked inside the same ten minutes; the next request is answered 429 `step_up_rate_limited` ("Too many code requests. Wait before trying again.", up to 600 seconds). Nothing in the request distinguishes one abusive caller from the sixth colleague at the same company.

## Evidence (1 Jan 2027; origin/main `484f0e3fbd`; code and issues #7765/#7764 read)

- **The bucket.** `server/referrerStepUpRoutes.ts:150` (production `consumeLimits`) adds `{ key: limiterKey("stepup-ip10m", keys.ip), windowMs: 600_000, limit: 5 }` for a known request IP; an `unknown` address gets no per-IP bucket (`:149-150`, D-491 (2)). The same send also consumes `stepup-email10m` (5 per 10 min) and `stepup-email30s` (1 per 30 s) via `stepUpEmailLimits` (`:63-66`), `stepup-account1h` (10 per hour, `:152`) and `stepup-global1h` (200 per hour, `:153`). A spent bucket answers `429 {"code":"step_up_rate_limited", "error":"Too many code requests. Wait before trying again.", "retryAfterSeconds": ...}` (`:230`).
- **Issue #7765** (open, 31 Dec 2026): an office or campus NAT puts a dozen people behind one public IP; five asking for a step-up code inside ten minutes leave the rest of the building waiting on the same 429 a test helper gets. The other buckets already bound abuse independently of the address; the per-IP bucket is the only one keyed on a shared resource. The issue asks for the bucket's purpose to be decided before choosing a number.
- **Issue #7764** (open, 31 Dec 2026): the e2e push path from one runner address spent the same bucket after five step-up sends in ten minutes, failing referral journeys with the same 429 — a second demonstration that the bucket counts every caller behind one address alike. Its fix (PR #7770) changes e2e fixture source addresses only.
- **Tests today.** `server/referrerStepUp.test.ts` injects `consumeLimits` (`:89`, `:530`) and does not pin the production bucket list; no test gives the per-IP ceiling a value.

## What to build (`owns`)

`server/referrerStepUpRoutes.ts`, `server/referrerStepUp.test.ts`, this packet and its row file.

- **Raise the per-IP step-up send bucket from 5 to 30 per 10 minutes** (`stepup-ip10m`, `windowMs: 600_000`, `limit: 30`). Keep the `unknown`-IP exclusion (no per-IP bucket for an unreadable address, D-491 (2)) and every other bucket, threshold, response wording, status and `retryAfterSeconds` unchanged.
- **Pin the limit list with red-first tests.** Extract the send-limit list into an exported pure helper used by `productionDeps` (or test it directly). In `server/referrerStepUp.test.ts`: thirty different accounts from one known IP within ten minutes are admitted (fails before the change: the sixth is rate-limited); the thirty-first is refused with `step_up_rate_limited` and retry seconds for the 600-second window; an `unknown` IP adds no per-IP key; per-email (5/10 min, 1/30 s), per-account (10/hour) and global (200/hour) limits stay as they are; the existing 429/refund/verify tests stay green.

**Not in scope:** the per-email, per-account and global buckets; verify failure locks; the sign-in OTP plane (`server/workEmailOtp.ts`); the step-up routes' responses; the login rule (D-030/D-406/D-494); e2e fixtures (#7770 owns those); schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new limit-list test asserting 30 sends from one IP are admitted fails before the change (the sixth is refused) and passes after; the 31st-refusal and unknown-IP pins pass after; existing step-up tests stay green.

## Acceptance

- A known office IP admits thirty step-up code sends from distinct accounts inside ten minutes and refuses the thirty-first with `step_up_rate_limited` and the 600-second-window retry seconds; an `unknown` IP gets no per-IP bucket; per-email, per-account and global buckets are unchanged.
- Red-first pins fail before and pass after; `server/referrerStepUp.test.ts` and the focused step-up suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- No change to the sign-in OTP plane, step-up response contract, login rule, e2e fixtures, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer on desk or phone:** a shared-address office or campus is not refused a step-up code because colleagues asked first; a single account still offers only one code each 30 seconds and five each 10 minutes.
- **Truth (D-153):** the 429 sentence and retry seconds stay accurate; the bucket remains a bounded burst guard.
- **Privacy and abuse:** keys stay hashed (`limiterKey`), no address is stored raw or logged; per-email, per-account and global caps still bound abuse.
- **No new cost or risk:** one constant and a pure helper extraction in one route module; no schema, switch, dependency or capture change.

## Sources

- Code on origin/main `484f0e3fbd`: `server/referrerStepUpRoutes.ts:63-66, 148-153, 230`; `server/referrerStepUp.test.ts:89, 530`; `server/workEmailOtp.ts` `consumeLimits`/`refundLimits`.
- Issues: #7765, #7764.
- Decisions: D-491 (2), D-030, D-406, D-494, D-057, D-245, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-stepup-ip-bucket: todo — registered 1 Jan 2027 by CEO review D-2000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000 (D-085, D-515 stand-in — the board's red, blocked and re-sync rows). No build yet.
- REFER-stepup-ip-bucket: built — Claude Code · db76 — 2027-01-01 — takeover of the quiet claim (DeepSeek V4.1 Flash · 6109 pushed only the claim). Step 1 (behaviour unchanged): the production send-limit list moved into the exported pure `stepUpSendLimits(limiterKey, keys)`, which `productionDeps.consumeLimits` now reads. Step 2: `STEP_UP_IP_SENDS_PER_10_MIN` 5 → 30 (`stepup-ip10m`, 600 000 ms); the unknown-IP exclusion (D-491 (2)), per-email 5/10 min and 1/30 s, per-account 10/hour, global 200/hour, the 429 wording, status and retry seconds are unchanged. Red-first in `server/referrerStepUp.test.ts` ("a shared office address"): the real send route with thirty-one verified acme.com colleagues, each with their own session and address, behind one `X-Forwarded-For`, through a fixed-window limiter with `consumeLimits`' rollback and retry rule — before the change the sixth colleague got 429 (`[200 ×5, 429, …]`), the thirty-first-refusal pin failed at the sixth and the list pin read 5; after, thirty are admitted, the thirty-first gets `429 {code: step_up_rate_limited, error: "Too many code requests. Wait before trying again.", retryAfterSeconds}` plus `Retry-After` for the rest of the 10-minute window, another address is still admitted, and an unknown or empty address has no per-IP key; the one-account guard (one code each 30 s, five each 10 min from any address) passes before and after. `server/referrerStepUp.test.ts` 37/37, 18 related suites / 529 tests, `tsc` 0. The `scripts/seed-test-accounts.ts` comment that quoted "five sends per ten minutes" now says five then, thirty since this row (D-068).
