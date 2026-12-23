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

## 2. Speed, measured on the web we ship

| Metric | Published bar | Source | How we measure |
|---|---|---|---|
| Largest Contentful Paint | **2.5 s or less** | [web.dev Core Web Vitals](https://web.dev/articles/vitals) | field data at the 75th percentile, mobile and desktop separately; Lighthouse is a lab proxy and must be labelled as one |
| Interaction to Next Paint | **200 ms or less** | same | same |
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
