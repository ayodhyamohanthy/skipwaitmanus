# Design benchmark audit - 2 January 2027

Standard audited: `docs/DESIGN-BENCHMARKS.md` (195 lines, 13 sections, 60 table rows, 21 source links).
Build audited: **9b6772e01876c95b4d0956d4451a5ba2d9d56756**, web and API both, builtAt 2027-01-02T02:51:49.176Z,
read busted at 09:01-09:07 IST on 2 Jan 2027.
Supersedes the 23 Dec 2026 audit.

Instruments, named so no number can be read as another's:
- **Rig A** - `tbtlcp.mjs`, 412x823 DPR 1.75, CPU 4x, 150 ms RTT, 200 kB/s both ways, cache off, 9 s window.
- **LH 13.9.0** - Lighthouse, mobile, `--throttling-method=simulate`, production URL.
- **curl** - served headers, bytes, JSON-LD.
No field data exists for this origin (PSI real-user section reads "No Data" for both `/explore/wipro` and `/`), so every
number below is lab and is labelled as such.

## Verdict per section

| # | Section | Status |
|---|---|---|
| 1 | Stability | **UNMEASURED** - no app in Play, no Play vitals; error-rate bar not read this pass |
| 2 | Speed | **MEASURED, LAB ONLY** - LCP and CLS pass on the rig, INP unmeasured, no field data |
| 3 | Accessibility | **MEASURED** - Lighthouse 100 on both routes; device thumb check not done |
| 4 | What the awards judge | **NO BAR** - editorial, nothing to measure |
| 5 | How a claim is written | **PROCESS** - no number |
| 6 | Where bars do not exist | **N/A** - a list, not a bar |
| 7 | Lighthouse and per-route budgets | **MEASURED** - 3 of 8 checks fail (perf both routes, entry JS, TBT marginal) |
| 8 | Server response and TTFB | **MEASURED** - warm passes, cold first request fails |
| 9 | Uptime and error rate | **UNMEASURED** - no synthetic history or error stream read from here |
| 10 | Security headers | **MEASURED** - 2 of 7 fail (HSTS length, `unsafe-inline` in `script-src`) |
| 11 | SEO, structured data, stores | **MEASURED** - crawl and markup pass; `baseSalary` absent; data-safety form unmeasured |
| 12 | Awwwards published score | **PARTIAL** - mechanics published, badge not evidenced (mobile perf below green band) |
| 13 | Where bars still do not exist | **N/A** |

## 1. Stability - UNMEASURED

