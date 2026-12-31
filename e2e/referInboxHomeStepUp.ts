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
/** The step-up send limit is one code email per 30 s for the same address (server/referrerStepUpRoutes.ts:63-67). */
const STEP_UP_EMAIL_COOLDOWN_MS = 31_000;
const STEP_UP_SEND_ATTEMPTS = 4;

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
  };
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await stepUpSeededReferrer({ cookie, email }, deps, () => undefined);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    } catch (error) {
      // The e2e server's own seeder has just spent this address's 30 s code-send window; wait it out and retry.
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("answered 429") || attempt >= STEP_UP_SEND_ATTEMPTS) throw error;
      await new Promise(resolve => setTimeout(resolve, STEP_UP_EMAIL_COOLDOWN_MS));
    }
  }
}

// The database pool stays open after the step-up, so exit explicitly either way.
main().then(() => process.exit(0), error => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
