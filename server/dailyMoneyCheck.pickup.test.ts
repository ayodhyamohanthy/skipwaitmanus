// MONEY-check-pickup-scan (D-1145): `refund_after_pickup` must see every qualifying refund, not
// only the newest `limit * 4` rows. The in-memory kit ignores ORDER BY, so this suite runs the real
// function through drizzle's MySQL proxy driver over a small evaluator that enforces each generated
// query's filters, ordering and LIMIT, the way MySQL would. Synthetic rows only (D-065).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql-proxy";
import { MONEY_CHECK_BATCH, listRefundsAfterPickup } from "./dailyMoneyCheck";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

type Cell = number | string | null;
type DbRow = Record<string, Cell>;
type TableName = "tokenTransactions" | "referralTransitionEvents";
type Query = { table: TableName; sql: string; params: unknown[]; limit: number | null; returned: number[] };
type Fault = (query: Query, nth: number) => Error | null;
type Reshape = (query: Query, nth: number, rows: DbRow[]) => DbRow[];

const COLUMNS: Record<TableName, readonly string[]> = {
  tokenTransactions: ["id", "kind", "referenceType", "referenceId", "createdAt"],
  referralTransitionEvents: ["id", "referralRequestId", "action", "createdAt"],
};
const TIMESTAMPS = new Set(["createdAt"]);
const toDriver = (ms: number) => new Date(ms).toISOString().slice(0, -1).replace("T", " ");
const fromDriver = (value: unknown) => {
  if (typeof value !== "string") throw new Error(`timestamp parameter ${String(value)} is not a driver string`);
  return Date.parse(`${value.replace(" ", "T")}Z`);
};

