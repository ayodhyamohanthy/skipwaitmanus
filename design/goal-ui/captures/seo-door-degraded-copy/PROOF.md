# SEO-door-degraded-copy — capture proof (D-834)

Synthetic 1280 and 390 captures of the server-rendered company door for `/companies/zomato.com`
(503 unavailable) and `/companies/shopify.com` (200 empty, `sources: []`), before and after the
D-834 wording fix. The page is the built Pages shell (`dist/public/index.html`) with the server
HTML injected the way `src/companySeoEdge.ts` does it (head metadata + `#root` inner content) and
the module script removed, so each capture shows exactly what a crawler or no-JS visitor reads.
Fictional fixtures only; every API response is a local fixture; no account, database row or
production request.

Reproduce from the repository root:

```bash
pnpm build && pnpm exec tsx design/goal-ui/captures/seo-door-degraded-copy/capture.mjs
```

| Capture | Viewport | Server HTML text |
|---|---|---|
| `zomato-before-{1280,390}.png` | 1280×900, 390×844 | `We couldn’t load jobs from the careers sources. Check your connection and try again, or search for this company.` + `Try again` → `/companies/zomato.com` |
| `zomato-after-{1280,390}.png` | 1280×900, 390×844 | `We couldn’t reach Zomato’s careers board just now, so we can’t say yet which jobs it lists.` + `Try again` → `/companies/zomato.com`; primary `Search for Zomato` → `/explore?q=zomato.com`; official website `https://zomato.com` |
| `shopify-before-{1280,390}.png` | 1280×900, 390×844 | `No jobs were returned by this successful careers check.` |
| `shopify-after-{1280,390}.png` | 1280×900, 390×844 | `We can’t read Shopify’s job list yet. Its jobs may be on its own careers site.` |

`manifest.json` records each scenario, variant, viewport, the full server HTML text, the alert /
primary / Try again / website hrefs, overflow and page errors. All checks pass: the after pages
carry the honest D-500 wording and never "Check your connection" or "successful careers check";
the before pages carry the old copy; `role="alert"`, the Try again href, the primary href and the
official website link stay; zero horizontal overflow; zero page errors.

Unverified here: live readback after deploy, screen-reader/axe audit, non-English and real-device
journeys.
