# MOBILE-install-release: the install prompt, released (D-459)

`MOBILE_INSTALL_PROMPT` is `true` in `client/src/components/install/InstallPrompt.tsx`. Rollback is setting it back to `false`.

These captures come from `e2e/mobile-install-release.e2e.ts`. It runs the built bundle with the released switch (no transform) against MySQL 8, through the real request composer and the real referrer acceptance. Headless Chromium never fires `beforeinstallprompt`, so the journey dispatches the same event an installable Android Chrome fires and counts each `prompt()` call. The iPhone journeys use Safari's user agent.

| Capture | What it proves |
|---|---|
| `android-waits-390.png`, `android-waits-320.png` | The request was sent and the cookie notice is still unanswered, so no install sheet. The sheet also waited behind the request drawer. |
| `android-390.png`, `android-320.png` | After the cookie answer, the sheet appears. Its two controls are 48 px tall. The browser's prompt opens only on a tap of "Add to home screen", exactly once. |
| `referrer-390.png`, `referrer-320.png` | A verified referrer accepts a request. The sheet opens over the conversation. "Not now" closes it without opening the browser prompt, and the conversation is untouched underneath. |
| `ios-390.png`, `ios-320.png` | iPhone Safari gets the two steps, with Safari's own box-and-arrow Share glyph. There is no install button, since Safari has nothing to open. Escape closes the sheet. |
| `desktop-1280x800.png`, `desktop-receipt.json` | At 1280 a sent request offers nothing. `beforeinstallprompt` is left alone, so the browser keeps its own install offer, and nothing is remembered. |
| `layout-*.json` | Each phone capture has 0 px horizontal overflow at its exact viewport. |

Every phone journey also proves the rules below:

- The sheet never appears on a first visit: install eligibility alone shows nothing.
- Keyboard focus moves into the sheet.
- After any answer, a later success on the same browser offers nothing.

The same run passes `e2e/mobile-app-shell-release.e2e.ts` with the prompt on (14 of 14 journeys), and so does the full journey suite (201 of 201).

Still unverified, and the release check for this row: the owner adds SkipWait to a real phone's home screen once, then opens it from the icon (D-434 device rule). Also unverified: a real Android `beforeinstallprompt`, the app badge on an installed app, a slow network and other languages.
