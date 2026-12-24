# REFER-door-remaining-entries pixel proof

Base: http://127.0.0.1:3100

Signed-out pages at 390x844 and 1280x900; the door link is the anchor whose href equals the expected `/refer?returnTo=...` for the route.

| route | viewport | door link found | label | href matches | box | overflow |
|---|---|---|---|---|---|---|
| referrer-home | 390x844 | true | Sign in with work email | true | 183.5x48 | 0 |
| referrer-home | 1280x900 | true | Sign in with work email | true | 183.5x40 | 0 |
| referrer-setup | 390x844 | true | Sign in with work email | true | 183.5x48 | 0 |
| referrer-setup | 1280x900 | true | Sign in with work email | true | 183.5x40 | 0 |
| queue | 390x844 | true | Use company email | true | 160.1x44 | 0 |
| queue | 1280x900 | true | Use company email | true | 160.1x40 | 0 |
| inbox | 390x844 | true | sign in with your work email | true | 171.3x44 | 0 |
| inbox | 1280x900 | true | sign in with your work email | true | 171.3x44 | 0 |

## Hrefs

- referrer-home at 390x844: `/refer?returnTo=%2Freferrer-home`
- referrer-home at 1280x900: `/refer?returnTo=%2Freferrer-home`
- referrer-setup at 390x844: `/refer?returnTo=%2Freferrer-setup`
- referrer-setup at 1280x900: `/refer?returnTo=%2Freferrer-setup`
- queue at 390x844: `/refer?returnTo=%2Fqueue`
- queue at 1280x900: `/refer?returnTo=%2Fqueue`
- inbox at 390x844: `/refer?returnTo=%2Finbox`
- inbox at 1280x900: `/refer?returnTo=%2Finbox`
