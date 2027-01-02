// QA-FIXTURE-employer-claimed-item (2 Jan 2027): the fixture grant must never reach a real employer, must be
// idempotent, and must leave the daily credit arithmetic able to balance (one catalog pack, marked provider).
import { describe, expect, it } from "vitest";
import {
  QA_EMPLOYER_EMAIL,
  QA_FIXTURE_CHECKOUT_KEY,
  QA_FIXTURE_COMPANY_NAME,
  QA_FIXTURE_PROVIDER,
  QA_FIXTURE_PACK,
  ensureQaEmployerFixtureGrant,
} from "./employerQaFixture";

type State = { accounts: Array<{ id: number; credits: number }>; fulfillments: Array<{ id: number }>; inserted: Array<Record<string, unknown>>; updates: Array<Record<string, unknown>> };

/** A transaction handle with only the chain shapes this module uses, in call order: account read, then fulfillment read. */
function fakeDb(state: State) {
  let selects = 0;
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          // Both shapes the module uses: `.limit(1).for("update")` for the locked account read, and a plain
        // `.limit(1)` for the fulfillment read. The plain one is awaited directly, so it has to be a thenable
        // rather than an object carrying `for` - which is what the first version of this fake got wrong, and why
        // the idempotency case read an empty result and granted a second pack.
        limit: () => {
          const read = () => {
            selects += 1;
            return selects === 1 ? state.accounts : state.fulfillments;
          };
          return {
            then: (resolve: (rows: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(read()).then(resolve, reject),
            for: async () => read(),
          };
        },
        }),
      }),
    }),
    insert: () => ({ values: async (row: Record<string, unknown>) => { state.inserted.push(row); } }),
    update: () => ({ set: (patch: Record<string, unknown>) => ({ where: async () => { state.updates.push(patch); } }) }),
  };
  return { transaction: async <T>(work: (handle: typeof tx) => Promise<T>) => work(tx) };
}

const freshState = (over: Partial<State> = {}): State => ({ accounts: [{ id: 41, credits: 0 }], fulfillments: [], inserted: [], updates: [], ...over });

describe("ensureQaEmployerFixtureGrant", () => {
  it("refuses any account that is not the reviewer employer", async () => {
    for (const email of ["hiring@realcorp.example", "seeker@reviewer.skipwait.me", null, ""]) {
      await expect(ensureQaEmployerFixtureGrant(fakeDb(freshState()) as never, { userId: 7, email })).rejects.toThrow(/not the reviewer employer/);
    }
  });

  it("grants one marked pack and marks the account as a fixture", async () => {
    const state = freshState();
    const result = await ensureQaEmployerFixtureGrant(fakeDb(state) as never, { userId: 41, email: QA_EMPLOYER_EMAIL });
    expect(result.granted).toBe(true);
    expect(result.credits).toBe(10);
    expect(state.inserted).toHaveLength(1);
    const row = state.inserted[0];
    expect(row.provider).toBe(QA_FIXTURE_PROVIDER);
    expect(row.pack).toBe(QA_FIXTURE_PACK);
    expect(row.status).toBe("credited");
    expect(row.amount).toBe(0);
    expect(row.checkoutKey).toBe(QA_FIXTURE_CHECKOUT_KEY);
    expect(state.updates).toContainEqual(expect.objectContaining({ companyName: QA_FIXTURE_COMPANY_NAME }));
  });

  it("is idempotent: a second sign-in grants nothing and adds no credits", async () => {
    const state = freshState({ accounts: [{ id: 41, credits: 10 }], fulfillments: [{ id: 900 }] });
    const result = await ensureQaEmployerFixtureGrant(fakeDb(state) as never, { userId: 41, email: QA_EMPLOYER_EMAIL });
    expect(result.granted).toBe(false);
    expect(result.credits).toBe(10);
    expect(state.inserted).toHaveLength(0);
    expect(state.updates.some(patch => "credits" in patch)).toBe(false);
  });
});
