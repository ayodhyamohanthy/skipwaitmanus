# Landing globe art

Decorative dotted globe for the landing hero (`aria-hidden`, no interaction). It loads AFTER first paint (idle fetch in LandingGlobe.tsx) and is injected as inline vector shapes, so it is never a largest-contentful-paint candidate and never sits in the critical path. Reserved box: no layout shift.

- Land dots: the approved concept (preview-assets.json, "globe") states "Land: Natural Earth 1:110m, public domain"
  (https://www.naturalearthdata.com/about/terms-of-use/). This file is that concept geometry with the six logo
  labels removed. The exact Natural Earth release and the dot-sampling script are not recorded in the concept: unverified.
- Orbit rings: two decorative ellipse/curve strokes. No pins, pulses, people, counts or
  activity. The globe does not show where referrers are and implies no coverage.
- Size: under 30KB gzip (see PR for the measured value).
- Company tiles over the globe are HTML (`LandingGlobe.tsx`) using the existing
  `/brand/companies/*.svg` files. Trademarks belong to their owners.
