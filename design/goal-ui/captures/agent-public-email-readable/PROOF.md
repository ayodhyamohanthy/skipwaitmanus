# AGENT-public-email-readable proof (D-443, D-528)

Packet: [`docs/plans/QUALITY-ten.md`](../../../../docs/plans/QUALITY-ten.md).
Change: plain HTML of `/contact`, `/support`, `/about`, `/privacy` and `/terms` now carries the
published support address `support@skipwait.me` through a code path instead of letting Cloudflare's
Email Address Obfuscation replace it with `[email protected]` / `__cf_email__` markup.

## What changed

- `scripts/prerender-public-pages.tsx` wraps every rendered `mailto:` anchor whole and every bare
  email text node in Cloudflare's `<!--email_off-->…<!--/email_off-->` markers. Ordinary tags and
  attributes stay untouched. The existing support address is unchanged; no legal-text wording
  changed (D-019, D-365).
- The same build adds the address to the shell's existing `Organization` JSON-LD as
  `contactPoint: { "@type": "ContactPoint", "contactType": "customer support",
  "email": "support@skipwait.me", "url": "https://skipwait.me/contact" }`. Cloudflare's
  documentation excludes `<script>` blocks from obfuscation. Bare route shells and `app-shell.html`
  stay the untouched template.
- `client/public/llms.txt` lists the address under `## Contact`, with the 2-business-day reply
  time from `/contact` and links to `/contact` and `/support`.
- Rollback: revert the change; no switch, schema, env key or dependency was added.

## Plain-HTML proof

Before (live skipwait.me, 18 Dec 2026 UTC, Cloudflare edge active): `curl -sS https://skipwait.me/<page>`
on all five pages returned HTTP 200 with Cloudflare's `__cf_email__` markup and **zero** plain
`support@skipwait.me` occurrences. Measurements: [`before-fetch.json`](before-fetch.json). Sample
(`contact`): `<span class="__cf_email__" data-cfemail="…">[email&#160;protected]</span>`.

After (`pnpm build` on task branch head `0cbedd935`; plain HTTP fetch of `dist/public/<page>.html`
from a local server on port 4299): every page has the address as plain text inside balanced,
non-nested `email_off` regions, every `mailto:support@skipwait.me` anchor is inside a region, the
`Organization` JSON-LD carries the `contactPoint`, and no `__cf_email__` markup is present.
Measurements: [`after-fetch.json`](after-fetch.json). Sample (`contact`):
`<!--email_off--><a href="mailto:support@skipwait.me" class="font-semibold text-black">support@skipwait.me</a><!--/email_off-->`.
The other three pages that also publish the address (`/refunds`, `/cancellations`, `/shipping`) get
the same markers from the same helper; the marker audit found 0 unprotected email occurrences on
all eight pages.

```bash
# before
mkdir -p /tmp/email-before
for p in contact support about privacy terms; do curl -sS -o /tmp/email-before/$p.html https://skipwait.me/$p; done
# after
cd dist/public && python3 -m http.server 4299 --bind 127.0.0.1
for p in contact support about privacy terms; do curl -sS -o /tmp/email-after-$p.html http://127.0.0.1:4299/$p.html; done
grep -c 'email_off' /tmp/email-after-contact.html   # 1
grep -c 'support@skipwait.me' /tmp/email-after-contact.html   # 3 (href + label + JSON-LD)
```

## Verification run

- `LANG=en_US.UTF-8 pnpm vitest run scripts/prerenderOutput.test.ts scripts/prerenderPublicPages.test.ts scripts/agentReadPublicPages.test.ts scripts/llmsTxt.test.ts --maxWorkers=1` — **4 files, 95 tests passed**, including the new plain-HTML tests for all five pages (`scripts/prerenderOutput.test.ts`).
- `pnpm check` — pass; `pnpm build` — pass.
- `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `node scripts/scope-check.mjs AGENT-public-email-readable` — pass.
- Full required CI, landing and a live post-release readback remain **unverified** on main; the
  live check after landing is the same plain `curl` on the five URLs.

## Spam exposure (weighed in the pull request)

The address was already publicly rendered on `/contact`, `/about` and the policy pages (and is the
grievance contact in the owner's Terms text). Publishing it in plain HTML, Organization JSON-LD and
`llms.txt` makes it machine-readable, which is exactly what the task asks for. There is no person's
name on the site (D-365), the address is a shared role mailbox, and the change is limited to the
already-published support address: Cloudflare's zone setting stays on for everything else, and only
`support@skipwait.me` is wrapped. The alternative (turning email obfuscation off for the whole zone)
is broader and stays the founder's provider-dashboard step, not a code change.

## States and devices

There is no visible UI change; the markers and JSON-LD are invisible to people. The same static HTML
serves desktop and phone at every width and works offline/with JavaScript disabled; loading, error
and empty states are unchanged. Existing open page rows (`PERF-prerender-remount-lcp`,
`HELP-plan-carryover-truth`, PROOF §6 return question) are untouched and remain with their rows.
