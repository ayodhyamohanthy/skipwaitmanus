// @vitest-environment node
import express from "express";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { postJsonFrom, seedTestAccounts, stepUpSourceAddress } from "../scripts/seed-test-accounts";
import { profiles, users } from "../drizzle/schema";

function fakeDb() {
  const calls: Array<{ op: string; table?: string }> = [];
  const rows: Record<string, Array<Record<string, unknown>>> = { users: [], profiles: [] };
  const chainable = (result: unknown) => ({
    // deno-lint-ignore no-explicit-any
    from: (_table: any) => ({
      where: (_condition: unknown) => ({
        limit: async () => result,
      }),
    }),
  });
  const tableKey = (table: unknown) => {
    if (table === profiles) return "profiles";
    if (table === users) return "users";
    throw new Error("unexpected table in seed test");
  };
  return {
    calls,
    rows,
    select: vi.fn((_projection?: unknown) => chainable([])),
    insert: vi.fn((table: unknown) => ({
      values: (row: Record<string, unknown>) => {
        const run = async () => {
          const key = tableKey(table);
          calls.push({ op: "insert", table: key });
          const tableRows = rows[key];
          const id = tableRows.length + 1;
          tableRows.push({ id, ...row });
          return [{ affectedRows: 1, insertId: id }];
        };
        return {
          onDuplicateKeyUpdate: vi.fn(() => run()),
          then: (resolve: (v: unknown) => unknown) => run().then(resolve),
        };
      },
    })),
    delete: vi.fn(() => ({ where: vi.fn(async () => { calls.push({ op: "delete" }); return [{ affectedRows: 1 }]; }) })),
  };
}

describe("seed-test-accounts", () => {
  it("creates three marked accounts with profiles and session cookies", async () => {
    const db = fakeDb();
    // First select per account finds nothing (fresh DB); profiles upsert path.
    const logged: string[] = [];
    const seeded = await seedTestAccounts(
      { db: db as never, createSessionToken: async openId => `token-for-${openId}`, log: message => { logged.push(message); } },
      {},
    );
    expect(seeded).toHaveLength(3);
    expect(seeded.map(s => s.openId)).toEqual(["test_seeker_qa", "test_referrer_qa", "test_admin_qa"]);
    expect(seeded.every(s => s.cookie.startsWith("token-for-"))).toBe(true);
    expect(logged.join("\n")).toContain("app_session_id=token-for-test_admin_qa");
    expect(db.rows.users).toHaveLength(3);
    expect(db.rows.users.every(u => (u as { loginMethod?: string }).loginMethod === "test_seed")).toBe(true);
    expect(db.rows.profiles).toHaveLength(2);
    expect(db.calls.filter(c => c.op === "delete")).toHaveLength(0);
  });

  it("resets only the seeded openIds when asked", async () => {
    const db = fakeDb();
    await seedTestAccounts(
      { db: db as never, createSessionToken: async () => "token", log: () => {} },
      { reset: true },
    );
    expect(db.calls.filter(c => c.op === "delete")).toHaveLength(3);
  });
});

describe("the address a fictional person steps up from (#7764)", () => {
  it("is the same address for the same email, and never the shared 127.0.0.1", () => {
    const first = stepUpSourceAddress("qa.referrer@acme.example");
    expect(stepUpSourceAddress("qa.referrer@acme.example")).toBe(first);
    expect(first).toMatch(/^127\.0\.0\.\d+$/);
    expect(first).not.toBe("127.0.0.1");
    expect(stepUpSourceAddress("someone.else@acme.example")).not.toBe(first);
  });

  it("keeps every address inside the loopback block, away from .0 and .1", () => {
    for (let index = 0; index < 500; index += 1) {
      const octet = Number(stepUpSourceAddress(`person${index}@acme.example`).split(".")[3]);
      expect(octet).toBeGreaterThanOrEqual(2);
      expect(octet).toBeLessThanOrEqual(251);
    }
  });

  it("presents that address to the server, which sees it as req.ip", async () => {
    const app = express();
    app.use(express.json());
    app.post("/echo", (req, res) => { res.json({ ip: req.ip, email: (req.body as { email?: string }).email }); });
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
    try {
      const port = (server.address() as AddressInfo).port;
      const source = stepUpSourceAddress("second.person@acme.example");
      const answer = await postJsonFrom(source, port, "/echo", { "content-type": "application/json" }, { email: "second.person@acme.example" });
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ ip: source, email: "second.person@acme.example" });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
