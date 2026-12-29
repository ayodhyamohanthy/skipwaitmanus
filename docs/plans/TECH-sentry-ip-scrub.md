# TECH-sentry-ip-scrub

**Status:** done — 1c367c955 · **Lane:** tech-sentry-ip-scrub · **Branch:** agent/instinct/sentry-ip-scrub

## Problem

The Oct 31 Sentry alarm named four things that must never ride a sampled transaction:
authorization headers, cookies, a payment JSON body and the caller's IP. The first three
were closed on Oct 18 (`f69629419`), but the caller's IP still reached Sentry.

`@sentry/node` 10.75 runs the OpenTelemetry http instrumentation, which records the
incoming request's attributes on `contexts.trace.data` of every sampled transaction
(10% of traffic). It fills `http.client_ip` from the forwarding headers a proxy sets, so
in production that attribute holds the real visitor's address. `sendDefaultPii: false`
does not touch it: it is a span attribute, not `user.ip_address`. The scrubber
(`shared/telemetryScrub.ts`) dropped query strings, bodies, cookies and auth headers from
that same map but had no rule for addresses, so the IP was the one field of the four that
still shipped.

## Fix

`IP_ATTRIBUTE` in `shared/telemetryScrub.ts` deletes the address attributes from any span,
breadcrumb or trace context the scrubber rewrites: `http.client_ip`, `client.address`,
`net.peer.ip`, `net.sock.peer.addr` and `ip_address`. `net.host.ip` stays: it is the
server's own interface, not a visitor. The rule is in the shared scrubber, so the browser
client gets the same treatment.

## Proof

- `server/sentryPrivacy.test.ts` boots the real SDK with a capturing transport and drives
  a payment-shaped request carrying a client IP: it asserts the payment fields and
  `203.0.113.77` never reach the transport, that the transaction for that request did
  arrive (so the check is not vacuous), and that no outgoing payload keeps
  `request.data`, `request.cookies`, `request.query_string`, an authorization or cookie
  header, `user.ip_address` or `user.email`.
- Without the scrubber change that test fails on the client IP
  (`client_ip: expected ... not to contain '203.0.113.77'`); with it, all three privacy
  tests and `server/telemetryScrub.test.ts` pass.

## Status

- TECH-sentry-ip-scrub: done — 1c367c955 — verified 2026-12-24 (verification re-sync, D-986) by DeepSeek V4.1
  Flash 1214 · e3ce — [PR #2793](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2793) merged as
  `1c367c955` (branch `agent/instinct/sentry-ip-scrub`); the merge is an ancestor of `origin/main` and
  `IP_ATTRIBUTE` in `shared/telemetryScrub.ts` drops `http.client_ip`, `client.address`, `net.peer.ip`,
  `net.sock.peer.addr` and `ip_address` from spans, breadcrumbs and trace context while `net.host.ip` stays.
  `server/sentryPrivacy.test.ts`, `server/telemetryScrub.test.ts` and `client/src/lib/sentryPrivacy.test.ts`
  8/8 pass. Live API/web `21c4f7e71`: the live client bundle carries the exact scrubber rule
  `/^(?:http\.client_ip|client\.address|net\.peer\.ip|net\.sock\.peer\.addr|ip_address)$/i`, and the live
  release is after the merge. Every acceptance leg in the packet passed; no live leg remains unverified.
