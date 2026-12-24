# DM-KIT-release live captures (referrer-journey Live QA run 51399751248)

Signed-in `/referrer-home` full-page captures of the Referrer DM reply and bio kit, on production
`https://skipwait.me`, from the `referrer-journey` Live QA mode run
[51399751248](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51399751248)
(artifact `live-qa-referrer-journey-45c596f6cc605b5aa6e49f6bb937f57ec4a40e65`, 23 Dec 2026), with the
demo referrer account only.

| File | Viewport | Page |
|---|---|---|
| `referrer-home-320.png` | 320x640 | `/referrer-home`, 320 wide full page |
| `referrer-home-390.png` | 390x844 | `/referrer-home`, 390 wide full page |
| `referrer-home-1280.png` | 1280x900 | `/referrer-home`, 1280 wide full page |
| `referrer-home-320.aria.yml` | 320 | accessibility snapshot of the same step |

Live release at the run: web and API `45c596f6c`. Each capture shows `REFERRER_DESK · DM KIT` with the
three copyable snippets ("Polite LinkedIn / WhatsApp DM Auto-Reply", "LinkedIn Bio / Featured One-Liner",
"Email Signature & Community Status"), three `Copy snippet` buttons, the QR code for the demo referral
link and the `Save QR image` button. The summary records 0 fails for the `/referrer-home` steps at 320,
390 and 1280; the run's only failure is the separate slow-4G finding (LCP 4036 ms at 390).

This is Chromium viewport proof, not a real-device BrowserStack session, so real-device layout of the
kit stays unverified by this capture set.
