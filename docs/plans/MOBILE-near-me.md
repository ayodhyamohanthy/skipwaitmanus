# "Use my location" on the location box (MOBILE-near-me, D-435 (3), D-441, D-464)

> Read `docs/BRIEF.md` first. Architect: Claude Code · db76, Dec 4 2026, decided under D-200/D-434 (D-468). Builder rows: `MOBILE-near-me` (build, switch off) and `MOBILE-near-me-release` (switch on).

## 1. Goal

A seeker on a phone taps one button and the location box shows the nearest city, so jobs there are shown first (D-441). The button saves typing a city on a small keyboard. It works with no third-party geocoder. The person's position is used once and never kept.

**Named moment.** A seeker opens `/explore` on a phone on the way to work and wants to know "anything near me?". They fear that the site tracks them, or that a permission prompt is a trick to get something else. They expect one prompt, a city they recognise, and an easy way to change it.

## 2. Binding rules (quoted)

- **D-435 (3):** "a 'near me' filter that asks for location only on tap". **D-435 (6):** "Desktop is unchanged." "New switches start off."
- **MOBILE-device-native note:** "location only on tap and never stored".
- **MOBILE-near-me row note:** "location only on tap, never stored, never sent to a third party".
- **D-464:** a GeoNames-derived gazetteer, "server-side ... never a paid or rate-limited geocoder (D-452)". "`MOBILE-near-me` gets the city list it was waiting for."
- **D-441 (2):** the location box is "remembered in this browser only, best-effort storage"; "the location never leaves the browser except as the search parameter".
- **D-443:** every public page must be readable without our JavaScript, and an agent must be able to do what a person can.
- **AGENTS.md:** Terms and Privacy text are owner-reserved.

## 3. What happens today (verified on main, Dec 4 2026)

- `client/src/pages/Explore.tsx:389-412`: `LocationBox`, a free-text field with a fixed `LOCATION_SUGGESTIONS` datalist and a Clear button. It is saved through `savePreferredLocation` (`client/src/lib/preferredLocation.ts`). There is no location button.
- `shared/jobLocation.ts:40`: `jobMatchesLocation` compares words against 20 suggestions and 11 alias groups. `LOC-gazetteer`, `LOC-typeahead` and `LOC-job-places` (D-464, all todo) replace this with every place in the world.
- `client/src/lib/deviceNative.ts:8`: `MOBILE_DEVICE_NATIVE = false`. MOBILE-device-native shipped share, paste, haptic and the share target, but "near me" was split out to this row.
- `client/src/pages/TrustPrivacy.tsx:50-55`: "What we collect" lists account details, referral content, transactions, language, providers and Clarity. Device location is not mentioned.
- `server/jobExplorerRoutes.ts:17-45`: the per-IP rate limit pattern (`req.ip`, 60 a minute, bounded map) that the new route copies.
- `server/sentry.ts:189-197`: request bodies are never attached to Sentry events (`defaultHttpIntegrations`, `scrubEventInPlace`).

## 4. Rulings (D-468; changeable unless marked)

1. **The match is made on our server, from the bundled gazetteer.** We do not bundle a city list into the client: 26,000 places with coordinates would add roughly 400 kB to every phone download for a button few people tap. The server already holds the list (D-464).
2. **`LOC-gazetteer` keeps each city's latitude and longitude.** Store them rounded to 2 decimals (about 1 km), and keep the GeoNames feature code. Neighbourhood entries (`PPLX`) are dropped so that a Bengaluru suburb reads "Bengaluru". This adds about 0.4 MB to a server-only file. Applied to the `LOC-gazetteer` row note in this pull request.
3. **The position is rounded on the phone before it leaves.** Both latitude and longitude are rounded to 1 decimal (within about 8 km) on the device. The server rounds again and never trusts the client. The rounded pair goes in a `POST` body, never a URL, so it stays out of request logs, browser history, the Cloudflare analytics path and Clarity.
4. **Nothing stores the position.** No database row, log line, Sentry field, analytics property, `localStorage` key or URL. The coordinates live in one function call and one request. Only the place the person accepts is saved, exactly like a typed place (D-441: this browser only). The Clarity event carries an outcome word only, never coordinates or a place.
5. **Which place.** Take the nearest place with at least 100,000 people within 30 km. If there is none, take the nearest place of any size within 50 km. Otherwise answer "none". Distance is great-circle distance. A linear scan of about 26,000 rows is cheap enough that no spatial index is needed. Changeable: a radius filter on jobs ("within 25 km") is a later row once `LOC-job-places` stores coordinates.
6. **The button.** "Use my location" sits beside the location box wherever the `LOC-typeahead` picker is used: `/explore`, `/jobs` and the landing box.
   - It is shown only where `navigator.geolocation` exists, the page is a secure context, and the pointer is coarse (phones and tablets; D-435 (6) keeps desktop unchanged).
   - The prompt is the browser's own, and appears only after the tap.
   - The request uses `enableHighAccuracy: false`, a 10 s timeout and `maximumAge` 10 minutes.
   - The filled box reads, for example, "Bengaluru, Karnataka, India", with a help line: "From your location, used once and not saved. Change it any time."
