# Clarity live proof (D-1034, D-490 A5, D-481, D-881)

`ANALYTICS-clarity-live` owns the post-secret live proof that the consent-gated Microsoft Clarity
session replay loads only after **Accept all** at 1280 and 390. The Pages build line
(`.github/workflows/deploy-pages.yml`: `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}`),
the config pin (`server/configContract.test.ts`), `.env.example` (blank) and the consent gate
(`client/src/lib/clarity.ts`, `client/src/components/CookieConsent.tsx`) are already on main and
stay unchanged.

## Current state: unverified (owner secret pending)

Read 22 Dec 2026 (UTC), signed out:

| Read | Answer |
|---|---|
| `gh secret list` / `gh variable list` | no `VITE_CLARITY_PROJECT_ID` secret or variable |
| `GET https://skipwait.me/` | 200, `<meta name="git-commit" content="5851a809582df63e1d79ebf6633dfb4e8bc322b3">` |
| deployed bundle | `assets/index-By9cAKA7.js` (665,144 bytes) |
| Clarity reader in the bundle | `function AS(){const a="".trim();return a.length>0?a:null}` — the project id is empty |
| Mixpanel reader in the bundle | `function Pw(){const a="3982532103638a9f2a1af7e810c77279".trim();return a.length>0?a:null}` |
| Clarity loader | `https://www.clarity.ms/tag/` present in the bundle |

So `clarityProjectId()` returns null, `initClarity()` returns false before `Clarity.init`, and
Clarity never loads. The live "Accept all" banner comes from the configured Mixpanel token, not
from Clarity (D-1034). Earlier read 21 Dec 2026 18:29Z: web `7c7a3e437`, bundle
`assets/index-CVQ45jxe.js` (665,069 bytes), same empty Clarity reader.

## Owner step (D-434 (3)) — release condition

Copy the public project id from clarity.microsoft.com → Settings → Overview and add it as the
GitHub repository secret `VITE_CLARITY_PROJECT_ID` (Settings → Secrets and variables → Actions →
Secrets). The id is public (it is embedded in the page); never put it in the repo, `.env.example`,
a workflow file or the Worker. No agent can read the owner's Clarity project or add the repository
secret. Once the secret exists, the row returns to `todo` for the live proof below.

## Proof once the secret exists and a Pages deploy runs on the exact head

Run on the deployed exact head at 1280 and 390, signed out, in a fresh browser context (no stored
consent):

1. **Release identity.** Record `GET https://skipwait.me/` `<meta name="git-commit">` and
   `GET https://skipwait.me/api/health` `commitSha`; confirm the Pages deploy ran on the exact head
   after the secret was added.
2. **Bundle embeds the id.** Fetch the deployed bundle and confirm the Clarity reader inlines the
   project id (not `""`) beside the loader `https://www.clarity.ms/tag/`.
3. **Before any choice (1280 and 390).** No `clarity.ms` script loads, no Clarity request is made,
   analytics storage is denied.
4. **After "Essential only".** No `clarity.ms` script loads, no Clarity request is made, analytics
   storage stays denied.
5. **After "Accept all".** Clarity requests answer 2xx with no CSP report; `Clarity.init` is called
   with the project id.
6. **Sensitive paths stay excluded.** Single-use link routes, encoded path variants and a one-time
   link in any query value never track and never initialize Clarity.
7. **Record the proof here:** release SHAs, UTC times, statuses, request hosts, no PII. Clarity
   dashboard arrival is the owner's confirmation or labelled unverified.

## Rollback

Remove the repository secret or the Pages build line and redeploy; Clarity never loads.

## Honest limits

- No agent can create or read the owner's Clarity project or add repository secrets (D-434 (3));
  the live proof waits for the owner's secret and a Pages deploy on the exact head.
- The Clarity dashboard's session counts need the owner's login; the agent's proof is the deployed
  bundle and the browser's network requests.
- This row adds no schema, migration, code switch, API, dependency, price, money, login, identity,
  privacy-text, legal-text or ranking-order change.

## Sources

D-1034, D-490 A5, D-481, D-865, D-881, D-962, D-373 (6), D-434 (3), D-153, D-437, D-085; live reads
22 Dec 2026 (`GET https://skipwait.me/`, bundle `assets/index-By9cAKA7.js`, `gh secret list`,
`gh variable list`) and 21 Dec 2026 18:29Z (`assets/index-CVQ45jxe.js`);
`docs/plans/ANALYTICS-clarity-live.md`; `docs/qa/clarity-release.md`;
`docs/plans/FINAL-open-all.md` §5.10-§5.11; `.github/workflows/deploy-pages.yml`;
`client/src/lib/clarityConfig.ts`; `client/src/lib/clarity.ts`;
`client/src/components/CookieConsent.tsx`.
