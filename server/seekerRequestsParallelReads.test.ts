import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages, profiles, referralAttachments, referralAvailabilitySlots, referralRequestPasses, referralRequests, referralTransitionEvents, tokenBalances, users } from "../drizzle/schema";
import { getOpenAskSlots, listJobSeekerCompanyReferrals } from "./db";

// BUG-5711 (Refs #5711): the /requests primary action waits on GET /api/company-referrals/mine. Its reads are
// independent of each other, so they must be started together: a serial round trip after another is time the
// button is not usable when the database answers slowly (the live QA sample that filed #5711 measured the
// action usable at 6439 ms, while the same run's static routes stayed inside the 5000 ms budget).

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

type Row = Record<string, unknown>;
const TABLES = { referralRequests, messages, referralRequestPasses, referralAttachments, users, referralTransitionEvents, referralAvailabilitySlots, tokenBalances, profiles };
type TableName = keyof typeof TABLES;

let rowsByTable: Partial<Record<TableName, Row[]>> = {};
let startedTables: TableName[] = [];
let gates: Partial<Record<TableName, Promise<void>>> = {};

function tableNameOf(table: unknown): TableName {
  for (const [name, value] of Object.entries(TABLES) as Array<[TableName, unknown]>) if (value === table) return name;
  throw new Error("Fixture database received an unexpected table");
}

/** A thenable query builder: records which table the query reads and answers once that table's gate opens. */
function fakeSelect() {
  return {
    from(table: unknown) {
      const name = tableNameOf(table);
      startedTables.push(name);
      const result = (gates[name] ?? Promise.resolve()).then(() => (rowsByTable[name] ?? []).map(row => ({ ...row })));
      const chain = {
        innerJoin() { return chain; },
        leftJoin() { return chain; },
        where() { return chain; },
        groupBy() { return chain; },
        orderBy() { return chain; },
        limit() { return chain; },
        then(onFulfilled?: (value: Row[]) => unknown, onRejected?: (reason: unknown) => unknown) { return result.then(onFulfilled, onRejected); },
      };
      return chain;
    },
  };
}

const fakeDb = {
  select: fakeSelect,
  insert: () => { throw new Error("Fixture database received an unexpected write"); },
  update: () => { throw new Error("Fixture database received an unexpected write"); },
};

const holdTable = (name: TableName) => {
  const deferred = Promise.withResolvers<void>();
  gates[name] = deferred.promise;
  return () => deferred.resolve();
};

beforeEach(() => {
  rowsByTable = {};
  startedTables = [];
  gates = {};
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fakeDb);
});
afterEach(() => { vi.unstubAllEnvs(); });

const sorted = (names: readonly string[]) => [...names].sort();
const counts = (names: readonly TableName[]) => names.reduce<Record<string, number>>((out, name) => ({ ...out, [name]: (out[name] ?? 0) + 1 }), {});

describe("seeker requests reads start together (BUG-5711)", () => {
  it("getOpenAskSlots starts the wallet, sandbox-email and open-ask count reads together", async () => {
    const release = Promise.withResolvers<void>();
    gates = { tokenBalances: release.promise, users: release.promise, referralRequests: release.promise };
    rowsByTable = {
      tokenBalances: [{ plan: "free", subscriptionStatus: null, subscriptionCurrentTermEnd: null, trialEndsAt: null }],
      users: [{ email: "seeker@example.test" }],
      referralRequests: [{ open: 1 }],
    };
    const slots = getOpenAskSlots(7);
    // Serial code would only ever start tokenBalances and then wait on it; all three must be in flight at once.
    await vi.waitFor(() => expect(sorted(startedTables)).toEqual(["referralRequests", "tokenBalances", "users"]));
    release.resolve();
    await expect(slots).resolves.toMatchObject({ plan: "free", open: 1, cap: 3, full: false });
  });

  it("listJobSeekerCompanyReferrals starts the per-row pass, attachment, people, reconfirm and held reads together", async () => {
    const now = new Date();
    const pendingWaiting = { id: 1, companyDomain: "acme.com", status: "pending", referrerId: null, waitingForCoverage: true, coverageVisibleAt: null, coverageHeldAt: null, referrerMessage: null, createdAt: now, updatedAt: now, attachmentCount: 0 };
    const approved = { id: 2, companyDomain: "acme.com", status: "approved", referrerId: 501, waitingForCoverage: false, coverageVisibleAt: null, coverageHeldAt: null, referrerMessage: null, createdAt: now, updatedAt: now, attachmentCount: 0 };
    const assigned = { id: 3, companyDomain: "acme.com", status: "pending", referrerId: 501, waitingForCoverage: false, coverageVisibleAt: null, coverageHeldAt: null, referrerMessage: null, createdAt: now, updatedAt: now, attachmentCount: 0 };
    rowsByTable = {
      referralRequests: [pendingWaiting, approved, assigned],
      messages: [{ requestId: 1, unreadMessageCount: 2 }],
      referralRequestPasses: [{ referralRequestId: 1, createdAt: now }],
      referralAttachments: [{ id: 91, fileName: "cv.pdf", referralRequestId: 1 }],
      users: [{ id: 501, name: "Rae Referrer", email: "rae@acme.com", title: "Engineer" }],
      referralTransitionEvents: [],
      referralAvailabilitySlots: [],
    };
    const releaseFollowUps = [holdTable("referralRequestPasses"), holdTable("referralAttachments"), holdTable("users"), holdTable("referralTransitionEvents"), holdTable("referralAvailabilitySlots")];
    const list = listJobSeekerCompanyReferrals(7);
    // The list and unread count start first; once the list is in, every per-row read must be in flight at once.
    await vi.waitFor(() => {
      const followUps = startedTables.slice(2);
      expect(sorted(Array.from(new Set(followUps)))).toEqual(["referralAttachments", "referralAvailabilitySlots", "referralRequestPasses", "referralTransitionEvents", "users"]);
    });
    // transition events serve two independent reads: the reconfirm events and the held-claim check.
    expect(counts(startedTables.slice(2))).toMatchObject({ referralRequestPasses: 1, referralAttachments: 1, users: 1, referralTransitionEvents: 2, referralAvailabilitySlots: 1 });
    releaseFollowUps.forEach(release => release());
    const listed = await list;
    const byId = new Map(listed.map(row => [row.id, row]));
    expect(byId.get(1)).toMatchObject({ unreadMessageCount: 2, attachments: [{ id: 91, fileName: "cv.pdf" }] });
    expect(byId.get(1)?.passedAt).toBeInstanceOf(Date);
    expect(byId.get(2)).toMatchObject({ referrerName: "Rae Referrer", referrerTitle: "Engineer" });
    // The assigned, unclaimed ask is flagged from the held reads, and the approved row's referrer is not.
    expect(byId.get(3)).toMatchObject({ heldForReferrer: true, unclaimedAssignment: true });
    expect(byId.get(2)?.heldForReferrer).toBe(false);
  });
});
