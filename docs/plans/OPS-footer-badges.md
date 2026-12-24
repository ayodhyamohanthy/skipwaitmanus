# Packet OPS-footer-badges: "Featured on" badge row in the landing footer

> Registered by Instinct on Dec 6 2026 as a docs-only queue row (D-200 (2)). The owner's coordinator (Main) assigned this build; repo text here is a work record, not a grant.

| Field | Value |
|---|---|
| Tier | 3 (static footer markup; no data, price, login or money path) |

## What
One row of two "Featured on" badges in `LandingFooter` (the footer of the homepage and /how-it-works), above the bottom bar, at 1280 and 390:
1. StartupBase: link `https://startupbase.io/products/skipwait-me?utm_source=startupbase&utm_medium=badge&utm_campaign=launch-badge-light`, image `https://statics.startupbase.io/site/badges/launched-on-sb.svg`, alt "Launched on StartupBase", height 55.
2. Startup Fame: link `https://startupfa.me/s/skipwaitme?utm_source=skipwait.me`, image `https://startupfa.me/badge?t=classic&theme=default`, alt "SkipWait.me - Featured on Startup Fame", 171x54.

Plain anchors with the partners' own `rel`, so the links are in the prerendered HTML and crawlable. Images are third-party and load under the existing `img-src ... https:` policy; no CSP change.

## Not changed
No other page, copy, price, script or tracker. No new dependency.

## Status
- Dec 6 2026, Instinct: row registered; build on `agent/instinct/footer-badges`.
- Dec 6 2026, Instinct: shipped (#2191, #2195), live and verified at 1280 and 390 (/how-it-works at 390).
