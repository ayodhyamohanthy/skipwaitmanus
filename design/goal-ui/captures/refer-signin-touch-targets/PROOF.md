# REFER-signin-touch-targets pixel proof

Base: http://127.0.0.1:3100

Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.

| route | viewport | phone rule | scoped targets | scoped failures | page targets | page failures | overflow |
|---|---|---|---|---|---|---|---|
| referrer-dialog | 320x568 | 44x44 | 11 | 0 | 26 | 5 | 0 |
| referrer-dialog | 390x844 | 44x44 | 11 | 0 | 26 | 5 | 0 |
| referrer-dialog | 1280x900 | desktop unchanged | 11 | n/a | 28 | 20 | 0 |
| refer | 320x568 | 44x44 | 5 | 0 | 31 | 18 | 0 |
| refer | 390x844 | 44x44 | 5 | 0 | 31 | 18 | 0 |
| refer | 1280x900 | desktop unchanged | 5 | n/a | 30 | 19 | 0 |
| signin-referrer | 320x568 | 44x44 | 9 | 0 | 15 | 2 | 0 |
| signin-referrer | 390x844 | 44x44 | 9 | 0 | 15 | 2 | 0 |
| signin-referrer | 1280x900 | desktop unchanged | 9 | n/a | 17 | 6 | 0 |

Page failures are out-of-scope page chrome (header/footer links, workspace nav) that the packet's counterargument leaves to separate rows; the scoped sign-in surfaces have 0 phone failures.

## Scoped targets

### referrer-dialog at 320x568

- PASS button "Close setup" box 44x44 -> 44x44
- PASS summary "How it works" box 92.8x20 + g-hit -> 92.8x44
- PASS input "" box 230x48 -> 230x48
- PASS summary "Nobody pays you." box 204x20 + g-hit -> 204x44
- PASS summary "You decide." box 204x20 + g-hit -> 204x44
- PASS summary "You use your company's process." box 204x40 + g-hit -> 204x44
- PASS summary "You tell the truth about how you know them." box 204x40 + g-hit -> 204x44
- PASS summary "If your policy says no, pass." box 204x20 + g-hit -> 204x44
- PASS button "Use a passkey" box 230x44 -> 230x44
- PASS button "Send my code" box 124.5x44 -> 124.5x44
- PASS button "Sign in with password instead" box 184x20 + g-hit -> 184x44

### referrer-dialog at 390x844

- PASS button "Close setup" box 44x44 -> 44x44
- PASS summary "How it works" box 92.8x20 + g-hit -> 92.8x44
- PASS input "" box 300x48 -> 300x48
- PASS summary "Nobody pays you." box 274x20 + g-hit -> 274x44
- PASS summary "You decide." box 274x20 + g-hit -> 274x44
- PASS summary "You use your company's process." box 274x20 + g-hit -> 274x44
- PASS summary "You tell the truth about how you know them." box 274x40 + g-hit -> 274x44
- PASS summary "If your policy says no, pass." box 274x20 + g-hit -> 274x44
- PASS button "Use a passkey" box 300x44 -> 300x44
- PASS button "Send my code" box 124.5x44 -> 124.5x44
- PASS button "Sign in with password instead" box 184x20 + g-hit -> 184x44

### referrer-dialog at 1280x900

- desktop button "Close setup" box 32x32 -> 32x32
- desktop summary "How it works" box 92.8x20 + g-hit -> 92.8x44
- desktop input "" box 374x40 -> 374x40
- desktop summary "Nobody pays you." box 348x20 + g-hit -> 348x44
- desktop summary "You decide." box 348x20 + g-hit -> 348x44
- desktop summary "You use your company's process." box 348x20 + g-hit -> 348x44
- desktop summary "You tell the truth about how you know them." box 348x20 + g-hit -> 348x44
- desktop summary "If your policy says no, pass." box 348x20 + g-hit -> 348x44
- desktop button "Use a passkey" box 374x40 -> 374x40
- desktop button "Send my code" box 124.5x40 -> 124.5x40
- desktop button "Sign in with password instead" box 184x20 + g-hit -> 184x44
- desktop unchanged: close button 32x32; summary heights 20, 20, 20, 20, 20, 20