Play vitals (crash rate 1.09%, ANR 0.47%, DAU/MAU 8%, uninstalls 5%) have no number: the Android app is not
published, so Play Console reports nothing. Apple publishes no crash-free bar. The web client-error bar ("zero new
error types per release") was **not** read this pass - it needs Sentry, not the public site - so it is unverified
rather than passing.

## 2. Speed - MEASURED, LAB ONLY

| Metric | Bar | Rig A, job page | Rig A, /explore/wipro | Verdict |
|---|---|---|---|---|
| LCP | 2.5 s | 700 / 744 / 764 ms | 496 / 496 / 516 ms | **pass** (lab) |
| CLS | 0.1 | 0 / 0.0184 / 0 | 0.0904 / 0.0904 / 0.0904 | **pass** (lab), wipro at the edge |
| INP | 200 ms | not measured | not measured | **unmeasured** |

Lighthouse's simulated LCP on the same build reads **4.9 s** (job) and **3.4 s** (wipro), 6x the rig's observed
number on the same page. Both are lab instruments and they disagree; neither is field data. Until someone reconciles
them, quote the rig for observed LCP and name Lighthouse as a simulated figure, never as the page's LCP.

## 3. Accessibility - MEASURED

Lighthouse 13.9.0 accessibility score **100** on the job page and **100** on `/explore/wipro`. That covers the
axe-detectable rules (names, roles, contrast as computed). It does **not** cover the 44x44 thumb check or a
keyboard-only pass on a device, which the standard asks for and which were not done this pass.

## 4. What the design awards judge - NO BAR

Neither award publishes a numeric threshold. Nothing to measure; nothing claimed.

## 5. How a claim is written - PROCESS

No number. This audit follows it: every line names metric, tool, date, surface, build and lab-or-field.

## 6. Where the bars do not exist - N/A

A list of absences, unchanged.

## 7. Lighthouse and per-route budgets - MEASURED

| Check | Bar | Job page | /explore/wipro | Verdict |
|---|---|---|---|---|
| Performance | 90+ | **78** | **84** | **FAIL both** |
| Accessibility | 100 | 100 | 100 | pass |
| Best practices | 100 | 100 | **96** (`errors-in-console`) | **FAIL wipro** |
| SEO | 100 | 100 | **66** (`is-crawlable`) | **FAIL wipro, by design** |

The wipro SEO 66 is the policy working: that company has no jobs, its page is deliberately `noindex,follow`, and the
audit correctly fails on `is-crawlable`. The bar as written says "100, no exceptions", so either the bar or the
policy needs a line saying which pages it applies to.

Budgets, from Lighthouse's own resource summary (transfer bytes, mobile):

| Budget | Ours | Job page | /explore/wipro | Verdict |
|---|---|---|---|---|
| Entry JavaScript | 170 KiB | **525 KiB** (63 reqs) | **460 KiB** (80 reqs) | **FAIL both** |
| Third-party JS | 50 KiB | 20.7 KiB | **127 KiB** (6 reqs) | **FAIL wipro** |
| CSS | 50 KiB | 43 KiB | 43.6 KiB | pass |
| Fonts | 4 files, 120 KiB | 3 files, 58 KiB | 2 files, 36 KiB | pass |
| Total first load | 1 MiB | 702 KiB | 566 KiB | pass |
| TBT (lab) | 200 ms | 220 ms (LH) / 191-245 (rig) | 320 ms (LH) / 165-179 (rig) | **marginal fail on LH** |
| Asset caching | 1 yr immutable | `max-age=31536000, immutable` | same | pass |

The entry-JavaScript overrun is the single largest gap in this audit: three times the budget on both routes.

## 8. Server response and TTFB - MEASURED

Bar: 0.8 s good, 1.8 s poor.

| Route | Warm runs (Rig A) | Cold first run | Verdict |
|---|---|---|---|
| Job page | 463 / 512 / 532 ms | 5,320 ms | warm **pass**, cold **fail** |
| /explore/wipro | 364 / 382 / 382 ms | 4,104 ms | warm **pass**, cold **fail** |

The cold number is a first-request-after-idle cost and it is real to the first visitor of the day. It is not
explained in this audit; it is recorded.

## 9. Uptime and error rate - UNMEASURED

99.9% availability, zero unhandled client errors, 5xx under 0.1% and API p95 under 500 ms are our own bars and none
of them can be read from the public site. This pass saw only spot health reads, all `ok`. Calling that "uptime met"
would be exactly the false green the standard exists to prevent.

## 10. Security headers - MEASURED

| Header | Bar | Served | Verdict |
|---|---|---|---|
| `Strict-Transport-Security` | max-age >= 31,536,000 + includeSubDomains | `max-age=15552000; includeSubDomains` | **FAIL** (180 days, half the preload bar) |
| `Content-Security-Policy` | object-src none, frame-ancestors none, no `unsafe-inline` in script-src | object-src 'none', frame-ancestors 'none', **script-src includes 'unsafe-inline'** | **FAIL** on the inline rule |
| `X-Content-Type-Options` | nosniff | nosniff | pass |
| Frame embedding | denied | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | pass |
| `Referrer-Policy` | strict-origin-when-cross-origin or stricter | `strict-origin-when-cross-origin` | pass |
| `Permissions-Policy` | camera, mic, geolocation off unless needed | `camera=(), microphone=(), geolocation=(self)` | pass |
| Mixed content | none | none observed on either route | pass |

## 11. SEO, structured data and what the stores read - MEASURED

| Requirement | Bar | Served | Verdict |
|---|---|---|---|
| Indexability | public pages crawlable, self-canonical, no soft 404 | 766 indexable company pages serve `index,follow`; 132 empty ones serve `noindex,follow` by policy | pass, with the §7 note |
| robots.txt | public allowed, private disallowed, one shared group | 2,062 bytes, 22 `Allow` API lines, `/admin/`, `/api/`, `/inbox`, `/messages`, `/notifications`, `/requests`, `/settings` disallowed | pass |
| Sitemaps | index of every public set, generated from live data | index with 3 entries; pages 767 companies / 820 locs; jobs 50,000 + 6,640 | pass (see #7913 on the pages file breathing) |
| Site structured data | Organization, WebSite + SearchAction, FAQPage where real | company pages carry Organization x2, BreadcrumbList, WebSite, SearchAction | pass |
| Job structured data | required: title, description, datePosted, hiringOrganization, jobLocation; recommended: validThrough, employmentType, baseSalary, identifier, directApply | all required present; description 5,170 chars; validThrough 2027-01-02T06:00:25Z; employmentType, identifier, directApply present; **baseSalary absent** | pass on required, one recommended field missing |
| Store listing assets | icon 512x512, feature graphic, 2-8 screenshots | no listing exists | unmeasured |
| Data safety form | every type and SDK declared | form not filled | **unmeasured** |
| Metadata | title, description, OG image with alt, Twitter card | present on both sampled routes | pass |

## 12. The one award with a published score - PARTIAL

The mechanics are published and unchanged (Design 40, Usability 30, Creativity 20, Content 10; >=18 jurors, three
scores discarded; Mobile Excellence at 75/100 against Google's mobile criteria; $65 to enter). What is not evidenced
is the badge: our own mobile Lighthouse performance is 78 and 84, below the 90 green band the badge's Google
criteria lean on. Entry costs money and is a founder decision.

## 13. Where the bars still do not exist - N/A

Unchanged: SLOs, byte budgets and cache lifetime are ours; field INP needs real users; Apple's 44x44 pt stays
unverified as an Apple citation; award selection stays editorial.

## What changed since the 23 Dec audit

Measured for the first time on a named build: per-route Lighthouse in all four categories, the six byte budgets from
Lighthouse's resource summary, TTFB warm and cold, the seven security headers against the bar as written, the live
robots file, the sitemap counts, and the full JobPosting field list.
Newly failing, and not previously recorded: HSTS max-age at half the preload bar; `unsafe-inline` in `script-src`;
entry JavaScript at 3x budget on both routes; mobile performance below the green band on both routes.
Newly passing: JobPosting required fields complete with a derived `validThrough`, and a 5,170-character description.
Still unmeasured and unchanged from December: Play vitals, the error streams, uptime, INP, the data-safety form and
the store listing.