/** A just-big-enough MySQL: select <cols> from <table> [where] [order by col asc|desc] [limit ?]. Anything else throws. */
function createSqlDb(tables: Record<TableName, DbRow[]>, options: { fault?: Fault; reshape?: Reshape } = {}) {
  const queries: Query[] = [];
  const nthByTable: Record<TableName, number> = { tokenTransactions: 0, referralTransitionEvents: 0 };
  const client = async (sql: string, params: unknown[], method: string) => {
    if (method !== "all" || !/^select /.test(sql)) throw new Error(`write or unexpected statement: ${method} ${sql}`);
    const tokens = sql.match(/`[^`]+`(?:\.`[^`]+`)?|<=|>=|<>|[=<>(),?]|[A-Za-z_]+/g) ?? [];
    let at = 0; let param = 0;
    const peek = () => tokens[at]?.toLowerCase();
    const take = (expected?: string) => {
      const token = tokens[at++];
      if (token === undefined || (expected !== undefined && token.toLowerCase() !== expected)) throw new Error(`unsupported SQL near ${token ?? "end"}: ${sql}`);
      return token;
    };
    const column = () => { const token = take(); const name = /`([^`]+)`$/.exec(token)?.[1]; if (!name) throw new Error(`not a column: ${token}`); return name; };
    const bind = () => { take("?"); if (param >= params.length) throw new Error("missing parameter"); return params[param++]; };

    take("select");
    const selected = [column()];
    while (peek() === ",") { take(","); selected.push(column()); }
    take("from");
    const table = column() as TableName;
    const known = COLUMNS[table];
    if (!known) throw new Error(`unknown table ${table}`);
    for (const name of selected) if (!known.includes(name)) throw new Error(`unknown column ${table}.${name}`);

    type Predicate = (row: DbRow) => boolean;
    const value = (name: string, raw: unknown): Cell => (TIMESTAMPS.has(name) ? fromDriver(raw) : (raw as Cell));
    const term = (): Predicate => {
      if (peek() === "(") { take("("); const inner = expression(); take(")"); return inner; }
      const name = column();
      if (!known.includes(name)) throw new Error(`unknown column ${table}.${name}`);
      const op = take();
      if (op.toLowerCase() === "in") {
        take("("); const list = [value(name, bind())];
        while (peek() === ",") { take(","); list.push(value(name, bind())); }
        take(")");
        return row => row[name] !== null && list.includes(row[name]!);
      }
      const right = value(name, bind());
      const compare: Record<string, (a: Cell, b: Cell) => boolean> = {
        "=": (a, b) => a === b, "<>": (a, b) => a !== b,
        "<": (a, b) => (a as number) < (b as number), "<=": (a, b) => (a as number) <= (b as number),
        ">": (a, b) => (a as number) > (b as number), ">=": (a, b) => (a as number) >= (b as number),
      };
      const fn = compare[op];
      if (!fn) throw new Error(`unsupported operator ${op}`);
      return row => row[name] !== null && right !== null && fn(row[name]!, right);
    };
    const conjunction = (): Predicate => { const parts = [term()]; while (peek() === "and") { take("and"); parts.push(term()); } return row => parts.every(p => p(row)); };
    const expression = (): Predicate => { const parts = [conjunction()]; while (peek() === "or") { take("or"); parts.push(conjunction()); } return row => parts.some(p => p(row)); };

    let where: Predicate = () => true;
    if (peek() === "where") { take("where"); where = expression(); }
    let order: { name: string; desc: boolean } | null = null;
    if (peek() === "order") { take("order"); take("by"); const name = column(); const dir = peek() === "desc" || peek() === "asc" ? take().toLowerCase() : "asc"; order = { name, desc: dir === "desc" }; }
    let limit: number | null = null;
    if (peek() === "limit") { take("limit"); limit = Number(bind()); }
    if (at !== tokens.length || param !== params.length) throw new Error(`unparsed SQL or parameters: ${sql}`);

    let rows = tables[table].filter(where);
    if (order) { const { name, desc } = order; rows = [...rows].sort((a, b) => ((a[name] as number) - (b[name] as number)) * (desc ? -1 : 1)); }
    if (limit !== null) rows = rows.slice(0, limit);
    const query: Query = { table, sql, params, limit, returned: [] };
    const nth = nthByTable[table]++;
    queries.push(query);
    const failure = options.fault?.(query, nth);
    if (failure) throw failure;
    if (options.reshape) rows = options.reshape(query, nth, rows);
    query.returned = rows.map(row => Number(row.id));
    return { rows: rows.map(row => selected.map(name => (TIMESTAMPS.has(name) && typeof row[name] === "number" ? toDriver(row[name] as number) : row[name]))) };
  };
  return { client, queries };
}

const T0 = Date.parse("2026-12-20T00:00:00.000Z");
const MIN = 60_000;
const refund = (id: number, requestId: number | null, over: Partial<DbRow> = {}): DbRow => ({
  id, kind: "withdrawal_refund", referenceType: "referral_request", referenceId: requestId === null ? null : `${requestId}#refund#1`, createdAt: T0 + id * MIN, ...over,
});
const event = (id: number, requestId: number, action: string, createdAt: number): DbRow => ({ id, referralRequestId: requestId, action, createdAt });

// server/db.ts keeps the first client it connects, so one stable client forwards to each test's database.
let current: ReturnType<typeof createSqlDb>;
const proxyDb = drizzle((sql, params, method) => current.client(sql, params, method));
function install(refunds: DbRow[], events: DbRow[] = [], options: { fault?: Fault; reshape?: Reshape } = {}) {
  current = createSqlDb({ tokenTransactions: refunds, referralTransitionEvents: events }, options);
  return current;
}
const refundQueries = () => current.queries.filter(q => q.table === "tokenTransactions");
const eventQueries = () => current.queries.filter(q => q.table === "referralTransitionEvents");
const ids = (rows: Array<{ transactionId: number }>) => rows.map(row => row.transactionId);
/** Drizzle wraps a driver error as "Failed query: ..." with the original as its cause; read the whole chain. */
async function failureOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  const messages: string[] = [];
  for (let link: unknown = error; link instanceof Error; link = link.cause) messages.push(link.message);
  return messages.join(" <- ");
}