7. **Honest fallbacks.** Each message appears in a polite live region, and focus moves to the text field so the next step is typing.

   | Case | What the person sees |
   |---|---|
   | Permission denied | "Location is off for SkipWait. Type a city instead." No automatic re-prompt. |
   | Timeout or unavailable | "We couldn't find your location. Type a city instead." |
   | Server answers "none" | "No city we know is near you. Type a city instead." |
   | Network or server error | "We couldn't reach SkipWait. Type a city instead." A Retry button repeats the same rounded lookup without a second prompt. |

8. **The route.** `POST /api/locations/near` takes the body `{ "lat": number, "lng": number }`.
   - Validation is a strict Zod schema with finite numbers: lat from -90 to 90, lng from -180 to 180, and unknown keys refused with 400.
   - The response is `{ "place": { "id", "label", "country" } }` or `{ "place": null }`, sent with `Cache-Control: no-store`.
   - Per-IP limit: 30 a minute, using the `jobExplorerRoutes.ts` pattern.
   - No sign-in is needed. The route is public and listed in `client/public/llms.txt` so an agent acting for a person can do the same (D-443).
   - While the switch is off, the route answers 404 before parsing.
9. **One switch.** `NEAR_ME_ENABLED = false` in `shared/nearMe.ts`, read by the route and the button. It is separate from `MOBILE_DEVICE_NATIVE` because that switch is released by its own row before this one is built.
10. **Owner question (release only, D-399).** The Privacy page lists what we collect and does not mention device location. The release row asks the owner, in the release batch, for a one-line yes on adding this sentence to "What we collect": "If you tap Use my location, your device's approximate position (rounded to about 10 km) is sent once to pick the nearest city; it is not stored." The build does not wait for that answer. The switch stays off until he answers.

## 5. Files

**In scope** (`MOBILE-near-me`):
- `shared/nearMe.ts`, `shared/nearMe.test.ts`: the switch, the request and response schemas, `roundCoordinate`, the outcome words.
- `server/nearestPlace.ts`, `server/nearestPlace.test.ts`: the pure nearest-place rule over the gazetteer reader from `LOC-gazetteer`.
- `server/nearMeRoutes.ts`, `server/nearMeRoutes.test.ts`: the route, and its registration where `LOC-typeahead` registers `/api/locations`.
- `client/src/components/location/NearMeButton.tsx`, `client/src/components/location/nearMeButton.test.tsx`.
- `client/src/components/location/LocationPicker.tsx`: mount the button, one line plus props. This file is shared with `LOC-typeahead`; the second lander merges (D-314).
- `client/public/llms.txt`: one line for the route.
- `design/goal-ui/captures/mobile-near-me/**`.
- `docs/plans/MOBILE-near-me.md`: Status.

**Out of scope:**
- The Privacy page. The owner decides it at release.
- The gazetteer build itself (`LOC-gazetteer`).
- Matching jobs to places (`LOC-job-places`).
- Radius search.
- Any desktop change.
- Storing anything.

## 6. Steps

1. Contracts first:
   - `shared/nearMe.ts` with its schemas and `roundCoordinate` (always one decimal, half away from zero).
   - Tests for the edges: -90, 90, -180, 180, NaN, Infinity, strings, extra keys.
2. `server/nearestPlace.ts` and its tests (section 7), run against a small fixture gazetteer.
3. The route behind the switch, and its tests.
4. `NearMeButton`, then mount it in the picker; the component tests go with it.
5. Make captures with Playwright geolocation emulation (`context.setGeolocation`, `grantPermissions`) at 390 and 320 for each state. Make a denied-permission capture too, and a 1280 capture that shows no button.

