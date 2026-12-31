import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off (D-411).
vi.mock("../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import { listCompanyReferralInboxByState } from "./db";
import { BlockCheckUnavailableError } from "./dbErrors";

/*
 * HOME-inbox-established-empty: a successful empty inbox has to mean the read established that there is nothing.
 * Before this, a cold instance answered `[]` - a confirmed zero on the referrer home - because it could not read the
 * profile or had no database handle. Those states now throw the error the home-bundle's section() turns into
 * `unavailable`, which the card renders as a dash and never as 0.
 */

describe("listCompanyReferralInboxByState", () => {
  const saved = process.env.DATABASE_URL;
  beforeEach(() => { delete process.env.DATABASE_URL; });
  afterEach(() => { if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved; });

  it("throws instead of answering an empty inbox on a cold instance with no database handle", async () => {
    await expect(listCompanyReferralInboxByState(11, "saved")).rejects.toBeInstanceOf(BlockCheckUnavailableError);
  });

  it("throws for the new scope too, so no caller can read a cold start as a clear queue", async () => {
    await expect(listCompanyReferralInboxByState(11, "new")).rejects.toBeInstanceOf(BlockCheckUnavailableError);
  });

  it("keeps one class identity, so the route's instanceof gate still catches it", async () => {
    const route = await import("./blocksRoutes");
    await expect(listCompanyReferralInboxByState(11, "saved")).rejects.toBeInstanceOf(route.BlockCheckUnavailableError);
  });
});
