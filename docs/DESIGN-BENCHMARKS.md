# Design benchmarks: the published bars we build to

Owner, 23 Dec 2026: skipwait.me is built to the published bars of the top-rated websites and apps
from Apple and Google. His purpose, in his words: match the numbers so the ranking algorithms
recommend us, and get us selected for best designed app.

Two rules make this usable rather than decorative:

1. **A claim about a screen needs a number.** "Fast", "stable", "accessible" and "ready" are not
   claims until a measurement is next to them.
2. **A number needs a source.** Every bar below names where it comes from. Where a rule has no
   published number, this file says so instead of inventing one.

## 1. Stability

| Metric | Published bar | Source | How we measure |
|---|---|---|---|
| User-perceived crash rate (Android) | below **1.09%** of daily active users; per-device bad behaviour at **8%** | Google Play's app quality bar, [Android Developers Blog, 2022](https://android-developers.googleblog.com/2022/10/raising-bar-on-technical-quality-on-google-play.html); [Play Console Help](https://support.google.com/googleplay/android-developer/answer/9844486) | Android vitals in Play Console, after the wrapper ships |
| User-perceived ANR rate (Android) | below **0.47%**; per-device **8%** | same | same |
| Core value: DAU/MAU | at or above **8%** | [Play Console Help](https://support.google.com/googleplay/android-developer/answer/9844486) | Play Console |
| User loss rate (uninstalls) | below **5%** | same | Play Console |
| Crash-free sessions (iOS) | **No published Apple bar.** 99.5% is an industry convention, not an Apple rule | Apple's [App Crashes](https://developer.apple.com/documentation/analytics-reports/app-crashes) documentation describes the reports, not a threshold | App Store Connect / Xcode Organizer, reported as measured |
| Web client errors | no published bar; we hold to zero unhandled errors on a release and treat any new error type as a defect | — | Sentry |

**Unmeasured inputs (25 Dec 2026):** the Android app is not published in Play, so Play Console
vitals (crash rate, ANR, DAU/MAU, uninstalls) have no number yet; the Play data-safety form is not
filled, so its answers are unmeasured until completed against what the app collects and checked
line by line against the SDK list.

## 2. Speed, measured on the web we ship

| Metric | Published bar | Source | How we measure |
|---|---|---|---|
| Largest Contentful Paint | **2.5 s or less** | [web.dev Core Web Vitals](https://web.dev/articles/vitals) | field data at the 75th percentile, mobile and desktop separately; Lighthouse is a lab proxy and must be labelled as one |
| Interaction to Next Paint | **200 ms or less** | same | field data at the 75th percentile (Cloudflare Web Analytics or CrUX); lab proxy `scripts/inp-trace.mjs` (4x CPU, Slow 4G, 390, 3 runs, 25 Dec 2026, live `d1409aa4a`): worst 96 ms across tap/search/ask/checkout — labelled lab, never field |
| Cumulative Layout Shift | **0.1 or less** | same | same |

A lab number (Lighthouse, a local trace) never stands in for field data in a report. If field data
does not exist yet, say "no field data", not "fast".

## 3. Accessibility

| Requirement | Published bar | Source | How we measure |
|---|---|---|---|
| Target size | **24×24 CSS px minimum** (WCAG 2.2 AA, SC 2.5.8) — our own mobile standard is stricter at **44×44** and the stricter rule wins | [W3C Understanding SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html); [`docs/MOBILE-PWA-STANDARD.md`](./MOBILE-PWA-STANDARD.md) | axe on the page plus a thumb check on a device |
| Text contrast | **4.5:1** for normal text, **3:1** for large text | [W3C Understanding SC 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) | contrast measurement on the rendered colours, not the token values |
| Keyboard and focus | every control reachable, focus visible, no trap | WCAG 2.2 AA (2.1.1, 2.4.7) | keyboard-only pass on the screen |
| Apple's 44×44 pt | widely cited from the Human Interface Guidelines; the HIG page did not return its text to a fetcher in this check, so treat the number as unverified here | [HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout) | not relied on: our own 44×44 CSS px rule already covers it |

## 4. What the design awards actually judge

Neither award publishes a numeric threshold, and pretending otherwise would be the invention this
file exists to prevent.

- **Apple Design Awards:** judged on innovation, ingenuity and technical achievement, by people, not
  by a score. Source: [Apple Design Awards](https://developer.apple.com/design/awards/).
- **Google Play Best of:** editorial, with categories that change year to year. There is no published
  cut-off to hit.

So "selected for best designed app" is not a number to optimise. It follows from being inside every
number above, plus the craft rules already frozen in `DESIGN.md` and the goal-focused doctrine.

## 5. How a claim is written

Every claim about a surface carries five things, or it is labelled **unverified**:

1. the metric and the number,
2. the tool that measured it,
3. the date and the sample (sessions, page loads, devices),
4. the surface and the build it was measured on,
5. whether it is field data or lab data.

Example of a claim that counts: "LCP 2.1 s at p75 on mobile, CrUX field data, 23 Dec 2026, /explore,
build `e7970a98`."

Example of a claim that does not: "The page feels fast."

## 6. Where the bars do not exist yet

- **iOS crash-free rate:** no Apple bar; we measure and report, and we do not quote 99.5% as Apple's.
- **Web crash rate:** no industry bar comparable to Play's; we hold to zero unhandled errors.
- **Battery and wake locks (Android):** Play publishes a partial wake lock threshold, but it is in
  beta and does not affect discoverability, so it is not a bar we build to yet.
- **Award selection:** editorial, no number.

If a store or a standards body publishes a new number, this file gets it with its source in the same
change that finds it, and the old line is corrected rather than kept for comfort.

## 7. Lighthouse and per-route budgets

Lighthouse is the lab instrument both stores' guidance and Awwwards' mobile badge are scored with, so
its bands are a bar, not a preference.

| Metric | Published bar | Source | How we measure |
|---|---|---|---|
| Lighthouse category scores | **90 to 100 is the green band**; "sites should strive to have a good score (90-100)" | [Lighthouse performance scoring](https://developer.chrome.com/docs/lighthouse/performance/performance-scoring) | one run per route, mobile and desktop separately, production URL, result recorded with the build sha |
| Performance per route | **90 or above, mobile and desktop** | same band, applied per route | Lighthouse 12, `--form-factor=mobile --screenEmulation.mobile` |
| Accessibility, best practices, SEO | **100, no exceptions** | same band; accessibility is also a WCAG obligation below | same run |
| Best-practices floor | 100 means zero `errors-in-console`, zero deprecated APIs, valid source maps | same band | same run |

**Our own budgets (no published number; these are ours and are labelled so).** A budget is only real
if a build fails when it is exceeded, so each line names what is measured:

| Budget | Ours | Why this number |
|---|---|---|
| Entry JavaScript per route | **170 KiB gzipped or less** | the widely used performance-budget figure for a first-load JS payload; above it, main-thread time on a mid-range phone stops fitting inside a 200 ms INP |
| Third-party JavaScript | **50 KiB gzipped or less, and nothing loaded before first paint that the first screen does not use** | the Google sign-in client alone is 79 KiB and is unused until someone taps sign in |
| CSS per route | **50 KiB gzipped or less** | render-blocking bytes are the cheapest thing to cut and the most direct LCP cost |
| Fonts | **4 files, 120 KiB or less, `font-display` set, the two above-the-fold faces preloaded** | a text LCP waits on its font |
| Images above the fold | **200 KiB or less, modern formats, explicit dimensions** | explicit dimensions are also what keeps CLS at 0 |
| Total transfer, first load, mobile | **1 MiB or less** | the sum of the above, with headroom |
| Total blocking time (lab) | **200 ms or less** | the lab proxy for INP; labelled TBT, never INP |
| Asset caching | hashed files under `/assets/` cached **1 year, `immutable`** | a content-hashed filename never changes, so revalidation is pure waste |

## 8. Server response and TTFB

| Metric | Published bar | Source | How we measure |
|---|---|---|---|
| TTFB | **0.8 s or less is good; over 1.8 s is poor** | [web.dev: TTFB](https://web.dev/articles/ttfb) | real navigation timing per route, p75, mobile network profile; Lighthouse's `server-response-time` is the lab cross-check |

TTFB is not a Core Web Vital, but it is the floor under FCP and LCP: a route that answers in 0.8 s
cannot paint its largest element at 2.5 s without heroics.

## 9. Uptime and error rate

| Metric | Bar | Source | How we measure |
|---|---|---|---|
| Availability | **99.9% per calendar month** (43m 12s of downtime) | **ours.** No vendor-neutral published bar applies to a Cloudflare-hosted web app; Cloudflare's own SLA covers enterprise plans, not this deployment | an external synthetic check on `/` and `/api/health` every minute, plus Cloudflare's own analytics |
| Unhandled client errors | **zero new error types per release; zero unhandled errors on the five public surfaces** | **ours**, extending §1's web error line | Sentry, per release, with the release sha attached |
| Server 5xx rate | **below 0.1% of requests** | **ours** | Cloudflare analytics and the API's own logs |
| API latency | **p95 under 500 ms for read routes** | **ours** | the API's request logs |

A bar of "zero errors" is only honest if the error stream is clean, so console noise counts as a
defect: an anonymous page load that logs two identity-provider errors has already broken the bar.

## 10. Security headers and browser safety

These are the browser-safety checks Lighthouse's best-practices category scores, plus the headers a
security review looks for.

| Header / check | Bar | Source | How we measure |
|---|---|---|---|
| `Strict-Transport-Security` | **`max-age` ≥ 31,536,000 with `includeSubDomains`** (the preload requirement) | [hstspreload.org](https://hstspreload.org/) | response headers on `/` and an API route |
| `Content-Security-Policy` | present, `object-src 'none'`, `frame-ancestors 'none'`, **no `unsafe-inline` in `script-src`** | **ours**, following the CSP guidance MDN and OWASP publish | response headers; Lighthouse `csp-xss` |
| `X-Content-Type-Options` | `nosniff` | same practice | response headers |
| Frame embedding | denied (`frame-ancestors 'none'` and `X-Frame-Options: DENY`) | same practice | response headers |
| `Referrer-Policy` | `strict-origin-when-cross-origin` or stricter | same practice | response headers |
| `Permissions-Policy` | camera, microphone and geolocation off unless a surface needs them | same practice | response headers |
| Mixed content, HTTPS | none | Lighthouse best practices | Lighthouse |
| Dependency vulnerabilities | no open high or critical advisory | **ours** | the repo's dependency scan on each release |

## 11. SEO, structured data and what the stores read

| Requirement | Bar | Source | How we measure |
|---|---|---|---|
| Indexability | every public page crawlable, self-canonical, no soft 404 | [Google Search Essentials](https://developers.google.com/search/docs/essentials) | Lighthouse SEO, plus a crawl of the sitemap sample |
| robots.txt | public pages allowed, private paths disallowed, one shared group so each bot gets the same rules | same | the live file |
| Sitemaps | an index listing every public set, generated from live data | same | the live index and each child sitemap's URL count |
| Site structured data | `Organization`, `WebSite` with `SearchAction`, and `FAQPage` where the FAQ is real | [Google structured data docs](https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data) | Rich Results test and the page's JSON-LD |
| Job structured data | `JobPosting` with **title, description, datePosted, hiringOrganization, jobLocation** required, plus **validThrough, employmentType, baseSalary, identifier, directApply** recommended | [Google `JobPosting` docs](https://developers.google.com/search/docs/appearance/structured-data/job-posting) | JSON-LD on a sample of job pages |
| Store listing assets | icon **512×512** (≤1024 KB), feature graphic **1024×500**, at least 2 screenshots per device type, up to 8 | [Play Console: preview assets](https://support.google.com/googleplay/android-developer/answer/98661551) | the listing, once it exists |
| Data safety form | every collected data type and SDK declared accurately | [Play Console: Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) | the form, completed against what the app collects (accounts, resumes, payments, analytics) and checked line by line against the SDK list — **unmeasured** (form not filled) |
| Metadata | title, description, Open Graph image with alt text, Twitter card | **ours**, following Google's title and snippet guidance | the rendered page head |

## 12. The one award with a published score

Section 4 covers the two editor-picked awards. Awwwards is different: it publishes both the weighting
and the scoring mechanics, and it is the only top-tier design award a live web product can submit to.

| Item | Published figure | Source |
|---|---|---|
| Scoring weights | **Design 40, Usability 30, Creativity 20, Content 10** | [Awwwards evaluation system](https://www.awwwards.com/about-evaluation/) |
| Jury | at least **18 jurors**; the **3 scores furthest from the average are discarded** | same |
| Mobile Excellence badge | **75/100 or above** against Google's mobile criteria (Lighthouse, PageSpeed Insights, TestMySite, WebPageTest, manual pass) | [Awwwards guidelines](https://www.awwwards.com/mobile-excellence-guidelines.pdf); [Google Developers Blog](https://developers.googleblog.com/introducing-the-mobile-excellence-award-to-celebrate-great-work-on-mobile-web/) |
| Cost to enter | **$65 per website** for the Standard Submission | [awwwards.com/submit](https://www.awwwards.com/submit/) |

Because 70 of 100 is design and usability, and usability is measurable, the badge and Site of the Day
are pursued through the same work: get mobile Lighthouse into the green band, hold every tap target at
44 px, and keep CLS at 0. Entry costs money, so submitting is a founder decision and never an agent's.

## 13. Where the bars still do not exist

Extending §6:

- **Uptime and error-rate SLOs** are ours; no standards body publishes a number for a web app.
- **JavaScript, CSS, font and image budgets** are ours; Google publishes the metrics and the advice,
  not a per-route byte budget.
- **Asset cache lifetime** is ours: one year with `immutable` is the practice for content-hashed
  files, not a published rule.
- **Field INP** needs real-user data; where CrUX has no sample, the metric is unverified rather than
  passing.
- **Apple's 44×44 pt** remains unverified as an Apple citation in this file; our own 44×44 CSS px rule
  is the one that binds.
- **Award selection** stays editorial for Apple and Play, and Awwwards' design and creativity
  criteria stay jury judgement even though its usability half is measurable.
