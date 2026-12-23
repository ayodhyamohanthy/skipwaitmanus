# REFER-link-single-read: one link for the panel and message templates

**Status: `todo` · registration only, 23 Dec 2026.** [D-1156](../decisions/D-1156.md) · Tier 2 · L4 · D-089, D-538 · no dependencies · `agent/queue/refer-link-single-read`. Runtime work requires a separate assignment.

**Human:** A verified referrer answering a seeker expects the link panel and every template to show the same current link. The seeker should reach the same inbox from a message or a QR code. Reduce effort without adding a step ([Fogg Behavior Model](../PSYCHOLOGY.md)).

## Reproduce the baseline

On `61738f170`, `goalReferralLinkPanel.test.tsx:221` expected 1 GET and saw 2. The focused run passed 39/40, then 40/40 on repeat ([#5027, comment 7994981475](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5027#issuecomment-7994981475)).

Synthetic probe, 23 Dec 2026, `31d4d7fd8`: Node 22.21.1, Vitest 4.1.12, jsdom 30.0.1, React 19.2.1, TanStack Query 5.90.2. Mount the real `GoalReferralLinkPanel` and `ReferrerDmKit` with a fresh default `QueryClient` per trial. Mock auth and `fetch`, return a valid typed active-link fixture and run the actual `fetchReferralLink` parser. For staggered trials, wait for the first query to reach `success`/`idle`, then rerender to add the second component without unmounting the first.

| Mount order | GETs in three trials | Target |
|---|---|---|
| Both in the same React commit | 1, 1, 1 | 1, 1, 1 |
| Panel first, then kit | 2, 2, 2 | 1, 1, 1 |
| Kit first, then panel | 2, 2, 2 | 1, 1, 1 |

All 9 trials showed the panel, 3 Copy controls and a matching QR code. Only 3/9 made one read. Live frequency is unknown.

`e122b0c2d` gave the two imports separate lazy boundaries. Both queries use `referralLinkKey(userId)` and share an in-flight request. With default `staleTime: 0`, the second observer refetches a settled result. `GET /api/referrer-fast-track/me` creates or retrieves the link and records `referrer_fast_track.link_accessed` once per success (`server/privateReferralRoutes.ts:1435–1448`). That can count one visit twice.

## Contract for the future build

1. Inside the verified branch of `GoalReferrerHome`, give the panel and kit one lazy query owner, optionally `ReferralLinkOwner.tsx` beside the panel. Keep both views lazy. Pass one typed query result to both views. Preserve the standalone panel, existing query key and parser. Either `REQUEST_INBOX_LINK_ENABLED` or `REFERRER_DM_KIT_ENABLED` alone needs 1 read; both on need 1; both off need 0.
2. Keep user, company and session boundaries. Reject cached or late results from a previous identity or company. A genuine home remount must read fresh. No global QueryClient change, TTL workaround or weakened assertion.
3. **10/10 (D-437):** Keep loading, offline, reconnect, malformed replies, errors and 403 work-email step-up honest. A retry or reconnect should refresh both views with one read. Reconcile pause, resume and one-time name choice with one refresh per change, including the existing locked-name recovery. Never offer a paused or unauthorized link in the kit. Preserve the current UI, access by keyboard and screen reader, templates, QR and download. [#5038](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5038) owns Copy controls and clipboard recovery.

## Proof and rollback

- Before code, add failing staggered cases in `goalReferralLinkPanel.test.tsx` and `referrerDmKit.test.tsx`. Keep the home assertion at 1. Repeat the table with the same instrument after the fix: 9/9 one-read trials with matching outputs. Cover all four switch combinations, standalone use, real remount, recovery, writes and stale cross-user replies. Run both suites, the [full gate](../BRIEF.md#how-to-ship) and exact-head CI. Check the build keeps the phone lazy-loading benefit.
- On the exact live release, count initial GETs privately on a signed-in verified `/referrer-home` visit. Check the link, templates and QR on desktop and real phones via BrowserStack. Record sanitized 1280/390 evidence and device session IDs or name the gaps and mark them unverified. Keep URLs, identities and response bodies out of logs and captures. Redact QR payloads as well as personal links.
- **Rollback:** revert this client repair only. Keep both switches and independent Copy work intact. No server, schema, money, privacy, auth or dependency change.
