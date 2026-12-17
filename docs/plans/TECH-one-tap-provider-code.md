# TECH-one-tap-provider-code

**Status:** todo · **Lane:** tech-one-tap-provider-code · **Branch:** agent/instinct/one-tap-provider-code

## Problem

`POST /api/auth/one-tap/verify` answered 503 in 356ms for a real visitor at 15:31 on 17 Dec (auth event:
`auth.social_sign_in`, failure, reason `provider_error`, Chrome on Android, India). The route has three 503
paths and all of them record the same closed reason, `provider_error`:

1. the ceremony cannot be consumed (`unavailable` / `not_configured`),
2. the WorkOS identity lookup fails (`provider_unavailable`),
3. session creation throws.

So the log says "a provider said no" and nothing else, which is not diagnosable. Configuration was ruled out
(availability reports `{"enabled":true,"oneTap":true}` and a live ceremony issued a nonce in 0.42s), so the
failure is downstream, in WorkOS or session creation, and the two are indistinguishable from what is recorded.

## Fix

`server/_core/workosAuth.ts`: each of the three 503 paths now reports a closed Sentry error with its stage
(`ceremony`, `identity`, `session`) and an `upstream` field built by `upstreamFailureCode`, which carries only the
error's name and its code or HTTP status. The message never travels: a WorkOS message can quote an address or a
token, and this goes to Sentry. The auth event and the 503 copy are unchanged.

## Proof

`server/_core/googleOneTap*.test.ts`: 206 tests pass with the change. The next 503 on that route names its stage
and upstream code in Sentry instead of only `provider_error`.
