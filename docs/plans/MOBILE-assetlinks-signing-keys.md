# MOBILE-assetlinks-signing-keys: the Digital Asset Links statement names one Android signing certificate where the standard requires both

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-51000.md) · `agent/queue/mobile-assetlinks-signing-keys` · no dependencies · waits for the owner's two certificate fingerprints. Implementation needs a separate assignment.

**Human:** Android decides whether SkipWait opens full screen (no address bar) by reading `/.well-known/assetlinks.json` and matching the installed app's signing certificate. The file names only one certificate; a Play-delivered phone is signed by the Play app signing key and a sideloaded one by the upload key, so one of the two fails the check and opens in a browser tab. Both SHA-256 values belong in the file, and nothing currently guards it.

## Evidence (30 Dec 2026, origin/main `b5a7dce465`; live read)

- Live `GET https://skipwait.me/.well-known/assetlinks.json` at 20:39Z 29 Dec 2026, cache-busted: HTTP 200, `content-type: application/json`, `content-length: 323`; one target: `relation: ["delegate_permission/common.handle_all_urls"]`, `namespace: "android_app"`, `package_name: "me.skipwait.app"`, `sha256_cert_fingerprints` with one entry `83:DF:34:76:1E:8C:FE:79:35:6E:EC:7F:84:89:D4:1F:84:51:CD:2B:52:11:4B:4B:F1:7D:29:84:4E:7B:B1:BD`.
- Source: `client/public/.well-known/assetlinks.json:1-12` carries the same single fingerprint. `git log origin/main -- client/public/.well-known/assetlinks.json` has one commit, `8317a653c1` (23 Dec 2026); neither it nor the file says which key the value is.
- Rule: `docs/MOBILE-PWA-STANDARD.md:67-71` item 10 requires the statement "naming the package and both signing certificates (upload key and Play app signing key)" and makes a visible address bar a fail.
- Tests: `git grep assetlinks origin/main -- scripts server client/src shared` returns nothing; `server/mobilePwaAudit.test.ts:9-30` pins the manifest, viewport meta, service worker and CSS, `:58-67` the theme colour.
- Stale lines: `docs/MOBILE-PWA-STANDARD.md:108-109` and `docs/DESIGN-BENCHMARK-AUDIT.md:123` still say the path answers with HTML; the live URL now returns JSON, so the remaining gap is the certificate list.
- Not covered (30 Dec 2026): searched rows, decisions and every open pull request's changed files for `assetlinks`, `upload key`, `app signing` and `signing certificate`; only `D-41000` mentions `assetlinks` (as landed `8317a653c1`).

## What to build (`owns`)

`client/public/.well-known/assetlinks.json`, `server/mobilePwaAudit.test.ts`, this packet and its row file.

- With the owner's two SHA-256 certificate fingerprints (Play Console → App integrity → App signing key certificate; and the upload keystore's certificate), put both values in `sha256_cert_fingerprints` of `client/public/.well-known/assetlinks.json`, keeping `package_name`, `namespace` and the relation as they are. Never invent a fingerprint (D-086/D-087).
- Red-first pin in `server/mobilePwaAudit.test.ts`: parse the file as JSON; assert one target with `delegate_permission/common.handle_all_urls`, `android_app`, `me.skipwait.app`, and at least two distinct well-formed colon-separated SHA-256 fingerprints. It fails before the second value lands.

## Not in scope

No change to the package id, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. No change to `docs/MOBILE-PWA-STANDARD.md` or `docs/DESIGN-BENCHMARK-AUDIT.md` beyond what this row's `owns` lists (the dated baselines stay as dated).

## Acceptance

- Red-first test fails before and passes after; `server/mobilePwaAudit.test.ts` and `pnpm check` pass; docs-light build gate.
- Live readback after deploy: `GET https://skipwait.me/.well-known/assetlinks.json` answers JSON whose `sha256_cert_fingerprints` lists both certificate values.

## Sources

- Code on origin/main `b5a7dce465`: `client/public/.well-known/assetlinks.json:1-12`; `server/mobilePwaAudit.test.ts:9-30,58-67`; `docs/MOBILE-PWA-STANDARD.md:67-71,108-109`; `docs/DESIGN-BENCHMARK-AUDIT.md:123`.
- Live read 30 Dec 2026 (20:39Z 29 Dec UTC): `GET https://skipwait.me/.well-known/assetlinks.json`.
- Decision: D-51000 (evidence in `D-51000`), with D-41000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- MOBILE-assetlinks-signing-keys: todo — registered by the CEO review D-51000; waits for the owner's two signing-certificate SHA-256 values (`needsAccess: play-app-signing-fingerprint`); no implementation yet.
