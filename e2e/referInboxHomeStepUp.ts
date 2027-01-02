// REFER-inbox-home-stepup: the local e2e database's seeded verified referrer `test_referrer_qa` gets a fresh
// unstepped session cookie (minted exactly as scripts/seed-test-accounts.ts mints it), and later confirms its work
// email inside that session through the real step-up handlers (D-057 §0b.8a), the code going to an in-process
// outbox, never a provider. Run only as a child of e2e/refer-inbox-home-stepup.e2e.ts, which passes
// {"action":"mint"} or {"cookie","email"} on stdin and the e2e server's own session secret in the environment;
// it refuses any database that is not the local e2e harness's. Prints one JSON line and exits.
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { users } from "../drizzle/schema";
import { resolveDevIdentity } from "../server/_core/devAuth";
import { sdk } from "../server/_core/sdk";
import { getDb } from "../server/db";
import { isLocalSeedHarness, stepUpSeededReferrer } from "../scripts/seed-test-accounts";

const SEEDED_REFERRER_OPEN_ID = "test_referrer_qa";

async function mintUnsteppedCookie(): Promise<{ cookie: string; email: string }> {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  const [account] = await db
    .select({ openId: users.openId, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.openId, SEEDED_REFERRER_OPEN_ID))
    .limit(1);
  if (!account) throw new Error(`the seeded referrer ${SEEDED_REFERRER_OPEN_ID} is missing; run scripts/seed-test-accounts.ts`);
  if (!account.email) throw new Error(`the seeded referrer ${SEEDED_REFERRER_OPEN_ID} has no email`);
  const cookie = await sdk.createSessionToken(account.openId, { name: account.name ?? "QA Referrer" });
  return { cookie, email: account.email };
}

async function main(): Promise<void> {
  if (!isLocalSeedHarness(process.env)) throw new Error("refer-inbox-home step-up runs only against the local e2e database");
  const input: unknown = JSON.parse(readFileSync(0, "utf8"));
  if (typeof input !== "object" || input === null) throw new Error("expected JSON on stdin");
  const { action, cookie, email } = input as { action?: unknown; cookie?: unknown; email?: unknown };
  if (action === "mint") {
    process.stdout.write(`${JSON.stringify(await mintUnsteppedCookie())}\n`);
    return;
  }
  if (typeof cookie !== "string" || typeof email !== "string") throw new Error("expected {cookie, email} on stdin");
  const deps = {
    resolveIdentity: async (req: Parameters<typeof resolveDevIdentity>[0]) => {
      const identity = await resolveDevIdentity(req);
      return identity ? { account: identity.account, ...(identity.sessionAmr ? { sessionAmr: identity.sessionAmr } : {}), ...(identity.sessionKey ? { sessionKey: identity.sessionKey } : {}) } : undefined;
    },
    recordActivity: async () => undefined,
    // #7756: fixture step-ups do not spend the send limits (the per-address 30 s window the e2e seeder has just
    // opened, and the shared 127.0.0.1 bucket). This is fixture setup, not the limiter under test
    // (server/referrerStepUp.test.ts owns that), exactly as e2e/impactCardStepUp.ts and e2e/openReferralsStepUp.ts.
    consumeLimits: async () => undefined,
  };
  const result = await stepUpSeededReferrer({ cookie, email }, deps, () => undefined);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

// The database pool stays open after the step-up, so exit explicitly either way.
main().then(() => process.exit(0), error => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