/** `count` clean refunds for asks nobody claimed, ids `from`..`from + count - 1`, each its own ask. */
const cleanRefunds = (from: number, count: number) => Array.from({ length: count }, (_, i) => refund(from + i, 20_000 + from + i));

describe("refund_after_pickup reads every refund, newest first, in bounded pages (MONEY-check-pickup-scan)", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(proxyDb);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  // The leak is the oldest refund; `position` counts it from the newest (1 = newest).
  const leakAt = (position: number) => {
    const leak = refund(1000, 501);
    install([leak, ...cleanRefunds(1001, position - 1)], [event(1, 501, "claim", leak.createdAt as number - 60 * MIN)]);
  };

  it("control: a leak at position 200 is found once at the normal limit of 50", async () => {
    leakAt(200);
    expect(ids(await listRefundsAfterPickup(50))).toEqual([1000]);
  });

  it("finds a leak at position 201 once at the normal limit of 50 (the newest limit x 4 rows hid it)", async () => {
    leakAt(201);
    expect(ids(await listRefundsAfterPickup(50))).toEqual([1000]);
  });

  it("finds both refund kinds across several database pages, newest first, one query per page", async () => {
    const withdrawal = refund(5, 501);
    const expiry = refund(430, 502, { kind: "expiry_refund" });
    install(
      [...cleanRefunds(1, 4), withdrawal, ...cleanRefunds(6, 424), expiry, ...cleanRefunds(431, 20)],
      [event(1, 501, "claim", T0), event(2, 502, "claim", T0)],
    );

    const rows = await listRefundsAfterPickup(50);
    expect(rows).toEqual([
      { transactionId: 430, requestId: 502, kind: "expiry_refund", createdAt: new Date(expiry.createdAt as number) },
      { transactionId: 5, requestId: 501, kind: "withdrawal_refund", createdAt: new Date(withdrawal.createdAt as number) },
    ]);
    // 450 refunds: 200 + 200 + 50, then the short page ends the scan.
    expect(refundQueries().map(q => q.returned.length)).toEqual([200, 200, 50]);
    expect(refundQueries().every(q => q.limit === MONEY_CHECK_BATCH)).toBe(true);
    expect(eventQueries()).toHaveLength(3);
    // Each page starts strictly below the last id the previous page returned.
    expect(refundQueries().map(q => q.returned[0])).toEqual([450, 250, 50]);
  });

  it("reads an empty ledger with one query and no event read", async () => {
    install([]);
    expect(await listRefundsAfterPickup(50)).toEqual([]);
    expect(refundQueries()).toHaveLength(1);
    expect(eventQueries()).toHaveLength(0);
  });

  it("moves past exactly full clean pages and stops on the empty page after them", async () => {
    install(cleanRefunds(1, 2 * MONEY_CHECK_BATCH));
    expect(await listRefundsAfterPickup(50)).toEqual([]);
    expect(refundQueries().map(q => q.returned.length)).toEqual([200, 200, 0]);
    expect(eventQueries()).toHaveLength(2);
  });

  it("flags only a refund whose greatest pickup-or-release event at or before it is a claim", async () => {
    const at = (id: number) => T0 + id * MIN; // every refund below is at its own id's minute
    install(
      [
        refund(100, 601), // no event at all
        refund(101, 602), // claim, then claim_lapse
        refund(102, 603), // claim, then step_back
        refund(103, 604), // claim, then referred_lapse
        refund(104, 605), // claim, lapse, re-claim: leak
        refund(105, 606), // only a claim after the refund
        refund(106, 607), // claim at exactly the refund's time: leak
        refund(107, 608), // claim, then a decline: a decline never releases (D-038, D-147): leak
        refund(108, 609), // greatest event id is the claim though its time is earlier than the step_back's: leak
        refund(109, 610), // another ask was claimed, this one was not
        refund(110, 0, { referenceId: "abc#1" }),
        refund(111, 0, { referenceId: "0#1" }),
        refund(112, 0, { referenceId: "-5#refund#1" }),
        refund(113, 0, { referenceId: "1.5#1" }),
        refund(114, null),
        refund(115, 0, { referenceId: "" }),
        refund(116, 0, { referenceId: "612" }), // a bare ask id is still an ask id: leak
        refund(117, 611, { kind: "credit_spend" }), // not a refund
        refund(118, 611, { referenceType: "payment" }), // not an ask
      ],
      [
        event(1, 602, "claim", at(90)), event(2, 602, "claim_lapse", at(95)),
        event(3, 603, "claim", at(90)), event(4, 603, "step_back", at(95)),
        event(5, 604, "claim", at(90)), event(6, 604, "referred_lapse", at(95)),
        event(7, 605, "claim", at(80)), event(8, 605, "claim_lapse", at(85)), event(9, 605, "claim", at(90)),
        event(10, 606, "claim", at(105) + MIN),
        event(11, 607, "claim_lapse", at(90)), event(12, 607, "claim", at(106)),
        event(13, 608, "claim", at(90)), event(14, 608, "decline", at(95)), event(15, 608, "pass", at(96)),
        event(17, 609, "step_back", at(95)), event(18, 609, "claim", at(90)),
        event(19, 611, "claim", at(90)),
        event(20, 612, "claim", at(90)),
      ],
    );

    const rows = await listRefundsAfterPickup(50);
    expect(rows.map(row => [row.transactionId, row.requestId])).toEqual([[116, 612], [108, 609], [107, 608], [106, 607], [104, 605]]);
    // Malformed references never reach the event read.
    const requestIds = eventQueries().flatMap(q => q.params).filter((p): p is number => typeof p === "number");
    expect(requestIds).not.toContain(0);
    expect(requestIds.some(p => !Number.isInteger(p))).toBe(false);
  });

  it("keeps the absent-time rule: a refund with no time is judged by its ask's greatest event", async () => {
    install([refund(10, 701, { createdAt: null }), refund(11, 702)], [event(1, 701, "claim", T0 + 999 * MIN), event(2, 702, "claim", T0 + 999 * MIN)]);
    // 701's claim is later than any refund time, but its refund has no time; 702's refund has one.
    expect(ids(await listRefundsAfterPickup(50))).toEqual([10]);
  });

  it("judges several refunds on one ask each at its own time and lists them by ledger id", async () => {
    install(
      [refund(20, 801), refund(30, 801, { kind: "expiry_refund" }), refund(40, 801), refund(50, 802), refund(60, 802)],
      [
        event(1, 801, "claim", T0 + 15 * MIN), event(2, 801, "claim_lapse", T0 + 25 * MIN), event(3, 801, "claim", T0 + 35 * MIN),
        event(4, 802, "claim", T0 + 45 * MIN),
      ],
    );
    // 801: 20 after a claim (leak), 30 after the lapse (clean), 40 after the re-claim (leak); 802: both leaks.
    expect((await listRefundsAfterPickup(50)).map(row => [row.transactionId, row.requestId])).toEqual([[60, 802], [50, 802], [40, 801], [20, 801]]);
  });

  it("lists a refund once even when a database page repeats rows of the one before it", async () => {
    const leaks = [refund(150, 901), refund(260, 902), refund(300, 903)];
    install([...cleanRefunds(1, 149), ...cleanRefunds(151, 109), ...cleanRefunds(261, 39), ...cleanRefunds(301, 100), ...leaks],
      [event(1, 901, "claim", T0), event(2, 902, "claim", T0), event(3, 903, "claim", T0)],
      // The second page also hands back two leaks the first page already returned.
      { reshape: (query, nth, rows) => (query.table === "tokenTransactions" && nth === 1 ? [refund(300, 903), refund(260, 902), ...rows] : rows) });

    expect(ids(await listRefundsAfterPickup(50))).toEqual([300, 260, 150]);
    expect(refundQueries().map(q => q.returned.length)).toEqual([200, 202, 0]);
  });

  it("stops with an error when the database hands back a page that does not move below the last one", async () => {
    install(cleanRefunds(1, 400), [], { reshape: (query, nth, rows) => (query.table === "tokenTransactions" && nth === 1 ? cleanRefunds(201, 200).reverse() : rows) });
    expect(await failureOf(listRefundsAfterPickup(50))).toMatch(/refund page after #201 did not move below it/);
  });

  it("fails visibly when a later refund page cannot be read, never returning a partial clean result", async () => {
    install([refund(10, 501), ...cleanRefunds(11, 300)], [event(1, 501, "claim", T0)], {
      fault: (query, nth) => (query.table === "tokenTransactions" && nth === 1 ? new Error("connection lost on page 2") : null),
    });
    expect(await failureOf(listRefundsAfterPickup(50))).toContain("connection lost on page 2");
  });

  it("fails visibly when an event read fails", async () => {
    install([refund(10, 501)], [event(1, 501, "claim", T0)], { fault: query => (query.table === "referralTransitionEvents" ? new Error("events unreadable") : null) });
    expect(await failureOf(listRefundsAfterPickup(50))).toContain("events unreadable");
  });

  it("keeps the newest findings and stops reading once the limit is met, however deep the ledger is", async () => {
    const seed = () => install(
      [refund(10, 1), ...cleanRefunds(11, 989).filter(row => ![970, 980, 990].includes(row.id as number)), refund(970, 3), refund(980, 2), refund(990, 1), ...cleanRefunds(1000, 200)],
      [event(1, 1, "claim", T0), event(2, 2, "claim", T0), event(3, 3, "claim", T0)],
    );
    seed();
    expect(ids(await listRefundsAfterPickup(3))).toEqual([990, 980, 970]);
    // Ids 1199..1000 are clean; the three newest leaks sit in the second page, and nothing older is read.
    expect(refundQueries()).toHaveLength(2);

    seed();
    expect(ids(await listRefundsAfterPickup(50))).toEqual([990, 980, 970, 10]);
  });

  it("reads a busy ask's long event history in bounded pages", async () => {
    // 260 claim/lapse pairs before the refund, ending on a claim: more than one event page.
    const history: DbRow[] = [];
    for (let i = 0; i < 260; i += 1) history.push(event(2 * i + 1, 501, "claim", T0 + i * MIN), event(2 * i + 2, 501, "claim_lapse", T0 + i * MIN));
    history.push(event(600, 501, "claim", T0 + 300 * MIN));
    install([refund(400, 501)], history);

    expect(ids(await listRefundsAfterPickup(50))).toEqual([400]);
    expect(eventQueries().length).toBeGreaterThan(1);
    expect(eventQueries().every(q => q.limit !== null && q.limit <= MONEY_CHECK_BATCH)).toBe(true);
  });

  it("reads one event query per page of refunds, not one per refund", async () => {
    // Every other ask has a lapse on record: 100 + 100 + 25 events, one event page each.
    install(cleanRefunds(1, 450), Array.from({ length: 225 }, (_, i) => event(i + 1, 20_001 + 2 * i, "claim_lapse", T0)));
    expect(await listRefundsAfterPickup(50)).toEqual([]);
    expect(eventQueries()).toHaveLength(3);
  });

  it("returns nothing and reads nothing for a limit of zero", async () => {
    install([refund(10, 501)], [event(1, 501, "claim", T0)]);
    expect(await listRefundsAfterPickup(0)).toEqual([]);
    expect(current.queries).toHaveLength(0);
  });
});