## 7. Tests (write first; each fails before the code)

- **Rounding.** A point in Whitefield (12.97, 77.75) is sent as (13.0, 77.8). The server re-rounds a body of (12.9716, 77.5946).
- **Nearest place.**
  - (13.0, 77.6) gives Bengaluru, not a neighbourhood.
  - A point in Gurugram gives Gurugram, not Delhi.
  - Mid-ocean gives none.
  - A town of 20,000 people 40 km from any city of 100,000 is chosen.
  - Exact ties break by population, then by id.
- **Route.**
  - With the switch off: 404 before parsing.
  - Bad bodies: 400.
  - The 31st call in a minute: 429 with Retry-After.
  - The response is `no-store`.
  - A spy on the logger and Sentry sees no coordinates.
  - A GET with coordinates in the query is refused, so they never reach a URL.
- **Button.**
  - It is not rendered without `navigator.geolocation`, on a fine pointer, or with the switch off.
  - The tap is the only call to `getCurrentPosition`.
  - Each fallback shows its exact sentence and moves focus to the field.
  - Retry does not prompt again.
  - Nothing is written to `localStorage` but the accepted place, through `savePreferredLocation`.
  - The analytics call carries only the outcome word.
- **Accessibility.** The button's accessible name is "Use my location". It shows `aria-busy` while locating, and the live region announces each outcome. It works with the keyboard.

## 8. Definition of done

- Every test above is green, along with `pnpm check` and the affected suites.
- The design-token audit is clean.
- Captures at 390 and 320 for the filled, denied, unavailable, none and error states, plus 1280 with no button.
- Gauge, at least 7/8 (intent 2: one tap answers "anything near me?").
- Agent score, at least 3/4 (the public route plus `llms.txt`).
- Switch off on `main`.

## 9. Release (`MOBILE-near-me-release`)

1. Flip `NEAR_ME_ENABLED` to true after:
   - a phone-emulation journey at 390 and 320 on the live release;
   - the owner's yes on the Privacy sentence (ruling 10);
   - his real-phone tap, folded into the D-459 phone check.
2. Rollback is the constant back to false.

## 10. Stop and ask

Stop if `LOC-gazetteer` lands without coordinates and its owner declines ruling 2. Stop if the owner rejects the Privacy sentence: the button cannot ship without it. Stop if any reviewer finds the position reaching a log, URL or third party. Report each with `--report blocked`.

## 11. D-514 amendment (owner, Dec 12 2026)

The owner asked that skipwait.me "ask location permissions" and "take location by default", because a first visit showed other countries' jobs. Built together in one change:

- **Country default, on.** `GET /api/locations/default` (`server/locationDefaultRoutes.ts`) answers the gazetteer country for the Worker-set `CF-IPCountry`; `client/src/lib/useLocationDefault.ts` saves it once with source `network` when the seeker never chose a location. `/explore` ranks jobs there first, company pages pre-pick it, `/jobs` fills its Location filter when the link names none. The box and `/jobs` say where it came from, with "Show jobs everywhere"; an emptied box is remembered as `cleared` and never refilled.
- **The button, every device.** The file names in section 5 became `shared/locationDefault.ts` (switch, schemas, rounding) and `server/locationDefaultRoutes.ts` (both routes); `NearMeButton` mounts under the `/explore` location box rather than inside `LocationPicker`. It shows wherever the browser can ask (secure context, `navigator.geolocation`), not phones only. Pages send `Permissions-Policy: geolocation=(self)`.
- **The owner's yes (Dec 12 2026).** He approved the section 4 (10) Privacy sentence (`NEAR_ME_PRIVACY_SENTENCE`); it is on `/privacy` under "What we collect" and `NEAR_ME_ENABLED` is `true` in the same change, proved by Playwright geolocation emulation at 390 and 320 (`design/goal-ui/captures/mobile-near-me-release/`). Rollback: the constant back to `false`.

## Status

- MOBILE-near-me: done (D-514, Dec 12 2026; built with the country default on `claude/clever-hamilton-5fv4oa`)
- MOBILE-near-me-release: done (owner's yes on the Privacy sentence, Dec 12 2026; sentence added and switch on with emulation captures at 390 and 320, same branch; the real-phone tap is D-459 monitoring, not a gate, D-497)
