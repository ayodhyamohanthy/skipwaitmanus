import { createHash } from "node:crypto";
import { drizzle } from "drizzle-orm/mysql-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { readInviteUnfurlMetadata } from "./inviteUnfurlStore";
import { INVITE_UNFURL_UNAVAILABLE } from "../shared/inviteUnfurl";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), createPool: vi.fn(), drizzle: vi.fn(), byor: true }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./askInvites", () => ({ byorLinkEnabled: () => mocks.byor }));

const NOW = Date.parse("2026-12-05T12:00:00Z");
const TOKEN = "c".repeat(43);
const COMPANY = { slug: "example", name: "Example" };
const queries: { sql: string; params: (string | number | boolean | null)[] }[] = [];
let resultRows: (string | number | null)[][] = [];
const database = drizzle(async (sql, params) => {
  expect(sql).toMatch(/^select /i);
  expect(sql).not.toMatch(/for update|insert |update |delete /i);
  queries.push({ sql, params: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).parse(params) });
  return { rows: resultRows };
});

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.drizzle.mockReturnValue(database);
  mocks.createPool.mockReturnValue({});
  mocks.byor = true;
  queries.length = 0;
  resultRows = [["active", new Date(NOW + 60_000).toISOString().replace("T", " ").replace("Z", ""), "pending", 1, null, COMPANY.slug, COMPANY.name]];
});

describe("invite unfurl SELECT-only store", () => {
  it("hashes the invite capability and reads only eligibility and listed company facts", async () => {
    const before = structuredClone(resultRows);
    expect(await readInviteUnfurlMetadata({ kind: "invite", token: TOKEN }, NOW)).toEqual({ available: true, company: COMPANY });
    expect(resultRows).toEqual(before);
    expect(queries).toHaveLength(1);
    expect(queries[0].params).toContain(createHash("sha256").update(TOKEN).digest("hex"));
    expect(queries[0].params).toContain("listed");
    expect(JSON.stringify(queries)).not.toContain(TOKEN);
    expect(queries[0].sql).not.toMatch(/personalPitch|candidateMessage|workEmail|document|email|jobSeekerId/i);
    expect(queries[0].sql).toContain("inner join `referralRequests`");
    expect(queries[0].sql).toContain("inner join `companyDomains`");
  });

  it.each(["claimed", "revoked", "expired"])("reads but never changes a %s invitation", async status => {
    resultRows[0][0] = status;
    expect(await readInviteUnfurlMetadata({ kind: "invite", token: TOKEN }, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expect(resultRows[0][0]).toBe(status);
    expect(queries).toHaveLength(1);
  });

  it("does not read a disabled BYOR invite", async () => {
    mocks.byor = false;
    expect(await readInviteUnfurlMetadata({ kind: "invite", token: TOKEN }, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expect(queries).toHaveLength(0);
  });

  it("does not expose an unmatched or unlisted company", async () => {
    resultRows = [];
    expect(await readInviteUnfurlMetadata({ kind: "invite", token: TOKEN }, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
  });
});
