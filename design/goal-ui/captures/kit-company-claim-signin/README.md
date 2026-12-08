# Company-claim sign-in baseline evidence

This directory preserves the signed-out `/company/claim` sign-in baseline for
`D-048-K-kit-company-claim-signin`. Candidate acceptance is **UNVERIFIED**. These
are local synthetic presentation captures, not signed-in, provider, email,
production, release or feature-activation proof.

## Source and references

The original receipt records source and final SHA
`6873d2863a11bb20232a921a7a659c3010185750`, with all five source hashes unchanged.
The later task-scoping documentation commit `93d3be986` is not the capture SHA.
The original receipt SHA-256 is
`701797e49a9c60710430c2c1d8369b21e578b0092a83d4dca066d6218c3a8a50`.
The exact source SHA and SHA-256 values remain in `before/receipt.json`:

| Source | SHA-256 |
| --- | --- |
| `client/src/pages/CompanyClaim.tsx` | `8af093bdec66cb203acb592a6d4a235c642a77b0b56aced90e45dacccf262189` |
| `client/src/components/SeekerSignIn.tsx` | `15a32251033e7b1d7b193cc384a2fb28a3a4161c04d8617c61575ca121adeba5` |
| `client/src/components/seeker-sign-in/PasswordForm.tsx` | `a75af4a04228f431a59aaf59156d911903ea486cfa3c403f9df6b7f8db870a7d` |
| `client/src/components/seeker-sign-in/CheckEmailStep.tsx` | `e6cf4cf264c582650842693290995d66e719eacc8a11de6bc987ff4c05343b1c` |
| `client/src/index.css` | `f8f80024c062048679e68f871a1980ac449c99532820f1078cc802d2715bc1fd` |

Design authority remains repository `DESIGN.md` and
`design/goal-ui/DOCTRINE.md`; these images document the old state, not a new
approved design reference.

## Retained evidence and raw measurement meanings

Six states (`methods`, `password`, `create`, `check-email`,
`invalid-credentials`, `busy`) were captured at actual viewports **1280×900,
390×844 and 320×740**, device scale 1, reduced motion, light scheme, en-US/UTC.
The bounded set retains 27 original PNGs: 18 panel images, three methods
initial-viewport images, three password-focus images, and three methods
full-page images. The original 42 PNGs, measurements and receipt remain in
the temporary baseline; promotion never edits or removes them.

`before/provenance.json` records the original receipt hash and all 42 image
hashes/sizes. Each image has an explicit `retained` boolean. Fifteen non-methods
full-page image paths remain in the receipt to preserve the original references,
but those PNGs are deliberately not copied here. Every published image path is
relative to this evidence root, including the `before/` prefix. Standalone
measurements and network reports repeat the original values with only image
references normalized. Private machine paths are omitted.

Measurements are unchanged from the original capture sequence: reset scroll,
methods initial viewport, full-page screenshot, panel screenshot (which can
scroll), measurement, and password keyboard traversal/focus screenshot. `x/y`
are viewport coordinates at measurement time; `pageY` adds the recorded scroll.
`initialScroll` precedes the full-page screenshot. A panel image is not proof
that the panel was visible without scrolling. `controls[].name` is the original
DOM/aria text extraction, not a complete computed accessible-name audit; empty
input names in that extraction do not establish an absent associated label.
Input rectangles are native input boxes, not their enclosing visual field.

The baseline measured:

- Zero document horizontal overflow in all 18 state/viewport combinations.
- Secondary buttons at 36px high; Show password at **31.53×36px** (1280),
  **29.06×36px** (390), and **27.5×36px** (320).
- Paragraphs at 14px / 22.4px line-height and 10px top/bottom margins. The
  invalid-credentials paragraph computed to gray `rgb(107, 107, 115)`, despite
  its error class.
- Primary/provider/submit buttons at 52px high on desktop and 54px on phones.
- Password keyboard traversal uses actual Tab events after focusing Email;
  raw focus styles are retained, with no claim that all focus treatment passes.

