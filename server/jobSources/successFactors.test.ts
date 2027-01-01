import { describe, expect, it } from "vitest";
import {
  SUCCESS_FACTORS_MAX_PAGES,
  SUCCESS_FACTORS_PAGE_SIZE,
  SUCCESS_FACTORS_SWEEP_PAGE_BUDGET,
  fetchSuccessFactorsJobBoard,
  successFactorsHostOf,
  decodeHtmlText,
  parseSuccessFactorsJobs,
  successFactorsDate,
  successFactorsPageUrl,
  successFactorsTotal,
} from "./successFactors";
import { boardCursorOffset, boardCursorValue, boardPassCompletion, boardPassStartedAt, publicationReadWhole } from "./boardCursor";
import { publishOneRead, type CatalogSourceRow, type CatalogSyncStore } from "./sync";

// Shape taken verbatim from southasiacareers.deloitte.com/search/?q=&startrow=0 on 21 Dec 2026: each row carries
// the title twice (a desktop copy and a mobile copy), which is why a naive read double-counts.
const ROW_ONE = `<tr class="data-row">
  <td class="colTitle" headers="hdrTitle">
    <span class="jobTitle hidden-phone"><a href="/job/Bengaluru-Assistant-Manager-Fullstack-Java/58341944/" class="jobTitle-link">Assistant Manager | Fullstack Java | Hyderabad | Engineering as a Service/ Operate</a></span>
    <div class="jobdetail-phone visible-phone">
      <span class="jobTitle visible-phone"><a class="jobTitle-link" href="/job/Bengaluru-Assistant-Manager-Fullstack-Java/58341944/">Assistant Manager | Fullstack Java | Hyderabad | Engineering as a Service/ Operate</a></span>
      <span class="jobLocation visible-phone"><span class="jobLocation">Bengaluru, IN</span></span>
      <span class="jobDate visible-phone">Dec 21, 2026</span>
    </div>
  </td>
  <td class="colLocation"><span class="jobLocation">Bengaluru, IN</span></td>
  <td class="colDate"><span class="jobDate">Dec 21, 2026</span></td>
</tr>`;

const ROW_TWO = `<tr class="data-row">
  <td class="colTitle" headers="hdrTitle">
    <span class="jobTitle hidden-phone"><a href="/job/Mumbai-Manager-CISSP-Mumbai-Cyber-Strategy-&amp;-Transformation/60105944/" class="jobTitle-link">Manager | CISSP | Mumbai | Cyber Strategy &amp; Transformation</a></span>
  </td>
  <td class="colLocation"><span class="jobLocation">Mumbai, IN</span></td>
  <td class="colDate"><span class="jobDate">Dec 20, 2026</span></td>
</tr>`;

const PAGE = `<html><body><table><tbody>${ROW_ONE}${ROW_TWO}</tbody></table>
<span class="paginationLabel" aria-label="Results 1 – 25">Results <b>1 – 25</b> of <b>2487</b></span></body></html>`;

