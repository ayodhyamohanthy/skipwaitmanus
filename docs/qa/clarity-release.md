# Clarity release proof (D-490 A5, D-481, D-881)

Released by `ANALYTICS-clarity-release`: the Pages `Build web app` env in
`.github/workflows/deploy-pages.yml` carries
`VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` with its release/rollback comment
(D-490 A5/D-481/D-881). An unset secret expands empty, `clarityProjectId()` returns null,
`initClarity()` returns false before `Clarity.init`, and `CookieConsent` renders the essential-only
notice with no analytics choice. `.env.example` keeps `VITE_CLARITY_PROJECT_ID=` blank; no
project-id literal, Clarity secret key or Worker/container pass-through is added. Rollback: remove
the secret or the line and redeploy.

## Agent-verifiable proof (exact head)

- **Config pin:** `server/configContract.test.ts` — `clarity replay release config contract (D-490 A5, D-481, D-881)`
  (3 tests; full file 45/45) pins `.env.example` blank, no
  `CLARITY_(SECRET|SERVICE_ACCOUNT|API_KEY)` key, the single Pages build-env line
  `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` with the D-490 A5/D-481/D-881
  rollback comment, and that `wrangler.jsonc`, `wrangler.toml` and `workerPassthroughKeys()` never
  carry the key. Red-first: before the workflow comment the new Pages test failed
  (`/ANALYTICS-clarity-release/` expected, comment absent; 2 passed, 1 failed); after adding the
  comment the full file passes 45/45.
- **Empty-variable build:** `env -u VITE_CLARITY_PROJECT_ID pnpm build` produced
  `dist/public/assets/index-DBhsqHy7.js` (550,027 bytes) with the Clarity SDK loader
  (`clarity.ms/tag/`) and empty embedded env objects (`const bE={};var _E={};`), so
  `clarityProjectId()` returns null; `dist/public/index.html` carried the essential-only line
  "Essential cookies only: they keep you signed in and the site working." and no "Accept all".
- **Test-id build:** `VITE_CLARITY_PROJECT_ID=test-clarity-id-qa pnpm build` produced
  `dist/public/assets/index-BC1MMYxz.js` (549,905 bytes) with the id inlined
  (`const o="test-clarity-id-qa".trim();return o.length>0?o:null`), so `initClarity()` reaches
  `Clarity.init("test-clarity-id-qa")`; `dist/public/index.html` carried the two-choice banner
  ("Accept all" and "Essential only", counts 1/1) and no essential-only line (count 0).
- **Consent and sensitive paths:** `client/src/lib/clarity.test.ts` 8/8 — inactive without an id and
  never throws; blank/whitespace id treated as absent; configured build calls
  `Clarity.init("test-project")` once and identifies; single-use link routes, encoded path variants
  and a one-time link in any query value never track and never initialize.
  `client/src/components/CookieConsent.test.tsx` 16/16 and `CookieConsent.placement.test.tsx` 18/18
  — `Clarity.consentV2` analytics storage stays denied until "Accept all", is denied on
  "Essential only" and re-applies the stored choice on return; Clarity is untouched when not
  configured; the essential-only line with one acknowledgement renders with no analytics choice.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head is
  the landing gate.

## Owner step (D-434 (3))

Copy the public project id from clarity.microsoft.com → Settings → Overview and add it as the GitHub
repository secret `VITE_CLARITY_PROJECT_ID` (Settings → Secrets and variables → Actions → Secrets).
The id is public (it is embedded in the page); never put it in the repo, `.env.example`, a workflow
file or the Worker. No agent can read the owner's Clarity project or add the repository secret.
Until the secret exists the Pages build keeps expanding it empty and Clarity never loads (the live banner offers
"Accept all" because the Mixpanel token is configured, not because Clarity is; D-1033).

## Live proof once the secret is set and the Pages deploy runs on the exact head

Unverified until the owner adds the repository secret and the next Pages deploy runs:

- The deployed bundle embeds the project id (`clarityProjectId()` is non-null) instead of empty env
  objects.
- The cookie banner returns to the two-choice form ("Accept all" / "Essential only").
- After "Accept all" Clarity requests answer 2xx with no CSP report; after "Essential only" no
  analytics storage; sensitive paths stay excluded.
- On 1280 and 390, no Clarity script or network request occurs before a choice.

Anything that needs the owner's Clarity login or the repository secret is labelled unverified until
the owner supplies that evidence.

## Honest limits

- This row does not add the secret, change the CSP, the Privacy Policy, the consent copy, the
  sensitive-path list or any analytics code; those are already on main (`AUDIT-analytics-consent`,
  D-490 A5).
- A missing or blank id keeps the existing essential-only notice; a Clarity script failure remains
  best-effort and never blocks the page.
