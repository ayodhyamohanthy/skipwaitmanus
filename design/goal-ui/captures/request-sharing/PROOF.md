# Request sharing UI proof (SHARE-ui)

Packet: `docs/plans/SHARE-waiting-request.md` §4-§6. Switch: `REQUEST_SHARING_ENABLED = true` since `SHARE-waiting-request` (`false` is the rollback); the captures were taken with the switch forced on in isolated QA.

## Behaviour pinned by tests

- `client/src/components/requests/RequestShareSheet.test.tsx`: preview-before-create; explicit `Create share link`; operation ID retained across retry; active-link metadata without token recovery; explicit revoke; weekly-cap message; clipboard fallback with selectable text; no action or request while sharing is off.
- `client/src/components/requests/requestSharingApi.test.ts`: closed error parsing (weekly cap slot), strict create request body, malformed token rejected before network, no raw token in errors.
- `client/src/pages/requestShare.test.tsx`: public landing shows only safe company/role facts; token never in the title; work-email sign-in link via `referrerSignInHref`; permitted review replaces the token page with `/queue?request=<id>`; waiting/held states with plain next actions and no money amounts; malformed token/404 unavailable state.
- `client/src/pages/myRequests.share.test.tsx` and `client/src/pages/explore/askDrawer.share.test.tsx`: secondary `Share this request` while sharing is enabled, Track stays primary, off means no action and no share request.
- `client/src/lib/clarity.test.ts` and `client/src/lib/sentry.ts`: `/request-share/<token>` and nested/encoded return targets excluded from replay and error telemetry.
- `functions/_middleware.ts` and `scripts/seoRouteCoverage.test.ts`: route known, no-referrer policy, noindex headers, absent from sitemap/public route lists.

## Status

- Focused Vitest suites green locally; `pnpm check` green.
- SHARE-qa followed with composed real-MySQL/browser proof and fresh pixel captures in this folder; see `docs/qa/request-sharing.md` for the five passing journeys, D-507 publication-binding cases, the dark probe and the enabled D-393 demo journey run by the release acceptance. Sharing is released (`REQUEST_SHARING_ENABLED = true`; `false` is the rollback).
