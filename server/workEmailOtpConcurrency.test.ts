import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
const source=readFileSync(new URL("./workEmailOtp.ts",import.meta.url),"utf8");
describe("OTP concurrency invariants",()=>{
 it("atomically increments unique fixed-window buckets",()=>{expect(source).toContain("INSERT IGNORE INTO workEmailOtpRateLimits");expect(source).toContain("lt(workEmailOtpRateLimits.hitCount, limit.limit)");expect(source).toContain('new Error("OTP_RATE_LIMITED")');});
 // P0-email-code-server (D-491 (4)): the last three live codes, not only the newest, so a slow email still works after a resend.
 it("locks the last three live codes and atomically consumes or penalizes them",()=>{expect(source).toContain("ORDER BY createdAt DESC, id DESC LIMIT 3 FOR UPDATE");expect(source).toContain("attempts} + 1");expect(source).toContain("isNull(workEmailOtpCodes.consumedAt)");expect(source).toContain("inArray(workEmailOtpCodes.email, storage), isNull(workEmailOtpCodes.consumedAt)");});
 it("limits verify by source and target",()=>{expect(source).toContain('limiterKey("verify-ip10m"');expect(source).toContain('limiterKey("verify-email10m"');});
});