describe("SuccessFactors career sites (issue #4408)", () => {
  it("reads each row once, with the posting's own id, location and date", () => {
    const jobs = parseSuccessFactorsJobs(PAGE, "https://southasiacareers.deloitte.com");
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      externalId: "58341944",
      title: "Assistant Manager | Fullstack Java | Hyderabad | Engineering as a Service/ Operate",
      rawLocation: "Bengaluru, IN",
      locations: ["Bengaluru, IN"],
      applyUrl: "https://southasiacareers.deloitte.com/job/Bengaluru-Assistant-Manager-Fullstack-Java/58341944/",
      publishedAt: "2026-12-21T00:00:00.000Z",
    });
    // The entity in the path and in the title is decoded, not carried through as "&amp;".
    expect(jobs[1].title).toBe("Manager | CISSP | Mumbai | Cyber Strategy & Transformation");
    expect(jobs[1].applyUrl).toContain("/job/Mumbai-Manager-CISSP-Mumbai-Cyber-Strategy-&-Transformation/60105944/");
  });

  it("reads the portal's own total, which is the number the acceptance compares against", () => {
    expect(successFactorsTotal(PAGE)).toBe(2487);
    expect(successFactorsTotal("<html>no label here</html>")).toBeNull();
  });

  it("paginates by startrow, 25 rows a page", () => {
    expect(SUCCESS_FACTORS_PAGE_SIZE).toBe(25);
    expect(successFactorsPageUrl("https://southasiacareers.deloitte.com", 0)).toBe("https://southasiacareers.deloitte.com/search/?q=&startrow=0");
    expect(successFactorsPageUrl("https://southasiacareers.deloitte.com/", 50)).toBe("https://southasiacareers.deloitte.com/search/?q=&startrow=50");
  });

  it("drops a row with no posting id rather than inventing one", () => {
    const noId = ROW_ONE.replace(/\/58341944\//g, "/");
    expect(parseSuccessFactorsJobs(noId, "https://example.successfactors.com")).toEqual([]);
  });

  it("returns nothing for a page with no rows, and never throws on junk", () => {
    expect(parseSuccessFactorsJobs("", "https://x.example")).toEqual([]);
    expect(parseSuccessFactorsJobs("<html><body>Search results unavailable</body></html>", "https://x.example")).toEqual([]);
  });

  it("parses the portal's date format and refuses anything else", () => {
    expect(successFactorsDate("Dec 21, 2026")).toBe("2026-12-21T00:00:00.000Z");
    expect(successFactorsDate("21/12/2026")).toBeNull();
    expect(successFactorsDate(null)).toBeNull();
  });

  it("decodes the entities a title carries and strips tags", () => {
    expect(decodeHtmlText("Manager &amp; Director &lt;SAP&gt;")).toBe("Manager & Director <SAP>");
    expect(decodeHtmlText("  spaced   out  ")).toBe("spaced out");
  });
});

