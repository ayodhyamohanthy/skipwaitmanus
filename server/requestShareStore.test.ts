import { afterEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { createRequestShareStore, RequestShareStoreError } from "./requestShareStore";

const pools: ReturnType<typeof mysql.createPool>[] = [];
function fixture() {
  const pool = mysql.createPool({ host: "127.0.0.1", port: 1, user: "unused", connectionLimit: 1 });
  pools.push(pool);
  const db = drizzle(pool);
  const transaction = vi.spyOn(db, "transaction").mockRejectedValue(new Error("SQL token=private-canary"));
  return { store: createRequestShareStore(db), transaction };
}
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(pools.splice(0).map(pool => pool.end())); });

describe("request share store boundary", () => {
  it("rejects malformed and noncanonical tokens before any transaction", async () => {
    const { store, transaction } = fixture();
    for (const token of ["", "a".repeat(42), "a".repeat(44), `${"A".repeat(42)}B`, "../private-canary"]) {
      await expect(store.publicRead({ token })).resolves.toBeNull();
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it("refuses malformed owner IDs, operation UUIDs and extra fields before database work", async () => {
    const { store, transaction } = fixture();
    await expect(store.create({ userId: 1, requestId: 1, operationId: "NOT-A-UUID" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(store.metadata({ userId: 0, requestId: 1 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(store.revoke({ userId: 1, requestId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(store.create({ userId: 1, requestId: 1, operationId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("never treats an invalid supplied viewer as anonymous", async () => {
    const { store, transaction } = fixture();
    await expect(store.publicRead({ token: "A".repeat(43), viewerUserId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("sanitizes driver failures for every valid path without retaining a cause", async () => {
    const { store, transaction } = fixture();
    const calls = [
      () => store.create({ userId: 1, requestId: 1, operationId: "00000000-0000-4000-8000-000000000001" }),
      () => store.metadata({ userId: 1, requestId: 1 }),
      () => store.revoke({ userId: 1, requestId: 1 }),
      () => store.publicRead({ token: "A".repeat(43), viewerUserId: 1 }),
    ];
    for (const run of calls) {
      const error = await run().catch((caught: Error) => caught);
      expect(error).toBeInstanceOf(RequestShareStoreError);
      expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(JSON.stringify(error)).not.toMatch(/SQL|token=|private-canary/);
      expect(String(error)).not.toMatch(/SQL|token=|private-canary/);
      expect(error).not.toHaveProperty("cause");
    }
    expect(transaction).toHaveBeenCalledTimes(4);
  });
});
