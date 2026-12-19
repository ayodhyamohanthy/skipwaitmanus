# Referral packet: local accepted-request proof

`REFER-packet` is released (`REFERRAL_PACKET_ENABLED=true`, rollback `false`; D-456, D-497, D-555). These are fictional local responses over the real `/conversation/601` route, not production or real-person acceptance.

## Reproduce

```sh
node design/goal-ui/captures/refer-packet/capture.mjs
```

The runner isolates environment loading, blocks every external request and starts Vite on loopback. Its test-only transforms enable the packet and the independent careers-link switch without changing either source constant. Clipboard calls are recorded stubs, not physical-device permission proof. The existing language-bootstrap POST is answered only by the local fixture; no referral, message, money, email or provider write is allowed.

## Observed

- Chromium 151.0.7922.34; 1280×800, 390×664 and 320×568 browser viewports.
- Twelve full-page captures; zero horizontal overflow in every state. `local-proof.json` records dimensions, hashes and the integrated source commit.
- Packet off: the existing accepted request and Mark as referred action remain; no packet.
- Packet on: long Unicode name and job URL wrap, only the first two original reason lines are copied, one authorized résumé link and the known careers link appear beside the existing action.
- Keyboard Enter and repeated copy work at all three widths; live-region success is observed. Phone copy buttons meet 44×44 targets. Three scoped WCAG A/AA axe scans report zero violations.
- Clipboard denial leaves the value selectable with manual-copy guidance. Offline, pre-acceptance, revoked-file and denied-thread states show no packet. Missing shared values create no blank or invented copy field.
- No uncaught page errors, unprovided fixture endpoints, referral/message/money writes or external provider requests occurred in the completed run.

## Engineering checks

`pnpm check` and `pnpm build` passed. Five focused suites passed 122 tests, covering the packet, its conversation mount/callers and existing careers-link behavior. `node scripts/design-token-audit.mjs` passed; the Impeccable detector reported no findings for the packet and conversation.

## Limits

Local rendering does not establish real authentication, backend document authorization, physical clipboard behavior, auditory screen-reader testing or accept-to-Referred improvement. Existing server privacy rules are unchanged; no email, phone, LinkedIn or job-ID field was added to an API. The canonical signed-in on-state proof is the `referrer-journey` Live QA run after the release deploy; the 24 h Sentry watch follows the flip as monitoring (D-497).
