// OPEN-release: confirms a fictional e2e referrer's work email inside its own dev session through
// the real step-up handlers (D-057 §0b.8a), exactly as scripts/seed-test-accounts.ts does for the
// seeded referrer. The code goes to an in-process outbox, never a provider. Run only as a child
// of e2e/open-referrals-release.e2e.ts, which passes {"cookie","email"} on stdin and the e2e
// server's own session secret in the environment; it refuses any database that is not the local
// e2e harness's. Prints one JSON line and exits.
import { readFileSync } from "node:fs";
import { resolveDevIdentity } from "../server/_core/devAuth";
import { isLocalSeedHarness, stepUpSeededReferrer } from "../scripts/seed-test-accounts";

async function main(): Promise<void> {
  if (!isLocalSeedHarness(process.env)) throw new Error("OPEN referral step-up runs only against the local e2e database");
  const input: unknown = JSON.parse(readFileSync(0, "utf8"));
  if (typeof input !== "object" || input === null) throw new Error("expected {cookie, email} on stdin");
  const { cookie, email } = input as { cookie?: unknown; email?: unknown };
  if (typeof cookie !== "string" || typeof email !== "string") throw new Error("expected {cookie, email} on stdin");
  const result = await stepUpSeededReferrer({ cookie, email }, {
    resolveIdentity: async req => {
      const identity = await resolveDevIdentity(req);
      return identity ? { account: identity.account, ...(identity.sessionAmr ? { sessionAmr: identity.sessionAmr } : {}), ...(identity.sessionKey ? { sessionKey: identity.sessionKey } : {}) } : undefined;
    },
    recordActivity: async () => undefined,
    // #7756: every fixture step-up comes from 127.0.0.1, so with the production limits they all shared one durable
    // per-IP bucket (5 sends per 10 minutes) with each other and with the journeys that exercise the real step-up, and
    // the sixth in any ten minutes answered 429 step_up_rate_limited. This is fixture setup, not the limiter under test
    // (server/referrerStepUp.test.ts owns that), so the fixture does not spend the bucket.
    consumeLimits: async () => undefined,
  }, () => undefined);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

// The database pool stays open after the step-up, so exit explicitly either way.
main().then(() => process.exit(0), error => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
