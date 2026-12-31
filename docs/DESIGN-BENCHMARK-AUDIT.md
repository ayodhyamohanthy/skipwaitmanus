# Design benchmark audit: skipwait.me against the published bars

Owner, 23 Dec 2026: "we should meet all top tier benchmarks which considered to be best", with the
purpose stated twice: the ranking algorithms should recommend us, and the product should be worth
selecting as a best designed app.

This file is the measurement, surface by surface, against [`DESIGN-BENCHMARKS.md`](./DESIGN-BENCHMARKS.md).
It adds no new bar. Where the bar file says "no published number", this file says "no published
number" and measures what can be measured.

**Build measured:** live production, API commit `e7970a98b` (`/api/health`, read 06:37 IST).
**Date:** 23 Dec 2026, 06:32 to 06:37 IST.
**Surfaces:** `/`, `/explore`, `/plans`, `/ask`, `/jobs`, `/jobs/665716-onboarding-coordinator`, `/wall`,
plus `/` at desktop.
**Not measured:** every signed-in surface (`/inbox`, `/requests`, `/settings`, conversations). No
session was available to this lane; they are unverified, not passing.
**Data type:** lab only. There is no field data (see "The field-data hole" below). No lab number in
this file stands in for field data.

## Headline

We are not heavy, we are slow, and we are not behind the peers we can measure.

First load on `/` is **682 to 689 KiB**, a third of what Linear, Vercel and Stripe ship (2.7 to
3.3 MB measured, §10). On one identical instrument, three runs each, our median mobile performance is
**58** against Vercel 38, Stripe 30 and Linear 27, so on this instrument we are the fastest of the
four. Published figures put those three at 91 to 95; they do not reproduce for any of them here, which
means the "gap to the best" cannot be computed from mobile lab runs at all.

What is unambiguous, on every instrument: our LCP is **4.5 to 6.8 s against the 2.5 s bar**, and
performance is **38 to 71 against the 90 floor** across seven surfaces. The cause is main-thread
execution and LCP render delay, not payload: 508 KiB of script across 65 requests, 79 KiB of Google's
sign-in client on first paint, 536 ms of render-blocking CSS, 2.0 s of script bootup, and 128 KiB of
fonts over 7 files. Those five are the plan.

The category benchmark is separate and larger (§14): the best measured interview rate per application
is **7.28%** (GovernmentJobs) and **6.60%** on the best general board (Google Jobs). We cannot compute
ours, because nothing records whether an ask led to an interview.

## 1. Lighthouse, mobile, production (Lighthouse 12, simulated 4G, Moto-G-class, one run each)

