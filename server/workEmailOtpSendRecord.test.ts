import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import type { Pool } from "mysql2/promise";
import { getDb } from "./db";
import { readOtpSendRows, recordOtpSend, reportOtpSend } from "./workEmailOtp";
import { workEmailStorageKeys } from "./workEmailKey";

vi.mock("./db", async () => {
  const { isCorporateEmailDomain } = await import("../shared/const");
  return { getDb: vi.fn(), isWorkEmailDomain: isCorporateEmailDomain };
});

beforeEach(() => { vi.mocked(getDb).mockResolvedValue(null); });
afterEach(() => { vi.clearAllMocks(); });

function databaseReturning(rows: unknown[]) {
  const query = vi.fn(async (_query: { sql: string }, _params: unknown[]) => [rows, []]);
  const db = drizzle({ client: { query } as unknown as Pool });
  vi.mocked(getDb).mockResolvedValue(db);
  return { query };
}

describe("the work-email send record (P0-email-code-server)", () => {
  it("writes the send line to the database, with the fingerprint and never the address", async () => {
    const { query } = databaseReturning({ affectedRows: 1, insertId: 7 });
    const fingerprint = workEmailStorageKeys("ref@acme.com").write;
    await recordOtpSend({ event: "otp_send", plane: "r", latencyMs: 412, outcome: "sent", requestId: "re_abc123", addressHash: fingerprint });
    expect(query).toHaveBeenCalledTimes(1);
    const [statement, params] = query.mock.calls[0];
    expect(statement.sql).toContain("workEmailOtpSends");
    expect(params).toContain("otp_send");
    expect(params).toContain("sent");
    expect(params).toContain(fingerprint);
    expect(JSON.stringify(params)).not.toContain("ref@acme.com");
  });

  it("never changes the answer when the record cannot be written", async () => {
    const query = vi.fn(async () => { throw new Error("database unavailable"); });
    vi.mocked(getDb).mockResolvedValue(drizzle({ client: { query } as unknown as Pool }));
    await expect(recordOtpSend({ event: "otp_send", plane: "s", latencyMs: 3, outcome: "sent" })).resolves.toBeUndefined();
  });

  it("reads the newest send rows back for the report", async () => {
    const row = { id: 9, event: "otp_send", plane: "w", latencyMs: 88, outcome: "sent", requestId: "re_zzz", addressHash: "h:abc", createdAt: new Date("2026-12-21T13:35:07Z") };
    const { query } = databaseReturning([row]);
    const rows = await readOtpSendRows({ limit: 5 });
    expect(rows).toHaveLength(1);
    const [statement, params] = query.mock.calls[0];
    expect(statement.sql).toContain("workEmailOtpSends");
    expect(statement.sql.toLowerCase()).toContain("order by");
    expect(params).toContain(5);
  });

  it("reads no rows, not an error, when there is no database", async () => {
    await expect(readOtpSendRows()).resolves.toEqual([]);
  });

  it("hands the line to the record sink from reportOtpSend, and the line carries the fingerprint", () => {
    const record = vi.fn();
    const log = vi.fn();
    reportOtpSend({ event: "otp_send", plane: "r", latencyMs: 120, outcome: "sent", addressHash: "h:abc" }, { log, record, capture: () => {} });
    expect(log).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ event: "otp_send", plane: "r", outcome: "sent", addressHash: "h:abc" }));
  });
});
