# REFER-door-invite-links pixel proof

Base: http://127.0.0.1:3100

The public landing APIs are answered from the existing page-test fixtures through Playwright route interception; no fixture route is added to the app.

| route | viewport | door link found | href matches /refer?returnTo=... | box | overflow |
|---|---|---|---|---|---|
| invite | 390x844 | true | true | 308x44 | 0 |
| invite | 1280x900 | true | true | 518x40 | 0 |
| request-share | 390x844 | true | true | 308x44 | 0 |
| request-share | 1280x900 | true | true | 518x40 | 0 |

## Hrefs

- invite at 390x844: `/refer?returnTo=%2Fr%2FKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK`
- invite at 1280x900: `/refer?returnTo=%2Fr%2FKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK`
- request-share at 390x844: `/refer?returnTo=%2Frequest-share%2FBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA`
- request-share at 1280x900: `/refer?returnTo=%2Frequest-share%2FBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA`