Each viewport has no page errors, unexpected API, unexpected mutation, failed
local asset or recorded external request. Expected local console diagnostics
are the deliberately unset WorkOS client ID, synthetic invalid-credentials 401,
and the aborted pending busy response (`net::ERR_FAILED`). The original
standalone network files contain the first two messages; the aggregate receipt
also contains the third, which arrived after those files were serialized.
Both original snapshots are preserved rather than forced into agreement. These diagnostics
are not evidence about live login health. A blocked-external count of zero
means no such request was observed; both CSP and request routing enforce the
local capture boundary.

## Portable reproduction

Use existing repository Vite, Playwright and Zod dependencies; install no new
dependency. A Playwright Chromium binary must already be available locally.
Commands below run from the repository root. Defaults derive the repository
four parents above these scripts. `--repo` overrides the source checkout;
`--out` is the evidence root, and `--phase before|candidate` defaults to
`candidate`. Runtime cache and empty env directory are kept below `--out`.
Use a fresh output directory; neither the baseline promoter nor capture runner
overwrites an existing phase directory.

```sh
EVIDENCE=design/goal-ui/captures/kit-company-claim-signin
CAPTURE_OUT=$(mktemp -d)
node "$EVIDENCE/server.mjs" --out "$CAPTURE_OUT" --phase candidate
```

The server binds only `127.0.0.1` and picks a dynamic local port (or accepts
`--port <unused-port>`). It prints a bounded source identity and base origin,
and writes `runtime/candidate/server-info.json`. In another terminal, set
`CAPTURE_OUT` to that same output directory, then run:

```sh
node design/goal-ui/captures/kit-company-claim-signin/capture.mjs --out "$CAPTURE_OUT" --phase candidate
# Optional explicit origin, copied from the new server's output:
# node design/goal-ui/captures/kit-company-claim-signin/capture.mjs --out "$CAPTURE_OUT" --phase candidate --base "http://127.0.0.1:<port>"
```

Stop that server with Ctrl-C. The runner requires the fixture's source
SHA/hashes to match its checkout and checks them again after capture. It emits
42 fresh PNGs, measurements, network reports, a strictly validated receipt and
an image-hash manifest under `candidate/`. It does not turn measurements into
an acceptance verdict. Candidate capture was not run for this evidence-only
promotion; app/tests are owned by the primary session and another worker.

The server uses test-mode repository Vite configuration with a verified empty
env directory, clears inherited `VITE_*` values, and blanks provider/telemetry
client settings. Only the local company-claim client switch is overridden.
All API replies are simulated; unknown API/mutations fail closed, service
workers are blocked, and CSP plus Playwright routing deny external traffic.
The runner uses only `capture@example.test` and a synthetic password; it never
prints request bodies, credentials, cookies, query strings or raw unexpected
console/page-error messages. No real auth provider, account, email delivery,
claim token, dashboard, employer aggregate or company-claim server is exercised.

Promote the historical baseline, only into a fresh evidence root, with:

```sh
node design/goal-ui/captures/kit-company-claim-signin/promote-baseline.mjs --from "$ORIGINAL_BEFORE" --out "$FRESH_EVIDENCE_ROOT"
```

`ORIGINAL_BEFORE` is the private directory containing the original receipt and
42 PNGs. The promoter validates the complete serialized structure with strict
Zod objects before output, pins the historical SHA, verifies source blobs from
Git, checks standalone measurement equality, copies original image bytes and
verifies their hashes. It maps parsed path fields explicitly; it does not repair
malformed JSON or alter receipt facts by string replacement.

## December 8 continuation attempt

Official make-green `GPT-6.1 Sol · effd` preserved this baseline and the existing
Goal implementation on integration `a533128fc7c2e90cbe2e3d52540614ee445bec21`.
The isolated server returned its source identity and synthetic-only API contract.
The initial capture command timed out before its status request completed. After
the status endpoint answered, the same runner was retried and reached the
120-second command deadline without a completed receipt. No candidate image set
or acceptance verdict is published. Separate canonical Chromium startup and
WebKit navigation timed out at 30 and 60 seconds respectively. The session stopped
its own fixture server; no timeout, authentication behavior or production flag
was changed to bypass these failures.

The machine's observed load averages were 281.50/256.11/218.31. Resource pressure
is environment evidence, not a proven cause of a product defect. Candidate
320/390/1280 captures, keyboard proof and canonical client flag-off/no-read proof
remain **UNVERIFIED**. The separate required-E2E prerequisite is tracked by
[issue #2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366), not by a
second migration repair in this presentation task.

