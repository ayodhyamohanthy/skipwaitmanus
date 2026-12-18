# FIRSTVISIT-fit-honest: request-completeness and different-field labels

These captures come from a production build (`pnpm build`, static `dist/public` served locally) with every `/api`
call answered by fictional fixtures in headless Chromium (company "Quillmint", no real person). A signed-in referrer
session exists only in the pipeline (D-373 (3)), so nothing here was run against https://skipwait.me.

Fixtures (one referrer inbox, `askStrength` as the server sends it):

| Request | Server enrichment | What the screen must say |
|---|---|---|
| Account Executive, `jobFunction: "Sales"`, 1 attachment | `askStrength: "strong"`, `differentField: true` | "Request complete" and "Different field" |
| Backend Engineer, `jobFunction: "Engineering"`, 1 attachment | `askStrength: "strong"`, `differentField: false` | "Request complete" only |
| Product Designer, `jobFunction: "Design"`, 1 attachment | `askStrength: "good"`, `differentField: false` | no completeness or fit claim |

Captures (all at full width; the focused viewport was scrolled to the rows or the Request quality checklist):

- `referrer-home-1280x800.png`, `referrer-home-390x664.png`, `referrer-home-320x568.png`: `/referrer-home`.
  Row 1 reads `Ref-1007 · Sales · Request complete · Different field · 1 attached file`; row 2 reads
  `Ref-1008 · Engineering · Request complete · 1 attached file`; row 3 reads `Ref-1009 · Design · 1 attached file`.
  At 390 and 320 the meta wraps with each middot tied to its label, nothing is truncated or clipped and there is no
  sideways scroll.
- `queue-request-1280x800.png`, `queue-request-390x664.png`, `queue-request-320x568.png`: `/queue?request=7`.
  "Request quality" lists `✓ Official job link`, `✓ Specific proof of fit`, `✓ Resume attached`, `· Work attached`,
  `✓ Request complete`, `Different field`, and the line "Checks on the request, never a score of the person."

Measured on all six runs: no page errors (only Playwright's expected "Service Worker registration blocked" console
line), no `Strong`, `Request strength` or `referral fit` text, `Request complete` and `Different field` present,
`document.documentElement.scrollWidth <= window.innerWidth`, and no row metadata truncated or clipped.

Regressions: `server/inboxEnrichment.test.ts` (deterministic different-field rule, unknown never flags),
`server/askNoteProjection.test.ts` (inbox row carries `differentField` and never leaks profile text),
`client/src/pages/referrerHomeGoal.test.tsx` and `client/src/pages/myCompanyInbox.pinnedWork.test.tsx` (label copy,
never "Strong"). The existing API enum values (`strong`/`good`/`basic`) are unchanged for backward compatibility.

Unverified here: a real signed-in session on https://skipwait.me and a real screen reader.
