# BUG2088 browser evidence — Refs #2088

**LOCAL SYNTHETIC FIXTURE, NOT LIVE PERFORMANCE PROOF.**

The existing preview worker ran the original harness on 2026-12-04, 12:00:47–12:01:04 UTC,
against a temporary copy of the production bundle. The original artifacts below remain from that run.
Acme (`acme.example`) is fictional; both screenshots were visually reviewed before copying
and contain public fixture content only, with no private account data or credentials.

## Recorded evidence

- [390px capture](company-held-390.png) and [1280px capture](company-held-1280.png): the real
  company page shows the synthetic company and request action while its detail GET is held.
- [Browser results](browser-results.json): original `pass: true`, two widths, one held detail
  GET each, followed by the authoritative 404; the old heading and request action are removed.
  Scroll width equals viewport width; uncaught page errors, storage writes, local/session storage
  and IndexedDB names are empty at both widths. These are observations of this fixture only.
- The static company graph has 39 modules and 38 head preloads; every preload belongs to that
  graph, the company module is included, and the landing page has no company-module preload.
- Console errors are retained: missing local WorkOS configuration plus deliberate detail-404
  resource/query errors. Zero uncaught page errors does **not** mean a clean console.
- Auth is a mocked batched null response, not live sign-in proof. No CTA interaction, signed-in
  journey, network-budget measurement or production improvement is established.

The JSON preserves the original checks, counts, timestamps and request data. Only the ephemeral
server port, absolute screenshot paths and matching console-stack origin were normalized.
The PNGs are byte-for-byte copies. The local baseline failures are separate, not these captures.

## Portable harness and reproduction

[browser-smoke.mts](browser-smoke.mts) preserves the original fixture, assertions, static graph
and GET-only behavior with portable paths and existing dependencies. Named gate/run/storage
interfaces and a declared Window storage-write property replace unchecked casts and resolver
assertions. Existing Zod validates the copied Vite manifest before traversal and the auth read.

The browser worker executed the earlier portable version on 2026-12-04, 12:09:23–12:09:47 UTC:

```sh
pnpm exec tsx design/goal-ui/captures/bug-2088/browser-smoke.mts /private/tmp/opencode/bug2088-eb98-preview/public /private/tmp/opencode/bug2088-eb98-portable-run
```

Exit 0; readback of that separate run's local `browser-results.json` confirms `pass: true`.
Both widths held one detail GET then honored its 404, with zero overflow, uncaught page errors
or storage state/writes; the graph retained 39 modules, 38 preloads and no landing preloads.
The browser worker inspected its screenshots. This does not replace the original artifacts or
their hashes, establish live performance/sign-in, or change the pending fullgate/CI/live acceptance.

### Latest typed portable run

The modified typed harness passed on 2026-12-04, 12:18:22–12:18:40 UTC, using the immutable preview copy:

```sh
pnpm exec tsx design/goal-ui/captures/bug-2088/browser-smoke.mts /private/tmp/opencode/bug2088-eb98-preview/public /private/tmp/opencode/bug2088-eb98-typed-run
```

Exit 0 and local results `pass: true`: 390/1280 each held one detail GET then honored its 404,
with zero overflow, uncaught page errors, storage state/writes or blocked requests. Static graph
checks remain 39 modules, 38 preloads and no landing preloads; the same three expected console
messages remain per width. The harness-only strict ES2022/ESM type check passed without type
assertions, non-null assertions, `any` or `unknown`. Input-tree fingerprints match before/after.
This separate run does not replace the original checked-in results, screenshots or hashes below.

When a browser rerun is authorized, run from the repository root with an existing compatible
`dist/public` (including `.vite/manifest.json`) and already-installed Chromium:

```sh
output_dir="$(mktemp -d)"
pnpm exec tsx design/goal-ui/captures/bug-2088/browser-smoke.mts dist/public "$output_dir"
```

Alternatively pass a temporary copy of that public directory as the first argument, preserving
its manifest and assets. The second argument is an explicit output directory outside the input;
the harness writes new captures, results and rendered fixture HTML there, never into the build.
It serves only loopback GET fixtures and blocks non-GET/off-origin browser requests. This command
does not build, install dependencies or contact live authentication; do not overwrite this record
and call it the original run.

## Original source SHA-256

These hashes identify the original preview files, **not** the adapted harness or sanitized JSON.

| Original file | SHA-256 |
| --- | --- |
| `browser-smoke.mts` | `05f8918c3a34b45ce4b33a5fddd085a991c06b31c643452fbdb2895720e7cfad` |
| `browser-results.json` | `5c6e3b77050d3b70e3e5b1a49c105be34aea2b21dfbc13bf4b8532f5b26973c4` |
| `company-held-390.png` | `1eea89333a3fedc045b5f8d1bf501e4afbb6acaa505a90292b962498160b3868` |
| `company-held-1280.png` | `36decb48758262935b6a6fcfbc8475e645ba206c8238e83cb3c81672496ec4ee` |

Fullgate, required CI and canonical live journeys/performance remain pending; the issue stays open.