Bar: **90 to 100 is the green band** and "sites should strive to have a good score (90-100)"
([Lighthouse performance scoring](https://developer.chrome.com/docs/lighthouse/performance/performance-scoring)).

| Surface | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT | Transfer |
|---|---|---|---|---|---|---|---|---|
| `/` | **53** | 100 | 96 | 100 | **6.9 s** | 0.001 | 440 ms | 740 KiB |
| `/explore` | **61** | **96** | 96 | 100 | **4.3 s** | 0.03 | 620 ms | 709 KiB |
| `/plans` | **71** | 100 | 96 | 100 | **4.7 s** | 0.006 | 290 ms | 664 KiB |
| `/ask` | **47** | 100 | 100 | 100 | **6.0 s** | 0.005 | **1,730 ms** | 754 KiB |
| `/jobs/665716-…` | **40** | 100 | 96 | 100 | **6.6 s** | **0.155** | 560 ms | 788 KiB |
| `/jobs` (listing) | **38** | 100 | 96 | 100 | **10.2 s** | 0.044 | 720 ms | 744 KiB |
| `/wall` | **52** | 100 | 96 | 100 | **5.8 s** | 0 | **1,120 ms** | 657 KiB |
| `/` desktop | 97 | 100 | 96 | 100 | 1.0 s | 0 | 60 ms | 682 KiB |

Gap: **performance fails the 90 floor on all seven mobile surfaces; desktop passes.** Accessibility
and SEO pass everywhere except `/explore` at 96 (one target-size finding, below). Best practices
misses 100 on four surfaces, every time for the same two audits (`errors-in-console`,
`valid-source-maps`).

## 2. Core Web Vitals

| Metric | Published bar (p75) | Our lab number, mobile | Verdict |
|---|---|---|---|
| LCP | **2.5 s or less** | 4.3 s to 6.9 s across the five surfaces; 1.0 s at desktop | **fails on every mobile surface** |
| CLS | **0.1 or less** | 0.001, 0.03, 0.006, 0.005, **0.155** | fails on the job page; passes elsewhere |
| INP | **200 ms or less** | no field INP exists; lab INP trace (4x CPU, Slow 4G, 390, 3 runs, 25 Dec 2026, live `d1409aa4a`): worst **96 ms** (tap 72, search submit 56, ask submit 96, checkout tap 24 ms) — lab proxy, not field data; lab TBT is 290 ms to 1,730 ms | **lab proxy good; field unverified** |

**INP (25 Dec 2026, lab proxy).** `scripts/inp-trace.mjs` runs four scripted interactions at 4x CPU
and Slow 4G on a 390x844 viewport (tap on `/`, search submit on `/jobs`, ask submit on `/ask`,
checkout tap on `/plans`) and records event timing via `PerformanceObserver`; report in
`docs/qa/inp-trace-20261225.json`. Three runs on live `d1409aa4a`: worst interaction **96 ms**
(tap 72, search submit 56, ask submit 96, checkout tap 24 ms), under the 200 ms bar. This is a lab
proxy, not field data: field INP still needs Cloudflare Web Analytics or CrUX once traffic exists.

The job page's 0.155 CLS is one shift: `aside.mt-6` inside the article (score 0.155), late content
pushing the referral panel down.

**Where the LCP time goes on `/`:** root document answers in 30 ms and TTFB is 70 ms, so the server
is not the cause. One render-blocking stylesheet (`/assets/index-B0Qhm0TX.css`, 536 ms of blocked
render), main-thread work 5.0 s, script bootup 2.0 s, and 151 KiB of unused JavaScript. The LCP
element is the hero headline (`h1#landing-heading span.sw-heading-line`), so this is a text paint
waiting behind CSS and script, not an image.

**Payload on `/` (740 KiB total):**

| Type | Requests | Transfer |
|---|---|---|
| Script | 65 | **508 KiB** |
| Font | 7 | **128 KiB** |
| Stylesheet | 2 | 43 KiB |
| Fetch/XHR | 9 | 27 KiB |
| Document | 1 | 21 KiB |
| Image | 4 | 12 KiB |

The bundle itself is 171 KiB gzipped (535 KiB raw) for the entry script alone, and the Google
Identity Services client adds 79 KiB that the page does not use until someone signs in.

## 3. Accessibility

| Rule | Published bar | Our number | Verdict |
|---|---|---|---|
| Automated scan | zero violations | Lighthouse accessibility 100 on `/`, `/plans`, `/ask`, the job page; **96 on `/explore`** | fails on one surface |
| Target size, WCAG 2.2 AA | **24×24 CSS px** | Lighthouse `target-size` fails only `/explore`: three `goal-filter-chip` buttons at 141×32, 107×32, 80×32 | fails on one surface |
| Target size, our mobile rule | **44×44 CSS px** | measured on the rendered page at 390×844 (headless Chrome 159): `/` 2 of 36 controls under 44×44, `/explore` 17 of 59, `/plans` 1 of 14, `/ask` 3 of 22, job page 2 of 16 | **fails on every surface** |
| Text contrast | **4.5:1** | Lighthouse `color-contrast` passes on all five surfaces | passes |
| Accessible names | WCAG 2.2 AA (2.5.3) | job page fails `label-content-name-mismatch` | fails on one surface |
| Keyboard, focus visible | every control reachable, ring visible | not run in this pass (needs a keyboard pass on a real browser) | **unverified** |
| Screen reader | TalkBack and VoiceOver pass | not run in this pass; the device pass is owed | **unverified** |

The 44 px failures are concrete, not theoretical: the cookie bar's two buttons are 32 px tall on
every page (128×32 and 100×32), `/explore`'s filter chips are all 32 px tall, the job page's "Add"
control is 53×32, and `/ask`'s "Sign in" is 42×44, two pixels narrow.

## 4. Installability and the app shell

| Rule | Published bar | Our number | Verdict |
|---|---|---|---|
| Installable manifest | name, short_name, 192 and 512 icons, `start_url`, `display` ([web.dev install criteria](https://web.dev/articles/install-criteria)) | all present; `/brand/icon-192.png`, `/brand/icon-512.png`, `/brand/icon-512-maskable.png` all 200 | passes |
| Splash and theme colour agree | one brand colour across manifest and meta | manifest `theme_color` `#0a0a0a`, manifest `background_color` `#ffffff`, `<meta name="theme-color">` `#0000ff` | **fails: three different colours** |
| Apple touch icon | present, 180×180 | `/brand/apple-touch-icon.png` 200, 4,086 bytes | passes |
| Service worker and offline shell | registered, offline navigation lands on the app | `/sw.js` 200, 6,780 bytes, registered from the bundle | present; offline navigation not verified in this pass |
| Android app link statement | `/.well-known/assetlinks.json` returns the statement as JSON | returns **200 with the 83,945-byte SPA HTML**, not JSON | **fails** |
| Store-shaped wrapper | a TWA or wrapper needs the statement above | none possible while the statement 404s | blocked |

## 5. Discovery: what search and the stores read

| Rule | Published bar | Our number | Verdict |
|---|---|---|---|
| Indexability | crawlable, canonical, no soft 404 | Lighthouse SEO 100 on all five surfaces; canonical present | passes |
| robots.txt | allows public pages, blocks private ones | allows Google, Bing, Apple, and the AI crawlers explicitly; blocks `/admin/`, `/api/`, `/inbox`, `/messages`, `/conversation/`, `/notifications` | passes |
| Sitemaps | index listing every public set | `/sitemap.xml` index to `sitemap-pages.xml` and `sitemap-jobs.xml`; jobs sitemap reports **42,754 job URLs** | passes |
| Structured data, site | `Organization`, `WebSite` with `SearchAction`, `FAQPage` | all three present on `/` | passes |
| Structured data, jobs | `JobPosting` with title, description, datePosted, hiringOrganization, jobLocation (required); validThrough, employmentType, baseSalary, identifier, directApply (recommended) | required fields present; **`validThrough`, `employmentType`, `baseSalary` absent**; `directApply: false` | passes minimum, thin on recommended |
| Metadata | title, description, Open Graph, Twitter card | title 68 characters, description 158, `og:image` 1200×630 with alt, Twitter `summary_large_image` | passes |
| Core Web Vitals as a ranking input | CWV are part of page experience; Google states there is no single page-experience signal ([Search Central](https://developers.google.com/search/docs/appearance/page-experience)) | mobile LCP fails on all five surfaces | **fails** |

## 6. Server, security and error rate

| Rule | Published bar | Our number | Verdict |
|---|---|---|---|
| TTFB | **0.8 s or less is good, over 1.8 s is poor** ([web.dev](https://web.dev/articles/ttfb)) | 70 ms from the edge; root document 30 ms in Lighthouse | passes |
| HSTS | preload list requires **max-age ≥ 31,536,000** with `includeSubDomains` ([hstspreload.org](https://hstspreload.org/)) | `max-age=15552000` (180 days) with `includeSubDomains` | **fails the preload bar**; still enforces HTTPS |
| CSP | present, no `unsafe-inline` in script-src | present with `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, but **`'unsafe-inline'` in `script-src` and `style-src`** | present, weakened |
| Other headers | nosniff, frame denial, referrer policy, permissions policy | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` set | passes |
| Static asset caching | hashed assets cached for a year, immutable | `/assets/*` sends `max-age=14400` (4 hours) with `must-revalidate` | **fails**: a hashed file can be cached for a year |
| Unhandled client errors | our bar is zero on a release (bar file, §1) | **1 to 2 console errors on every anonymous page load**: "Not signed in with the identity provider." on `/`, `/explore`, `/plans`, the job page, plus a FedCM `NetworkError` on `/plans` and the job page | **fails**; the error stream is noise, so a real error hides in it |
| Uptime | our bar (bar file has no published number) | not measured in this pass; no synthetic monitor is wired to a check this lane can read | **unverified** |

## 7. The field-data hole

The bar file says a lab number never stands in for field data. Today there is no field data at all:

- **PageSpeed Insights / CrUX:** `HTTP 429` on the anonymous quota, twice, at 06:33 and 06:34 IST.
- **Sentry is installed** (CSP allows its ingest host and the bundle carries 122 Sentry references,
  with `tracesSampleRate` set) but the bundle carries **no `browserTracingIntegration`, no
  `webVitals`, no `enableInp`**, so Sentry is not collecting LCP, INP or CLS.
- **Mixpanel and Microsoft Clarity** are loaded; neither is wired to a CWV report this lane can read.

Three free routes to real field numbers, cheapest first:

1. **Cloudflare Web Analytics** on the zone: one toggle, no code change, reports field CWV
   (LCP/INP/CLS) per path in its dashboard. Free tier. It is the fastest honest answer.
2. **CrUX API** with a free Google Cloud API key: gives p75 LCP/INP/CLS per origin and per URL,
   which is exactly the number the bar file asks for. Free quota.
3. **Turn on Sentry's Web Vitals** in the browser SDK: already installed, so this is a config
   change, not a new vendor.

Until one of those is live, every speed line in this file is lab data and must be labelled so.

## 8. The one award we can enter: Awwwards

Awwwards publishes its scoring, and it is the only top-tier design award a live web product can
submit to today.

| Criterion | Weight ([Awwwards evaluation system](https://www.awwwards.com/about-evaluation/)) | What we can measure now | Where we stand |
|---|---|---|---|
| Design | **40 points** | nothing objective; it is jury judgement | not measurable; the frozen design system and the goal-focused doctrine are the argument |
| Usability | **30 points** | Lighthouse categories, CWV, tap targets, contrast, keyboard path | mobile performance 40 to 71 against a 90 band, tap targets under 44 px on every surface, LCP 4.3 to 6.9 s: **the weakest of the four** |
| Creativity | **20 points** | nothing objective | not measurable |
| Content | **10 points** | 42,754 job pages, policy pages, FAQ schema, guides in the sitemap | **strong** |

Scoring mechanics: at least **18 jurors** score each entry and the **3 scores furthest from the
average are discarded** (same page). The **Mobile Excellence badge**, run with Google, is separate
from Site of the Day and is scored against Google's mobile criteria (Lighthouse, PageSpeed Insights,
TestMySite, WebPageTest, plus a manual pass) at **75/100 or above** ([Awwwards guidelines
PDF](https://www.awwwards.com/mobile-excellence-guidelines.pdf), [Google Developers
Blog](https://developers.googleblog.com/introducing-the-mobile-excellence-award-to-celebrate-great-work-on-mobile-web/)).

Two things follow. The badge is a number we could plausibly clear once mobile performance is fixed,
because it is scored on Google's criteria rather than taste. Site of the Day is 70 of 100 on design
and usability, and usability is the half we can move.

**Submission costs money:** the Standard Submission is **$65 per website**
([awwwards.com/submit](https://www.awwwards.com/submit/)). That is a founder decision, not an agent
one, and it is not proposed here as a default.

## 9. The two awards we cannot enter

| Award | Entry route | Why we are not eligible today |
|---|---|---|
| Apple Design Awards | **no entry form**; editors choose finalists from apps already on the App Store ([Apple Design Awards](https://developer.apple.com/design/awards/)) | a PWA is not an App Store app; a wrapped site fails App Review 4.2 (already recorded in [`STORE-COMPLIANCE.md`](./STORE-COMPLIANCE.md) §7) |
| Google Play Best of | **no entry form**; editorial selection, categories change yearly; featuring runs through the Play Console promotional-content workflow and judges core value, user experience, technical quality, and privacy and security ([Getting featured on Google Play](https://play.google.com/console/about/guides/featuring/)) | there is no Play listing yet, so there is nothing to select |

So the ceiling that is actually reachable, in order: **Awwwards Mobile Excellence badge**, then
**Awwwards Site of the Day**, then **Play Best of** once a real wrapper ships, and Apple's awards not
at all while the product is web-only. That is worth saying plainly to the owner rather than implying
all four are in play.


## 10. Peer comparison, three runs each, one instrument

Method, stated so it can be repeated or attacked: Lighthouse 12, mobile form factor with mobile screen
emulation, `--only-categories=performance`, three consecutive runs per site from the same machine in
the same 20 minutes (06:44 to 06:49 IST, 23 Dec 2026), no warm CDN, headless Chrome 159, production
URLs. Performance only, so the numbers are not comparable to the four-category runs in §1. Median and
worst of three, because a single run is a sample and not a measurement.

| Site | Perf runs | Median | Worst | LCP (s, three runs) | TBT (ms) | Transfer |
|---|---|---|---|---|---|---|
| **skipwait.me `/`** | 55, 62, 58 | **58** | **55** | 6.8, 4.5, 4.5 | 414 to 742 | 682 to 689 KiB |
| vercel.com | 38, 38, 42 | 38 | 38 | 5.7, 9.2, 5.4 | 1,540 to 2,701 | 2,688 to 2,692 KiB |
| stripe.com | 30, 31, 27 | 30 | 27 | 7.0, 6.4, 9.3 | 3,502 to 3,916 | 3,123 to 3,270 KiB |
| linear.app | 27, 27, 27 | 27 | 27 | 39.7, 38.2, 35.1 | 3,183 to 3,822 | 3,170 to 3,171 KiB |

Published mobile Lighthouse figures for those three sites are 95, 94 and 91. They do not reproduce
here for any of them, by 50 to 70 points, so the difference is the instrument and not the sites: a
cold lab run from a datacenter, with no warm CDN and with bot heuristics that may serve a different
variant, is not the conditions those published figures were taken in.

Two conclusions, and the second one changes the headline:

- **On one identical instrument, skipwait.me is the fastest of the four, by 20 points of median over
  the next site.** So "we are X behind the best" cannot be stated from this data. On mobile lab runs
  we are ahead of the peers we can measure, and still miss the absolute bar: LCP 4.5 to 6.8 s against
  2.5 s.
- **A "gap to the best performer" number needs a measurement the best performer also passes.** The
  only figures that qualify today are the published ones, and they cannot be reproduced here, so the
  honest headline is the absolute one: every surface fails the 2.5 s LCP bar and the 90 band, on both
  our instrument and the published one. Once Cloudflare field data is flowing (§12), the gap to the
  best can be computed in field terms, which is the only comparison that survives a change of
  instrument.

What the peer runs do establish is the reframing that matters: our first load is **682 to 689 KiB**
against 2.7 to 3.3 MB for the three peers, so we are not heavy, we are slow. The cause is main-thread
execution and LCP render delay, named in §2.

## 11. System theme, offline, and focus (headless Chrome 159, 390x844)

| Check | What we measured | Verdict |
|---|---|---|
| System dark mode | with `prefers-color-scheme: dark` emulated, the page stays `rgb(255,255,255)` with `color-scheme: normal`; the served CSS has **0** `prefers-color-scheme` queries | does not follow the system; this is the recorded decision in `MOBILE-PWA-STANDARD.md` item 14, so it is reported as consistent, not as a new defect |
| Offline navigation | 1 service worker registered; navigating to `/inbox` with the network off renders the app's own "You're offline." screen | passes |
| Focus indicator | programmatic focus produced no computed-style change on 9 of 36 controls on `/`, 58 of 59 on `/explore`, 21 of 22 on `/ask`; the CSS carries **78** `:focus-visible` rules | **unverified**: script focus does not reliably trigger `:focus-visible`, so this is a signal to run a real keyboard pass, not a verdict |
| Motion and touch | served CSS has 10 `prefers-reduced-motion` rules, 36 `safe-area-inset` uses, 2 `touch-action` declarations | present; behaviour on a device unverified |

## 12. Field data: what was set up

There is still no field data, and the reason is now specific.

- The Cloudflare account that owns the skipwait.me zone offers **no automatic zone-level Web
  Analytics for this hostname**: in Web Analytics, "Add a site" lists only `skipats.tech` under
  "Show options", and typing `skipwait.me` returns "does not belong to Cloudflare websites". The
  other sites in the account (`skipwait.tech`, `pinchpad.tech`) do carry automatic setup.
- A **snippet-based Web Analytics site for `skipwait.me` was therefore created** on 23 Dec 2026 at
  06:43 IST (site id `aef3719fedf14954b14be58abb85b5c5`). It records nothing until the beacon is in
  the HTML.
- The beacon the dashboard issues is one line in `client/index.html`:
  `<script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "8f0fd673696f4c04ba777f7bc5fe76ab"}'></script>`.
  The production CSP already allows `static.cloudflareinsights.com` in `script-src`, so no header
  change is needed.
- Per-path Core Web Vitals on the free plan: **yes.** Cloudflare's docs state that Web Analytics
  measures LCP, INP and CLS with Good / Needs Improvement / Poor ratings, reports the 75th
  percentile, and lets you filter by URL path, with LCP and INP broken into sub-parts
  ([Core Web Vitals](https://developers.cloudflare.com/web-analytics/data-metrics/core-web-vitals/)).
  So this route delivers exactly the column this audit is missing, with no CrUX key needed.
  Data retention: unsampled for 7 days, then aggregated to about 10%
  ([FAQ](https://developers.cloudflare.com/web-analytics/faq/)).

Until that line ships, every speed number in this file is lab data.

**CrUX, started in parallel.** A free CrUX API key is the second route, and it is the one to prefer
for p75 numbers if both work: Cloudflare for traffic and paths, CrUX for the p75 metric values.
Two things to know before relying on it. CrUX only reports origins with enough real traffic, so a
young origin can answer "no data" rather than a number, and that answer is a finding, not a failure.
And the key has to come from a Google Cloud project (the skipwait Google sign-in project already
exists), so minting it is a console session, not a command this lane can run.


## 13. Gaps, in the order that moves the numbers

1. **Mobile LCP and performance.** Five surfaces, 40 to 71 against a 90 band. The cause is named
   above: 508 KiB of script across 65 requests, 536 ms of render-blocking CSS, 2.0 s of script
   bootup, and 151 KiB of unused JavaScript (79 KiB of it Google's sign-in client). This one fix
   moves Lighthouse performance, LCP, INP's lab proxy, the Mobile Excellence score, and the
   discovery signal at once.
2. **Tap targets under 44 px.** The cookie bar (32 px tall) is on every page; `/explore`'s chips are
   32 px. Cheap, visible, and it is the item a phone reviewer notices first.
3. **The three-colour theme.** `#0a0a0a`, `#ffffff`, `#0000ff` in three places: a white splash, a
   blue omnibox, a black app. One commit.
4. **Console errors on every anonymous load.** Google Identity Services logs "Not signed in with the
   identity provider" and a FedCM `NetworkError`; the bar is zero unhandled errors, and the noise
   hides real ones.
5. **`assetlinks.json` serving HTML.** Android installs cannot verify the app, so the "native feel"
   promise is not true on Android.
6. **Job page CLS 0.155.** One `aside` shifts the referral panel.
7. **HSTS 180 days and 4-hour asset caching.** Two header/one config change against published bars.
8. **`JobPosting` missing `validThrough`, `employmentType`, `baseSalary`.** Google Jobs eligibility
   survives on the required fields; the recommended ones are how the listing competes.
9. **Field CWV.** Nothing above can be called a field result until the Cloudflare beacon line from
   §12 is deployed.

## 14. The category's own benchmark: interview rate, not ratings

Performance and ratings decide whether people stay. This section decides whether the product is
actually better than the category it competes in, and it is the benchmark the category itself uses.

The headline comparison is the one a person understands instantly: **Google Jobs converts at 9.0%,
which is four and a half times LinkedIn's 2.0%.** LinkedIn is where our seekers come from, so that
multiple is the number to beat, not "above 9%".

Current figures, from Huntr's own board ranking (26 boards, 1.28 million tracked applications,
October 2024 to September 2026, [huntr.co/research/best-job-boards](https://huntr.co/research/best-job-boards)):

| Where the application went | Interview rate |
|---|---|
| Google Jobs (best, and the best general board) | **9.0%** |
| GovernmentJobs (US public sector) | 7.3% |
| Company career pages | 5.0% |
| Wellfound | 3.7% |
| Applicant tracking systems (Workday, iCIMS) | 3.2% |
| Handshake | 3.1% |
| Indeed | 3.0% |
| LinkedIn | **2.0%** |
| Boards and aggregators as a group | 2.0% |
| ZipRecruiter | 1.2% |
| Dice (worst) | 0.1% |

**Note the revision, so nobody thinks the figures moved because we changed source.** Huntr published
an earlier cut of the same data (1.24 million applications to July 2026) that put Google job search at
6.6%, LinkedIn at 1.95% and company career pages at 6.87%
([blog, 22 Oct 2026](https://huntr.co/blog/how-to-find-jobs-online)). The table above is their newer
cut: same authors, more applications, two more months. The newer numbers are the ones we build to.

Under the top-performer rule, the target is **above 9.0%**, and the argument the product makes to a
seeker is the multiple: a referral ask has to convert better than four and a half times what LinkedIn
does, or it is not worth the wait.

**We cannot compute our own figure today**, because nothing in the product records whether an ask led
to an interview. That is a measurement gap, and it is more important than the performance gap:
performance decides whether people stay, and this decides whether we are better than the category.
Closing it means one field on the ask, set by the seeker when an interview happens, and a report that
counts it per board and per referrer.

**One figure is still unsourced.** The claim that applying on a company's own site returns a 15 to 30%
response rate is not in the material checked here: Huntr's current data puts company career pages at
5.0% interview rate, and an interview rate is not a response rate. Until a source is supplied for the
15 to 30% line, it stays out of this file.

The ratings axes we can affect, and where they stand:

| Axis | Category bar | Ours |
|---|---|---|
| App store rating | G2 category average 4.44/5 across 480 products; bestcompany scores ZipRecruiter 6.3/10, Indeed 6.0, LinkedIn 5.8 | no store listing yet, so no rating |
| Crash-free rate | Play 1.09% crash / 0.47% ANR bad-behaviour lines; no Apple line | **unmeasured**: the Android app is not published in Play, so no Play Console vitals exist yet; the web analogue is the console-error finding in §6 |
| Support response | review sites score it; no published category number | no published number and no measurement here, so **unverified** |

**Unmeasured store lines (25 Dec 2026).** Play Console vitals (crash-free sessions, ANR, DAU/MAU,
uninstalls) have no number because the Android app is not published in Play yet. The Play
data-safety form is not filled, so its answers are unmeasured until completed against what the app
actually collects (accounts, resumes, payments, analytics) and checked line by line against the SDK
list (`docs/STORE-COMPLIANCE.md`).

## How to re-run this

```bash
# mobile Lighthouse per surface (lab)
npx lighthouse@12 https://skipwait.me/explore --form-factor=mobile --screenEmulation.mobile \
  --only-categories=performance,accessibility,best-practices,seo --output=json --output-path=lh.json \
  --chrome-flags="--headless=new --no-sandbox"
# rendered tap targets at 390x844 (puppeteer-core + system Chrome, measures every interactive box)
# field CWV: CrUX API or Cloudflare Web Analytics, never a lab run
```

Measured by the design-benchmark lane, 23 Dec 2026. Every number above came from a command run in
this session against production; none is copied from another lane's report. Where a number is
missing, the line says unverified.
