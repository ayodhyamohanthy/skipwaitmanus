# SKIPPY-surface sandbox proof (2026-12-17)

Session: `ZCode · b980`. Branch: `agent/queue/skippy-surface`. Packet: `docs/plans/FIRSTVISIT-fixes.md` §2.29 (D-540).

Switches: `SKIPPIE_SEEKER_ENABLED="true"` and `SKIPPIE_SEEKER_USER_IDS="all"` in `wrangler.jsonc` vars; `.env.example` keeps both blank; setting the switch false or removing it is the rollback. Pinned red-first in `server/configContract.test.ts` (failed before the flip, passed after).

## Environment

- Production build (`pnpm build`) served by the real Express server on Node 22.21.1 (`NODE_ENV=test`, no WorkOS keys so the local dev-auth plane is on) against a guarded local MySQL database `skipwait_skippy_b980` built with `node scripts/e2e-server.mjs prepare` (91 deploy migrations, second run 0 applied, `database ready`). No production database or provider was touched.
- Local server env: `DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait_skippy_b980`, `JWT_SECRET=local-proof-secret`, `SKIPPIE_SEEKER_ENABLED=true`, `SKIPPIE_SEEKER_USER_IDS=all`, placeholder test billing values (`BILLING_ENV=test`, `CHARGEBEE_*` placeholders), no AI provider keys (Skippy's deterministic paths only; the captured states make no AI call).
- Signed-in seeker created through `POST /api/dev-auth/login` (`proof-seeker@example.test`); the database already holds the fictional directory rows from the schema seeds plus two labelled fictional companies (`northwind-labs`, `contoso-retail`).
- Browser: Playwright Chromium, 1280×900 and 390×844.

## API

- Signed out `GET /api/skippie/access` → `401 {"error":"Sign in to continue"}`.
- Signed in `GET /api/skippie/access` → `200 {"available":true}` with `Cache-Control: private, no-store`.
- Signed in `GET /api/skippie/state` → `200` (session step `job_link`, 0 saved resumes, `dailyCap: 20`).
- Rollback server (same build, `SKIPPIE_SEEKER_ENABLED` unset, `SKIPPIE_SEEKER_USER_IDS` unset, port 3211): signed in `GET /api/skippie/access` → `200 {"available":false}`; `GET /api/skippie/state` → `404`.

## Results (raw log `results.json`, `rollback.json`)

1. Signed-out `/explore`: no Skippy entry; `/api/skippie/access` is 401 (`desktop-signed-out-explore-1280.png`).
2. Signed-in `/explore` at 1280: one real `<a href="/skippy">` "Get help from Skippy" inside the next-step block, visible in 322 ms cold; no horizontal overflow (`desktop-explore-1280.png`).
3. Signed-in `/ask` at 1280: the same entry under the request intro; no horizontal overflow (`desktop-ask-1280.png`).
4. Signed-in `/requests` at 1280: the score/next-step block shows the entry below the single primary commit (`desktop-requests-1280.png`).
5. Account menu at 1280: a Radix `menuitem` named "Skippy" sits after "My requests"; choosing it opens `/skippy` (`Get your ask ready.`), no busy spinner (`desktop-account-menu-1280.png`, `desktop-skippy-1280.png`).
6. Phone 390×844: `/explore` (visible in 201 ms cold), `/ask` and `/requests` each show the entry with zero horizontal overflow; the account menu shows the Skippy item and opens `/skippy` (`mobile-explore-390.png`, `mobile-ask-390.png`, `mobile-requests-390.png`, `mobile-account-menu-390.png`, `mobile-skippy-390.png`).
7. Rollback proof (flag off): signed-in `/explore` shows no Skippy entry, the account menu shows no Skippy item, and `/api/skippie/access` answers `{"available":false}` (`desktop-rollback-explore-1280.png`).
8. The entry is a real anchor to `/skippy` (keyboard and screen-reader accessible name "Get help from Skippy").

These are local sandbox proof, not production acceptance. Canonical live check after the deploy and the 24 h Sentry watch (monitoring, D-497) remain separate.
