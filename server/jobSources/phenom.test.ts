// JOBS-phenom (D-1126): a phenom career site's own widget endpoint as a catalog provider. The live proof is Adobe's
// 275, Cisco's 1,304 and Mastercard's 486 postings read on 23 Dec 2026; these tests pin the mapping, the pagination
// and the refusals so the live read cannot drift.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAdmittedPhenomHostsForTests } from "./sourceAdmission";
import { fetchPhenomJobBoard, parsePhenomJobs, phenomBoardUrl, phenomWidgetsBody, PHENOM_PAGE_SIZE, PHENOM_SNIPPET_MAX } from "./phenom";

// JOBS-terms-withdrawal (owner, 28 Dec 2026): production admits no phenom host and refuses the three it used to read, so
// the fixtures live on careers.example.org and careers.example.net - hosts neither admitted nor refused - and the
// existing admission seam admits them. No seam turns the refusal off: the guard stays exactly as production runs it, and
// withdrawal.test.ts pins the production answer for the three real hosts.
beforeEach(() => setAdmittedPhenomHostsForTests(["careers.example.org", "careers.example.net"]));
afterEach(() => setAdmittedPhenomHostsForTests(null));

const job = (id: string, extra: object = {}) => ({
  jobId: id,
  title: `Role ${id}`,
  cityState: "San Jose, California",
  country: "United States of America",
  category: "Product and Engineering",
  type: "Full time",
  postedDate: "2026-12-08T00:00:00.000+0000",
  applyUrl: `https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_${id}/apply`,
  descriptionTeaser: "Join us as a Senior Staff Engineer.",
  ...extra,
});
const page = (total: number, jobs: object[]) => ({ refineSearch: { status: 200, hits: jobs.length, totalHits: total, data: { jobs } } });

describe("mapping a phenom posting", () => {
  it("carries the fields the catalog needs and the site's own apply target", () => {
    const [mapped] = parsePhenomJobs(page(1, [job("2029617")]));
    expect(mapped).toMatchObject({
      externalId: "2029617",
      title: "Role 2029617",
      rawLocation: "San Jose, California, United States of America",
      department: "Product and Engineering",
      applyUrl: "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_2029617/apply",
      snippet: "Join us as a Senior Staff Engineer.",
      publishedAt: "2026-12-08T00:00:00.000Z",
    });
    expect(mapped.locations.length).toBeGreaterThan(0);
  });
  it("reads a remote posting as remote and keeps Remote in its places", () => {
    const [mapped] = parsePhenomJobs(page(1, [job("1", { cityState: "Remote", country: "" })]));
    expect(mapped.workMode).toBe("remote");
    expect(mapped.locations).toEqual(["Remote"]);
  });
  it("fits a long teaser to the catalog's 400-character snippet column", () => {
    // JOBS-phenom-snippet-clamp: Adobe carried a 414-character teaser into VARCHAR(400) and the whole board's insert threw.
    const long = "Senior Staff Engineer. ".repeat(30);
    const [mapped] = parsePhenomJobs(page(1, [job("414", { descriptionTeaser: long })]));
    expect(Array.from(mapped.snippet).length).toBeLessThanOrEqual(PHENOM_SNIPPET_MAX);
    expect(mapped.snippet.endsWith("…")).toBe(true);
    // Text that fits is untouched.
    const [short] = parsePhenomJobs(page(1, [job("1", { descriptionTeaser: "Join us." })]));
    expect(short.snippet).toBe("Join us.");
  });
  it("answers with no jobs when the site returns an empty page", () => {
    expect(parsePhenomJobs(page(0, []))).toEqual([]);
  });
});

