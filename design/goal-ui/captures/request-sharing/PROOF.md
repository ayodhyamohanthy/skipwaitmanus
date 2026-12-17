# Request sharing UI proof (SHARE-ui)

Packet: `docs/plans/SHARE-waiting-request.md` §4-§6. Switch: `REQUEST_SHARING_ENABLED = false`; no release or live activation.

## Behaviour pinned by tests

- `client/src/components/requests/RequestShareSheet.test.tsx`: preview-before-create; explicit `Create share link`; operation ID retained across retry; active-link metadata without token recovery; explicit revoke; weekly-cap message; clipboard fallback with selectable text; no action or request while sharing is off.
- `client/src/components/requests/requestSharingApi.test.ts`: closed error parsing (weekly cap slot), strict create request body, malformed token rejected before network, no raw token in errors.
- `client/src/pages/requestShare.test.tsx`: public landing shows only safe company/role facts; token never in the title; work-email sign-in link via `referrerSignInHref`; permitted review replaces the token page with `/queue?request=<id>`; waiting/held states with plain next actions and no money amounts; malformed token/404 unavailable state.
- `client/src/pages/myRequests.share.test.tsx` and `client/src/pages/explore/askDrawer.share.test.tsx`: secondary `Share this request` while sharing is enabled, Track stays primary, off means no action and no share request.
- `client/src/lib/clarity.test.ts` and `client/src/lib/sentry.ts`: `/request-share/<token>` and nested/encoded return targets excluded from replay and error telemetry.
- `functions/_middleware.ts` and `scripts/seoRouteCoverage.test.ts`: route known, no-referrer policy, noindex headers, absent from sitemap/public route lists.

## Status

- Focused Vitest suites green locally; `pnpm check` green.
- Real 1280/390 pixel captures and a signed-in live journey are **unverified**: no browser session with the D-393 demo accounts was run in this build. SHARE-qa owns the composed end-to-end and pixel proof.
