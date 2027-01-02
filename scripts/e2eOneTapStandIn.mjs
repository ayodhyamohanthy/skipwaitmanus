#!/usr/bin/env node
/**
 * GATE-one-tap-collision (owner, 1 Jan 2027): the One Tap stand-in is still the stand-in after every env step has run.
 *
 * `ci.yml` sets two env values in two different steps in the same job, and `$GITHUB_ENV` appends in step order, so the
 * last writer wins silently. The One Tap step writes `E2E_ONE_TAP_CLIENT_ID` and `E2E_ONE_TAP_COOKIE_SECRET`; the flags
 * step writes the fourteen rendering flags and then releases the twelve server halves from `wrangler.jsonc`. Nothing in
 * either list collides today - `scripts/e2eBuildFlags.test.ts` proves that and fails if an edit reintroduces an overlap -
 * but a green run would never show a collision that came back by ordering: the journeys would simply start using a
 * different client id, and "never a real WorkOS value" would be defeated by a step order rather than by a wrong value.
 *
 * So the run checks the value it actually has, not the value the workflow meant to set. The client id must still be this
 * run's stand-in, and the secret must still be the 64 hex characters `openssl rand -hex 32` produced.
 *
 * Usage: node scripts/e2eOneTapStandIn.mjs --run-id "$GITHUB_RUN_ID"
 */
import process from "node:process";

/** The one shape the stand-in may take: `e2e-<run id>.apps.googleusercontent.com`, built from this run. */
export function expectedClientId(runId) {
  return `e2e-${runId}.apps.googleusercontent.com`;
}

/**
 * Every problem with the environment as it actually is, or an empty list. Never throws: the caller decides how to fail.
 * @param {{ runId?: string, env?: Record<string, string | undefined> }} input
 * @returns {string[]}
 */
export function standInProblems({ runId, env = process.env } = {}) {
  const problems = [];
  if (!runId) problems.push("GITHUB_RUN_ID is not set, so the expected stand-in client id cannot be built");
  const clientId = env.E2E_ONE_TAP_CLIENT_ID ?? "";
  if (!clientId) {
    problems.push("E2E_ONE_TAP_CLIENT_ID is not set: the One Tap stand-in step did not run, or a later step cleared it");
  } else if (runId && clientId !== expectedClientId(runId)) {
    problems.push(
      `E2E_ONE_TAP_CLIENT_ID is "${clientId}" and this run's stand-in is "${expectedClientId(runId)}": a later env step overwrote it, which is how a real WorkOS value would get in without anyone seeing it`,
    );
  }
  const secret = env.E2E_ONE_TAP_COOKIE_SECRET ?? "";
  if (!/^[0-9a-f]{64}$/.test(secret)) {
    problems.push(
      `E2E_ONE_TAP_COOKIE_SECRET is not the 64 hex characters the stand-in step generates (length ${secret.length}): a later env step overwrote it`,
    );
  }
  return problems;
}

function main(argv) {
  const at = argv.indexOf("--run-id");
  const runId = at >= 0 ? argv[at + 1] : process.env.GITHUB_RUN_ID;
  const problems = standInProblems({ runId });
  if (problems.length === 0) {
    console.log("the One Tap stand-in survived every env step: this run's client id and a fresh 64-hex secret");
    return 0;
  }
  for (const problem of problems) console.error(`::error::${problem}`);
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