describe("reading a phenom board", () => {
  const empty = page(0, []);
  const respond = (byFrom: Record<number, object>) => vi.fn(async (_url: string, init?: { body?: string }) => {
    const from = Number(JSON.parse(String(init?.body ?? "{}")).from ?? 0);
    const body = byFrom[from];
    return new Response(JSON.stringify(body ?? empty), { status: 200, headers: { "content-type": "application/json" } });
  });

  it("posts the site's own refineSearch body to /widgets and pages by the rows each page carried", async () => {
    const board = PHENOM_PAGE_SIZE + 50;
    const fetchImpl = respond({
      0: page(board, Array.from({ length: PHENOM_PAGE_SIZE }, (_, i) => job(String(i)))),
      [PHENOM_PAGE_SIZE]: page(board, Array.from({ length: 50 }, (_, i) => job(String(PHENOM_PAGE_SIZE + i)))),
    });
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org" }, { fetchImpl: fetchImpl as never });
    expect(read.ok).toBe(true);
    if (!read.ok || read.notModified) throw new Error("expected a complete read");
    expect(read.jobs).toHaveLength(board);
    expect(read.jobs[board - 1].externalId).toBe(String(board - 1));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { method?: string; body?: string }];
    expect(url).toBe("https://careers.example.org/widgets");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body)).from).toBe(0);
    expect(JSON.parse(String(init.body)).size).toBe(PHENOM_PAGE_SIZE);
    expect(JSON.parse(String(init.body)).ddoKey).toBe("refineSearch");
  });

  it("advances by the rows a clamping board gave, not by the size it asked for", async () => {
    // measured 24 Dec: a 1,000-row ask came back as 500 rows, so a board that clamps must still page from where it stopped
    const fetchImpl = respond({
      0: page(250, Array.from({ length: 100 }, (_, i) => job(String(i)))),
      100: page(250, Array.from({ length: 100 }, (_, i) => job(String(100 + i)))),
      200: page(250, Array.from({ length: 50 }, (_, i) => job(String(200 + i)))),
    });
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.net" }, { fetchImpl: fetchImpl as never });
    expect(read.ok).toBe(true);
    if (!read.ok || read.notModified) throw new Error("expected a complete read");
    expect(read.jobs).toHaveLength(250);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const offsets = fetchImpl.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, { body?: string }])[1].body)).from);
    expect(offsets).toEqual([0, 100, 200]);
  });

  it("refuses a read that stopped short of the site's own total", async () => {
    const fetchImpl = respond({
      0: page(600, Array.from({ length: PHENOM_PAGE_SIZE }, (_, i) => job(String(i)))),
      [PHENOM_PAGE_SIZE]: page(600, []),
    });
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org" }, { fetchImpl: fetchImpl as never });
    // JOBS-phenom-evidence: the refusal says how far it got, not only that it stopped.
    expect(read).toMatchObject({ ok: false, reason: "budget_exhausted" });
    expect(read.ok ? "" : read.detail).toContain(`read ${PHENOM_PAGE_SIZE} of the board's 600 postings`);
  });

  it("reads a second pass when the first came back short, and stops once it has the site's total", async () => {
    const sequence = [page(2, [job("1")]), page(2, []), page(2, [job("1"), job("2")])];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(sequence.shift() ?? page(2, [])), { status: 200, headers: { "content-type": "application/json" } }));
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org" }, { fetchImpl: fetchImpl as never });
    expect(read.ok).toBe(true);
    if (!read.ok || read.notModified) throw new Error("expected a complete read");
    expect(read.jobs.map((entry) => entry.externalId)).toEqual(["1", "2"]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("drops a row repeated across pages and reads the rest, instead of refusing the board", async () => {
    // measured 24 Dec: the drifting offsets repeated 53 of Adobe's 277 rows and 36 of Cisco's 1,275 at size 500
    const fetchImpl = respond({ 0: page(3, [job("1"), job("2")]), 2: page(3, [job("2"), job("3")]) });
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.net" }, { fetchImpl: fetchImpl as never });
    expect(read.ok).toBe(true);
    if (!read.ok || read.notModified) throw new Error("expected a complete read");
    expect(read.jobs.map((entry) => entry.externalId)).toEqual(["1", "2", "3"]);
  });

  it("refuses a page that repeats an id inside itself, which is a broken answer and not drift", async () => {
    const fetchImpl = respond({ 0: page(2, [job("7"), job("7")]) });
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org" }, { fetchImpl: fetchImpl as never });
    expect(read).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(read.ok ? "" : read.detail).toContain("1 repeated posting id(s) inside one page of 2 postings");
  });

  it("refuses a posting with no apply target instead of inventing one", async () => {
    const broken = page(1, [{ ...job("9"), applyUrl: undefined }]);
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org" }, { fetchImpl: respond({ 0: broken }) as never });
    // JOBS-phenom-evidence: the first schema issue names the field that failed, not just the payload as a whole.
    expect(read).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(read.ok ? "" : read.detail).toContain("applyUrl");
  });

  it("refuses a payload that is not a phenom widget answer", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ jobs: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org" }, { fetchImpl: fetchImpl as never });
    expect(read).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(read.ok ? "" : read.detail).toContain("envelope jobs");
  });

  it("refuses a token that is a path or another provider, before any network call", async () => {
    const fetchImpl = vi.fn();
    expect(await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.org/jobs" }, { fetchImpl: fetchImpl as never })).toEqual({ ok: false, reason: "invalid_input" });
    expect(await fetchPhenomJobBoard({ provider: "greenhouse", boardToken: "careers.example.org" }, { fetchImpl: fetchImpl as never })).toEqual({ ok: false, reason: "invalid_input" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("the wire shape", () => {
  it("sends the search body the site's own results page sends", () => {
    const body = JSON.parse(phenomWidgetsBody(100, 100));
    expect(body).toMatchObject({ ddoKey: "refineSearch", from: 100, size: 100, pageId: "page12", siteType: "external" });
  });
  it("names the board root a person opens", () => {
    expect(phenomBoardUrl("careers.example.net")).toBe("https://careers.example.net/");
  });
});