### refer at 320x568

- PASS summary "Nobody pays you." box 246x20 + g-hit -> 246x44
- PASS summary "You decide." box 246x20 + g-hit -> 246x44
- PASS summary "You use your company's process." box 246x20 + g-hit -> 246x44
- PASS summary "You tell the truth about how you know them." box 246x40 + g-hit -> 246x44
- PASS summary "If your policy says no, pass." box 246x20 + g-hit -> 246x44

### refer at 390x844

- PASS summary "Nobody pays you." box 316x20 + g-hit -> 316x44
- PASS summary "You decide." box 316x20 + g-hit -> 316x44
- PASS summary "You use your company's process." box 316x20 + g-hit -> 316x44
- PASS summary "You tell the truth about how you know them." box 316x20 + g-hit -> 316x44
- PASS summary "If your policy says no, pass." box 316x20 + g-hit -> 316x44

### refer at 1280x900

- desktop summary "Nobody pays you." box 694x20 + g-hit -> 694x44
- desktop summary "You decide." box 694x20 + g-hit -> 694x44
- desktop summary "You use your company's process." box 694x20 + g-hit -> 694x44
- desktop summary "You tell the truth about how you know them." box 694x20 + g-hit -> 694x44
- desktop summary "If your policy says no, pass." box 694x20 + g-hit -> 694x44
- desktop unchanged: close button n/a; summary heights 20, 20, 20, 20, 20

### signin-referrer at 320x568

- PASS input "" box 288x48 -> 288x48
- PASS button "Use a passkey" box 288x44 -> 288x44
- PASS button "Send my code" box 288x44 -> 288x44
- PASS summary "Nobody pays you." box 262x20 + g-hit -> 262x44
- PASS summary "You decide." box 262x20 + g-hit -> 262x44
- PASS summary "You use your company's process." box 262x20 + g-hit -> 262x44
- PASS summary "You tell the truth about how you know them." box 262x40 + g-hit -> 262x44
- PASS summary "If your policy says no, pass." box 262x20 + g-hit -> 262x44
- PASS button "Sign in with password instead" box 184x20 + g-hit -> 184x44

### signin-referrer at 390x844

- PASS input "" box 358x48 -> 358x48
- PASS button "Use a passkey" box 358x44 -> 358x44
- PASS button "Send my code" box 358x44 -> 358x44
- PASS summary "Nobody pays you." box 332x20 + g-hit -> 332x44
- PASS summary "You decide." box 332x20 + g-hit -> 332x44
- PASS summary "You use your company's process." box 332x20 + g-hit -> 332x44
- PASS summary "You tell the truth about how you know them." box 332x20 + g-hit -> 332x44
- PASS summary "If your policy says no, pass." box 332x20 + g-hit -> 332x44
- PASS button "Sign in with password instead" box 184x20 + g-hit -> 184x44

### signin-referrer at 1280x900

- desktop input "" box 406x40 -> 406x40
- desktop summary "Nobody pays you." box 380x20 + g-hit -> 380x44
- desktop summary "You decide." box 380x20 + g-hit -> 380x44
- desktop summary "You use your company's process." box 380x20 + g-hit -> 380x44
- desktop summary "You tell the truth about how you know them." box 380x20 + g-hit -> 380x44
- desktop summary "If your policy says no, pass." box 380x20 + g-hit -> 380x44
- desktop button "Use a passkey" box 406x40 -> 406x40
- desktop button "Send sign-in code" box 150.5x40 -> 150.5x40
- desktop button "Sign in with password instead" box 184x20 + g-hit -> 184x44
- desktop unchanged: close button n/a; summary heights 20, 20, 20, 20, 20