// D-1033: the provider name carries no blanket permission. A tenant is admitted on its own evidence, and an
// unadmitted tenant is refused before any request is made.
describe("SuccessFactors admission is per tenant (D-1033)", () => {
  const noFetch = () => { throw new Error("a request must not be made for an unadmitted tenant"); };

  it("refuses a tenant that is not on the admitted list, without making a request", async () => {
    const result = await fetchSuccessFactorsJobBoard({ provider: "successfactors", boardToken: "careers.example.com" }, { fetchImpl: noFetch as never });
    expect(result).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("refuses a token that is not a host at all", async () => {
    expect(successFactorsHostOf("Deloitte")).toBeNull();
    expect(successFactorsHostOf("southasiacareers.deloitte.com")).toBe("southasiacareers.deloitte.com");
    const result = await fetchSuccessFactorsJobBoard({ provider: "successfactors", boardToken: "Deloitte" }, { fetchImpl: noFetch as never });
    expect(result).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("stops on the portal's own total, not on a page cap (page-cap row, 22 Dec 2026)", async () => {
    const total = 2487;
    const rowsFor = (start: number) => Array.from({ length: 25 }, (_, i) => `<tr class="data-row"><td class="colTitle"><span class="jobTitle hidden-phone"><a href="/job/Role-${start + i}/9000${start + i}/" class="jobTitle-link">Role ${start + i}</a></span></td><td class="colLocation"><span class="jobLocation">Bengaluru, IN</span></td><td class="colDate"><span class="jobDate">Dec 21, 2026</span></td></tr>`).join("");
    const seen: number[] = [];
    const fetchImpl = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      seen.push(start);
      const body = `<html><body><table><tbody>${rowsFor(start)}</tbody></table><span class="paginationLabel">Results <b>${start + 1} – ${start + 25}</b> of <b>${total}</b></span></body></html>`;
      return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const result = await fetchSuccessFactorsJobBoard({ provider: "successfactors", boardToken: "southasiacareers.deloitte.com" }, { fetchImpl });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The portal says 2,487, so the read walks 100 pages of 25 and stops; the old 60-page cap returned 1,500.
    expect(result.jobs).toHaveLength(2500);
    expect(seen).toHaveLength(Math.ceil(total / 25));
    expect(new Set(result.jobs.map(job => job.externalId)).size).toBe(2500);
  });

  it("does not stop on a repeated page while the list is shifting under it (Deloitte 2,356 of 2,442, 22 Dec 2026)", async () => {
    const total = 75;
    const rowsFor = (start: number) => Array.from({ length: 25 }, (_, i) => `<tr class="data-row"><td class="colTitle"><span class="jobTitle hidden-phone"><a href="/job/Role-${start + i}/9000${start + i}/" class="jobTitle-link">Role ${start + i}</a></span></td><td class="colLocation"><span class="jobLocation">Bengaluru, IN</span></td><td class="colDate"><span class="jobDate">Dec 21, 2026</span></td></tr>`).join("");
    const seen: number[] = [];
    const fetchImpl = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      seen.push(start);
      // The list shifted between requests, so the page at 25 serves postings we already hold - but it is not the
      // same page as the one before it, so it is a repeat rather than a portal that ignores startrow.
      const rows = start === 25 ? rowsFor(0) : rowsFor(start);
      const body = `<html><body><table><tbody>${rows}</tbody></table><span class="paginationLabel">Results <b>${start + 1} – ${start + 25}</b> of <b>${total}</b></span></body></html>`;
      return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const result = await fetchSuccessFactorsJobBoard({ provider: "successfactors", boardToken: "southasiacareers.deloitte.com" }, { fetchImpl });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // It reads past the repeat to the portal's total instead of stopping 25 short of it.
    expect(result.jobs).toHaveLength(75);
    expect(new Set(result.jobs.map(job => job.externalId)).size).toBe(75);
    expect(seen.length).toBeGreaterThan(2);
  });

  it("walks pages by startrow until a page adds nothing new", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => {
      seen.push(url);
      const start = Number(new URL(url).searchParams.get("startrow"));
      const body = start === 0 ? PAGE : PAGE; // the same rows twice: the second page adds nothing
      return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const result = await fetchSuccessFactorsJobBoard({ provider: "successfactors", boardToken: "southasiacareers.deloitte.com" }, { fetchImpl });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.jobs).toHaveLength(2);
    expect(seen[0]).toBe("https://southasiacareers.deloitte.com/search/?q=&startrow=0");
    expect(seen).toHaveLength(2);
    expect(SUCCESS_FACTORS_MAX_PAGES).toBeGreaterThan(1);
  });
});

// D-175: an incomplete list is never returned as complete. A failed page, the page cap or the two-changed-page
// stop before the portal's own total is a failed read, not a shorter board.
describe("SuccessFactors partial reads fail closed (D-175)", () => {
  const rowsFor = (start: number) => Array.from({ length: 25 }, (_, i) => `<tr class="data-row"><td class="colTitle"><span class="jobTitle hidden-phone"><a href="/job/Role-${start + i}/9000${start + i}/" class="jobTitle-link">Role ${start + i}</a></span></td><td class="colLocation"><span class="jobLocation">Bengaluru, IN</span></td><td class="colDate"><span class="jobDate">Dec 21, 2026</span></td></tr>`).join("");
  const pageBody = (rows: string, start: number, total: number) =>
    `<html><body><table><tbody>${rows}</tbody></table><span class="paginationLabel">Results <b>${start + 1} – ${start + 25}</b> of <b>${total}</b></span></body></html>`;
  const source = { provider: "successfactors", boardToken: "southasiacareers.deloitte.com" };

  it("a failed page after page 0 fails the read instead of returning a partial board", async () => {
    const fetchImpl = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      if (start > 0) return new Response("upstream unavailable", { status: 503 });
      return new Response(pageBody(rowsFor(0), 0, 100), { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const result = await fetchSuccessFactorsJobBoard(source, { fetchImpl });
    expect(result).toEqual({ ok: false, reason: "http_error" });
  });

  it("the page cap before the portal's total is a failure, not a complete board", async () => {
    const fetchImpl = (async () => new Response(pageBody(rowsFor(0), 0, 50), { status: 200, headers: { "content-type": "text/html" } })) as never;
    const result = await fetchSuccessFactorsJobBoard(source, { fetchImpl, maxPages: 1 });
    expect(result).toEqual({ ok: false, reason: "invalid_payload" });
  });

  it("the two-changed-page stop before the portal's total is a failure, not a complete board", async () => {
    const total = 100;
    const fetchImpl = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      // Pages at 25 and 50 repeat the first 25 postings with changed bytes (the pagination label differs).
      return new Response(pageBody(rowsFor(0), start, total), { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const result = await fetchSuccessFactorsJobBoard(source, { fetchImpl });
    expect(result).toEqual({ ok: false, reason: "invalid_payload" });
  });

  it("a failed read publishes nothing: publishOneRead never calls applyFetch", async () => {
    const calls = { applyFetch: [] as unknown[][], markFetchFailed: [] as unknown[][] };
    const store: CatalogSyncStore = {
      async loadSources() { return []; },
      async applyFetch(...args) { calls.applyFetch.push(args); return { applied: true, closed: 0, count: 0 }; },
      async markFetchFailed(...args) { calls.markFetchFailed.push(args); },
    };
    const expected: CatalogSourceRow = { id: 9, companyId: 4, provider: "successfactors", boardToken: "southasiacareers.deloitte.com", status: "verified" };
    const now = new Date("2026-12-22T00:00:00.000Z");
    const failedPage = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      if (start > 0) return new Response("upstream unavailable", { status: 503 });
      return new Response(pageBody(rowsFor(0), 0, 100), { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const capped = (async () => new Response(pageBody(rowsFor(0), 0, 50), { status: 200, headers: { "content-type": "text/html" } })) as never;
    const results = [
      await fetchSuccessFactorsJobBoard(source, { fetchImpl: failedPage }),
      await fetchSuccessFactorsJobBoard(source, { fetchImpl: capped, maxPages: 1 }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      const outcome = await publishOneRead({ expected, result }, store, now);
      expect(outcome.ok).toBe(false);
    }
    expect(calls.applyFetch).toHaveLength(0);
  });
});


// JOBS-successfactors-page-cap (D-33000000000000, issue #7586): the ceiling holds the largest carried board with
// margin, and a board larger than one sweep's page budget resumes from its stored cursor across sweeps instead of
// failing every sweep - while a failed page, a shifting-list stop or a board bigger than the ceiling still fails
// closed (D-175 stays whole).
describe("SuccessFactors page ceiling and cross-sweep resume (D-33000000000000, issue #7586)", () => {
  const rowsFor = (start: number) => Array.from({ length: 25 }, (_, i) => `<tr class="data-row"><td class="colTitle"><span class="jobTitle hidden-phone"><a href="/job/Role-${start + i}/9000${start + i}/" class="jobTitle-link">Role ${start + i}</a></span></td><td class="colLocation"><span class="jobLocation">Bengaluru, IN</span></td><td class="colDate"><span class="jobDate">Dec 21, 2026</span></td></tr>`).join("");
  const pageBody = (rows: string, start: number, total: number) =>
    `<html><body><table><tbody>${rows}</tbody></table><span class="paginationLabel">Results <b>${start + 1} – ${start + 25}</b> of <b>${total}</b></span></body></html>`;
  const source = { provider: "successfactors", boardToken: "southasiacareers.deloitte.com" };
  const board = (total: number, seen: number[]) => (async (url: string) => {
    const start = Number(new URL(url).searchParams.get("startrow"));
    seen.push(start);
    return new Response(pageBody(rowsFor(start), start, total), { status: 200, headers: { "content-type": "text/html" } });
  }) as never;

  it("holds EY's 394-page board with margin and still lands the 2,487-posting Deloitte board in one sweep", () => {
    const eyPages = Math.ceil(9842 / SUCCESS_FACTORS_PAGE_SIZE);
    expect(eyPages).toBe(394);
    expect(SUCCESS_FACTORS_MAX_PAGES).toBeGreaterThanOrEqual(eyPages * 2);
    expect(SUCCESS_FACTORS_SWEEP_PAGE_BUDGET).toBeGreaterThanOrEqual(Math.ceil(2487 / SUCCESS_FACTORS_PAGE_SIZE));
    expect(SUCCESS_FACTORS_SWEEP_PAGE_BUDGET).toBeLessThan(SUCCESS_FACTORS_MAX_PAGES);
  });

  it("stops at the sweep budget with a cursor, resumes from it with the same pass stamp, and completes the pass at the total without closing postings", async () => {
    const total = 75;
    const seen: number[] = [];
    const fetchImpl = board(total, seen);
    const first = await fetchSuccessFactorsJobBoard({ ...source }, { fetchImpl, pageBudget: 1, now: () => Date.parse("2026-12-31T10:00:00.000Z") });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.jobs).toHaveLength(25);
    expect(first.whole).toBe(false);
    expect(first.etag).toBe(boardCursorValue(25, new Date("2026-12-31T10:00:00.000Z")));
    expect(boardCursorOffset(first.etag)).toBe(25);
    expect(publicationReadWhole({ notModified: false, whole: first.whole })).toBe(false);

    const second = await fetchSuccessFactorsJobBoard({ ...source, etag: first.etag }, { fetchImpl, pageBudget: 1, now: () => Date.parse("2026-12-31T11:00:00.000Z") });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.jobs[0]?.externalId).toBe("900025");
    expect(boardCursorOffset(second.etag)).toBe(50);
    expect(boardPassStartedAt(second.etag)?.toISOString()).toBe("2026-12-31T10:00:00.000Z");
    expect(second.whole).toBe(false);

    const third = await fetchSuccessFactorsJobBoard({ ...source, etag: second.etag }, { fetchImpl, pageBudget: 1, now: () => Date.parse("2026-12-31T12:00:00.000Z") });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    expect(third.jobs).toHaveLength(25);
    expect(third.etag).toBeNull();
    expect(third.whole).toBe(false);
    expect(third.passComplete).toBe(true);
    expect(boardPassCompletion(second.etag, { notModified: false, etag: third.etag, passComplete: third.passComplete }).completed).toBe(true);
    expect(publicationReadWhole({ notModified: false, whole: third.whole })).toBe(false);
    const ids = [...first.jobs, ...second.jobs, ...third.jobs].map(job => job.externalId);
    expect(ids).toHaveLength(75);
    expect(new Set(ids).size).toBe(75);
    expect(seen).toEqual([0, 25, 50]);
  });

  it("reads a board that fits one sweep whole in a single pass", async () => {
    const total = 75;
    const seen: number[] = [];
    const result = await fetchSuccessFactorsJobBoard({ ...source }, { fetchImpl: board(total, seen), pageBudget: 3 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.jobs).toHaveLength(75);
    expect(result.etag).toBeNull();
    expect(result.whole).toBe(true);
    expect(result.passComplete).toBe(true);
    expect(seen).toEqual([0, 25, 50]);
  });

  it("re-reads the portal's total on the resumed slice, so postings added between sweeps are read", async () => {
    const seen: number[] = [];
    let total = 75;
    const fetchImpl = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      seen.push(start);
      return new Response(pageBody(rowsFor(start), start, total), { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const first = await fetchSuccessFactorsJobBoard({ ...source }, { fetchImpl, pageBudget: 1 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    total = 100;
    const second = await fetchSuccessFactorsJobBoard({ ...source, etag: first.etag }, { fetchImpl, pageBudget: 1 });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.jobs[0]?.externalId).toBe("900025");
    expect(boardCursorOffset(second.etag)).toBe(50);
    expect(second.whole).toBe(false);
  });

  it("fails closed when a page fails mid-resume and publishes nothing", async () => {
    const calls = { applyFetch: [] as unknown[][] };
    const store: CatalogSyncStore = {
      async loadSources() { return []; },
      async applyFetch(...args) { calls.applyFetch.push(args); return { applied: true, closed: 0, count: 0 }; },
      async markFetchFailed() {},
    };
    const expected: CatalogSourceRow = { id: 9, companyId: 4, provider: "successfactors", boardToken: "southasiacareers.deloitte.com", status: "verified" };
    const first = await fetchSuccessFactorsJobBoard({ ...source }, { fetchImpl: board(75, []), pageBudget: 1 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const resumedFailed = (async (url: string) => {
      const start = Number(new URL(url).searchParams.get("startrow"));
      if (start > 0) return new Response("upstream unavailable", { status: 503 });
      return new Response(pageBody(rowsFor(start), start, 75), { status: 200, headers: { "content-type": "text/html" } });
    }) as never;
    const failed = await fetchSuccessFactorsJobBoard({ ...source, etag: first.etag }, { fetchImpl: resumedFailed, pageBudget: 1 });
    expect(failed).toEqual({ ok: false, reason: "http_error" });
    const outcome = await publishOneRead({ expected, result: failed }, store, new Date("2026-12-31T10:00:00.000Z"));
    expect(outcome.ok).toBe(false);
    expect(calls.applyFetch).toHaveLength(0);
  });

  it("still fails closed for a board bigger than the ceiling (D-175)", async () => {
    const total = 100;
    const fetchImpl = board(total, []);
    const capped = await fetchSuccessFactorsJobBoard(source, { fetchImpl, maxPages: 2, pageBudget: 5 });
    expect(capped).toEqual({ ok: false, reason: "invalid_payload" });
  });
});
