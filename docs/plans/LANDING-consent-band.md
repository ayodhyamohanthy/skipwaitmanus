# LANDING-consent-band

The account note on the public landing has to be readable on a first visit, on the phones it was written
for, and inside the fold on a short desktop window. This packet carries the change that gets it there, and
the one limit it does not fix, stated as an interaction rather than a paragraph.

Owner review: 2 Jan 2027, iMessage `phonemsg-01MBAAK1E1KAM67JGV1RWW2AM5`, conversation
`phoneconv-01M293K2H1ENERN9WSP2W33SPT`. Follow-up to #8156 (`758f5374`) and #8168 (`c1480de1`).

## What the live page did

Measured on the build production served, `5e69177fa`, first visit, signed out, no stored consent, band
133px at phones. Two metrics, because one number was not enough to compare two lanes:
`covered` is the px of the element's box under the fixed consent card at scroll 0, and `scrollToClear` is
the px actually scrolled until its bottom sat 8px above the card top, re-measured after the scroll.

| width | note box | card top | note covered | note scrollToClear |
| --- | --- | --- | --- | --- |
| 390x844 | 623-677 | 711 | 0px | 0px |
| 375x667 | 494-548 | 534 | 14px | 22px |
| 360x640 | 486-558 | 507 | 51px | 59px |
| 320x568 | 463-535 | 435 | 100px | 108px |

`scrollToClear` is `covered` plus the 8px breathing gap at every width; that is the only reason the two
numbers differ, and a future comparison should expect exactly 8.

## Why #8319 did nothing on phones

The rules shipped and were overridden. In the built stylesheet (`index-CybPEevt.css`, 202,928 bytes) they
land at byte 179,017. Two later rules beat them at equal specificity:

- byte 186,475: `.sw-landing .sw-hero{padding-top:0}` in the 600px block, which covers every phone width.
- byte 186,596: `@media(max-height:820px){.sw-landing .sw-heading{font-size:clamp(32px,10.26vw,54px);line-height:1.125}}`,
  the globe-drop block from #8156. It cannot fire at 390x844 (844 is above 820), which is why 390 was the
  one good number: the heading half of the problem does not exist there.

The pre-merge check that missed this injected the rules with `!important`. That proves the design and says
nothing about the cascade. An injection can only ever tell you the rules would work if they won.

## The fix

One class deeper, no `!important`, no dependence on source order:

- `.sw-landing .sw-copy .sw-heading` and `.sw-landing .sw-copy .sw-bar` for the heading and the bar.
- `.sw-landing section.sw-hero` for the hero, so that rule matches the section it names.

Proved by placing the new rules first in the document, ahead of the site's own stylesheet, where they still
win: covered 0px at 390, 375 and 360, and 50px at 320.

`client/src/pages/goal/home/landingConsentBand.test.tsx` pins the selectors and asserts the block contains no
`!important`, red-first: without the CSS the file fails at collection, with it 45/45 green alongside
`globalLanding.test.tsx`.

## Stated limit: 320x568

At 320x568 a first visit has the referrer door 26px under the consent card, and a hit test at its centre
(125,439) returns the card rather than the link, so the door cannot be tapped until the card is dismissed.
At 360 and above both doors are clear at scroll 0, and the account note is clear too.

This is not fixed and is not scheduled. A consent card covering page content until it is dismissed is what
consent cards do, it is one tap, and 320 is a shrinking minority. The note's figure at that width is 50px
covered after the fix, but the cost that matters at 320 is the door, not the paragraph.

## Copy

No words changed. The lead, the account note, the four steps, the waiting box, the browse line and the four
facts are all as shipped in #8156 and #8168.

## Files

- `client/src/index.css` - the band-aware phone spacing and the short-desktop hero padding.
- `client/src/pages/goal/home/landingConsentBand.test.tsx` - the source-level pin.

## Status

Built and verified against the live page for the cascade property; the built-bundle figures on the deploy
that carries this commit are the last step before the row closes.
