# Landing globe art

Decorative dotted globe for the landing hero (`aria-hidden`, no interaction). It loads AFTER first paint (idle fetch in LandingGlobe.tsx) and is injected as inline vector shapes, so it is never a largest-contentful-paint candidate and never sits in the critical path. Reserved box: no layout shift.

- Land dots retain the approved concept's dotted derivation of Natural Earth 1:110m land geometry.
  The retained cached `ne_110m_land.geojson` is **138,160 bytes**, SHA256
  `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9`,
  byte-identical to the official file at
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_land.geojson.
  **v5.1.2 is the repository tag; 4.1.0 is this land dataset's version**, recorded as `4.1.0` followed by a newline at
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/110m_physical/ne_110m_land.VERSION.txt.
  This identifies a byte-identical equivalent upstream input, not the original download history or a generation execution receipt.
  The dot-sampling script `geometry.py` and `globe-geometry.json` are retained with the local approved concept,
  but are not versioned with this artwork. The original generation execution receipt remains unverified.
  Natural Earth's terms place the data in the public domain:
  https://www.naturalearthdata.com/about/terms-of-use/.
- Orbit rings: two decorative ellipse/curve strokes. No pins, pulses, people, counts or
  activity. The globe does not show where referrers are and implies no coverage.
- Size: under 30KB gzip (see PR for the measured value).
- The six illustrative company cards are baked into `globe.svg`, not separate HTML tiles.
  They remain part of the approved artwork. Trademarks belong to their owners; the cards imply no endorsement or partnership.
