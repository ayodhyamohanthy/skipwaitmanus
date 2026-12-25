import { describe, expect, it, vi } from "vitest";
import { CAREER_READ_MAX_REDIRECTS, pacedCareerIo, permittedCareerRead, resetCareerFetchBudget, sameSiteRedirect } from "./careerRead";
import { lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache } from "../discoveredCompanyJobs";
import { fetchGuardedJson, fetchGuardedText } from "./fetch";
import { careerTargets, careerTargetOf } from "./careerBoards";
import type { BoardIo } from "../discoveredJobBoards";

describe('career read boundaries', () => {
  it('never turns an arbitrary host or invalid slug into a guessed board', () => {
    expect(careerTargets('../secret')).toEqual([]);
    expect(careerTargetOf('https://attacker.example/example.teamtailor.com')).toBeNull();
    expect(careerTargetOf('https://example.recruitee.com.attacker.example')).toBeNull();
    expect(careerTargetOf('https://example.recruitee.com/o/one')).toMatchObject({ token: 'example', provider: 'recruitee' });
    expect(careerTargetOf('https://user:password@example.recruitee.com')).toBeNull();
  });
  it('does not read the feed when robots is unreadable', async () => {
    const io: BoardIo = { json: vi.fn(), text: async () => ({ ok: false, reason: 'network_error' }), leverPace: async () => undefined };
    expect(await permittedCareerRead(io, 'https://example.recruitee.com/api/offers/', 'json')).toMatchObject({ ok: false, reason: 'network_error' });
    expect(io.json).not.toHaveBeenCalled();
  });
  it('spaces host requests, releases its concurrent budget and allows idle hosts again', async () => {
    vi.useFakeTimers();
    resetCareerFetchBudget();
    const times: number[] = [];
    const io: BoardIo = {
      json: async () => { times.push(Date.now()); return { ok: true, payload: {}, bytes: 1 }; },
      text: async () => ({ ok: true, text: '', bytes: 0 }), leverPace: async () => undefined,
    };
    const paced = pacedCareerIo(io);
    const first = paced.json('https://example.com/feed', 'example.com');
    const second = paced.json('https://example.com/feed', 'example.com');
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([first, second]);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1_000);
    await vi.advanceTimersByTimeAsync(61_000);
    await paced.json('https://example.com/feed', 'example.com');
    expect(times).toHaveLength(3);
    vi.useRealTimers();
    resetCareerFetchBudget();
  });
});

// D-500 follow-up: razorpay.com/careers answers 301 to /careers/ and microsoft.com/robots.txt answers 301 to www
// (read Dec 9 2026). Every such company was read as having no careers page, because no redirect was ever followed.
describe("a company's own same-site redirects are followed, one guarded request at a time", () => {
  type Reply = string | { redirect: string; status?: number } | { fail: "network_error" } | { status: number };
  /** URL -> page text, a redirect, a failed read or an HTTP error. Anything unlisted is a 404. */
  function world(pages: Record<string, Reply>): { io: BoardIo; calls: string[] } {
    const calls: string[] = [];
    const answer = (url: string, host: string) => {
      calls.push(url);
      // The fetcher itself refuses a host other than the one it was told to allow.
      if (new URL(url).hostname !== host) return { ok: false as const, reason: "refused_host" as const };
      const hit = pages[url];
      if (typeof hit === "string") return { ok: true as const, text: hit, bytes: hit.length };
      if (hit && "redirect" in hit) return { ok: false as const, reason: "redirect_refused" as const, status: hit.status ?? 301, location: hit.redirect };
      if (hit && "fail" in hit) return { ok: false as const, reason: hit.fail };
      return { ok: false as const, reason: "http_error" as const, status: hit && "status" in hit ? hit.status : 404 };
    };
    const io: BoardIo = {
      text: async (url, host) => answer(url, host),
      json: async (url, host) => { const page = answer(url, host); return page.ok ? { ok: true, payload: JSON.parse(page.text), bytes: page.bytes } : page; },
      leverPace: async () => undefined,
    };
    return { io, calls };
  }

  it("follows only a redirect that stays on the same registrable domain, https, to another address", () => {
    const to = (location: string) => sameSiteRedirect("https://razorpay.com/careers", { ok: false, reason: "redirect_refused", location });
    expect(to("https://razorpay.com/careers/")).toBe("https://razorpay.com/careers/");
    expect(to("https://www.razorpay.com/careers")).toBe("https://www.razorpay.com/careers");
    expect(to("https://jobs.razorpay.com/")).toBe("https://jobs.razorpay.com/");
    // Another site, a look-alike, plain http, the same address again, or no address at all.
    expect(to("https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited")).toBeNull();
    expect(to("https://razorpay.com.attacker.example/careers")).toBeNull();
    expect(to("https://attacker.example/?next=razorpay.com")).toBeNull();
    expect(to("http://razorpay.com/careers/")).toBeNull();
    expect(to("https://razorpay.com/careers")).toBeNull();
    expect(to("not a url")).toBeNull();
    expect(sameSiteRedirect("https://razorpay.com/careers", { ok: false, reason: "redirect_refused" })).toBeNull();
    expect(sameSiteRedirect("https://razorpay.com/careers", { ok: false, reason: "http_error", location: "https://razorpay.com/careers/" })).toBeNull();
    expect(sameSiteRedirect("https://razorpay.com/careers", { ok: true, location: "https://razorpay.com/careers/" })).toBeNull();
    // A shared public suffix is not one site: two tenants of github.io are different owners.
    expect(sameSiteRedirect("https://acme.github.io/careers", { ok: false, reason: "redirect_refused", location: "https://attacker.github.io/careers" })).toBeNull();
  });

  it("reads the page a same-site redirect points to and says where it answered", async () => {
    const { io, calls } = world({
      "https://razorpay.com/careers": { redirect: "https://razorpay.com/careers/" },
      "https://razorpay.com/careers/": "<h1>Careers at Razorpay</h1>",
    });
    expect(await permittedCareerRead(io, "https://razorpay.com/careers", "text")).toEqual({ ok: true, text: "<h1>Careers at Razorpay</h1>", bytes: 28, finalUrl: "https://razorpay.com/careers/" });
    // robots.txt is asked for before each address (404 here: no rule).
    expect(calls).toEqual(["https://razorpay.com/robots.txt", "https://razorpay.com/careers", "https://razorpay.com/robots.txt", "https://razorpay.com/careers/"]);
  });

  it("leaves a page that answered directly exactly as it was", async () => {
    const { io } = world({ "https://example.com/careers": "<h1>Careers</h1>" });
    expect(await permittedCareerRead(io, "https://example.com/careers", "text")).toEqual({ ok: true, text: "<h1>Careers</h1>", bytes: 16 });
  });

  it("checks the new host's robots.txt before asking it for the page", async () => {
    const { io, calls } = world({
      "https://example.com/careers": { redirect: "https://www.example.com/careers" },
      "https://www.example.com/robots.txt": "User-agent: *\nDisallow: /careers",
      "https://www.example.com/careers": "<h1>Careers</h1>",
    });
    expect(await permittedCareerRead(io, "https://example.com/careers", "text")).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).not.toContain("https://www.example.com/careers");
  });

  it("follows robots.txt's own same-site redirect and applies its rules to the host that was asked", async () => {
    const { io, calls } = world({
      "https://example.com/robots.txt": { redirect: "https://www.example.com/robots.txt" },
      "https://www.example.com/robots.txt": "User-agent: *\nDisallow: /private",
      "https://example.com/careers": "<h1>Careers</h1>",
      "https://example.com/private": "<h1>Private</h1>",
    });
    expect(await permittedCareerRead(io, "https://example.com/careers", "text")).toMatchObject({ ok: true, text: "<h1>Careers</h1>" });
    expect(await permittedCareerRead(io, "https://example.com/private", "text")).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).not.toContain("https://example.com/private");
  });

  it("never follows a redirect to another site: the page is unread and the address is only reported", async () => {
    const { io, calls } = world({ "https://example.com/careers": { redirect: "https://jobs.other.example/example", status: 302 } });
    expect(await permittedCareerRead(io, "https://example.com/careers", "text")).toEqual({ ok: false, reason: "redirect_refused", status: 302, location: "https://jobs.other.example/example" });
    expect(calls.some(url => url.includes("other.example"))).toBe(false);
  });

  it(`stops after ${CAREER_READ_MAX_REDIRECTS} redirects, for a page and for robots.txt alike`, async () => {
    const hops = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`https://example.com/c${index}`, { redirect: `https://example.com/c${index + 1}` }]));
    const { io, calls } = world(hops);
    expect(await permittedCareerRead(io, "https://example.com/c0", "text")).toMatchObject({ ok: false, reason: "redirect_refused", location: `https://example.com/c${CAREER_READ_MAX_REDIRECTS + 1}` });
    expect(calls.filter(url => /\/c\d$/.test(url))).toHaveLength(CAREER_READ_MAX_REDIRECTS + 1);

    const loop = world({ "https://example.com/robots.txt": { redirect: "https://www.example.com/robots.txt" }, "https://www.example.com/robots.txt": { redirect: "https://example.com/robots.txt" } });
    expect(await permittedCareerRead(loop.io, "https://example.com/careers", "text")).toMatchObject({ ok: false, reason: "redirect_refused" });
    expect(loop.calls).toHaveLength(CAREER_READ_MAX_REDIRECTS + 1);
    expect(loop.calls).not.toContain("https://example.com/careers");
  });

  it("does not follow anything for a feed read", async () => {
    const { io, calls } = world({ "https://example.recruitee.com/api/offers/": { redirect: "https://example.recruitee.com/api/offers" } });
    expect(await permittedCareerRead(io, "https://example.recruitee.com/api/offers/", "json")).toMatchObject({ ok: false, reason: "redirect_refused" });
    expect(calls).toEqual(["https://example.recruitee.com/robots.txt", "https://example.recruitee.com/api/offers/"]);
  });

  it("lists the jobs on a careers page that sits behind a redirect, with links read from where it answered", async () => {
    resetDiscoveredJobsCache();
    const posting = { "@type": "JobPosting", title: "Engineer", url: "open/one", hiringOrganization: { name: "Example", sameAs: "https://example.com" } };
    const { io } = world({
      "https://example.com/careers": { redirect: "https://example.com/careers/" },
      "https://example.com/careers/": `<script type="application/ld+json">${JSON.stringify(posting)}</script>`,
    });
    const answer = await lookupDiscoveredCompanyJobs({ name: "Example", domain: "example.com" }, { io });
    // "open/one" is relative to /careers/, the page that answered, not to /careers.
    expect(answer).toMatchObject({ state: "listed", source: { provider: "schema", boardUrl: "https://example.com/careers/" }, jobs: [{ applyUrl: "https://example.com/careers/open/one" }] });
    resetDiscoveredJobsCache();
  });

  it("takes an official careers address that redirects to a permitted board as the company naming its board", async () => {
    resetDiscoveredJobsCache();
    const { io, calls } = world({
      "https://example.com/careers": { redirect: "https://example-hiring.recruitee.com/", status: 302 },
      "https://example-hiring.recruitee.com/api/offers/": JSON.stringify({ offers: [{ id: 1, title: "Engineer", careers_url: "https://example-hiring.recruitee.com/o/one", company_name: "Example Hiring" }] }),
    });
    expect(await lookupDiscoveredCompanyJobs({ name: "Example", domain: "example.com" }, { io })).toMatchObject({ state: "listed", total: 1, source: { provider: "recruitee", boardUrl: "https://example-hiring.recruitee.com" } });
    // The board is read through its own feed; the redirect's target page itself is never asked for.
    expect(calls).not.toContain("https://example-hiring.recruitee.com/");
    resetDiscoveredJobsCache();
  });
});

describe("the guarded fetcher reports a redirect's target for a page, never for a board feed", () => {
  const redirect = (location: string) => async () => new Response(null, { status: 301, headers: { location } });

  it("tells a page read where the redirect points, as an absolute https address", async () => {
    expect(await fetchGuardedText("https://razorpay.com/careers", { allowedHost: "razorpay.com", maxBytes: 1_000, fetchImpl: redirect("/careers/") }))
      .toEqual({ ok: false, reason: "redirect_refused", status: 301, location: "https://razorpay.com/careers/" });
    expect(await fetchGuardedText("https://razorpay.com/careers", { allowedHost: "razorpay.com", maxBytes: 1_000, fetchImpl: redirect("https://www.razorpay.com/careers") }))
      .toMatchObject({ location: "https://www.razorpay.com/careers" });
  });

  it("reports no target it would never ask for: plain http, credentials, a port, or none", async () => {
    for (const location of ["http://razorpay.com/careers/", "https://user:secret@razorpay.com/", "https://razorpay.com:8443/careers", "javascript:alert(1)", "https://" + "a".repeat(2_100) + ".example/"]) {
      expect(await fetchGuardedText("https://razorpay.com/careers", { allowedHost: "razorpay.com", maxBytes: 1_000, fetchImpl: redirect(location) }))
        .toEqual({ ok: false, reason: "redirect_refused", status: 301 });
    }
    const bare = async () => new Response(null, { status: 302 });
    expect(await fetchGuardedText("https://razorpay.com/careers", { allowedHost: "razorpay.com", maxBytes: 1_000, fetchImpl: bare })).toEqual({ ok: false, reason: "redirect_refused", status: 302 });
  });

  it("makes one request and never follows the redirect itself", async () => {
    const fetchImpl = vi.fn(redirect("https://razorpay.com/careers/"));
    await fetchGuardedText("https://razorpay.com/careers", { allowedHost: "razorpay.com", maxBytes: 1_000, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps a board feed's refused redirect exactly as it was, with no target", async () => {
    expect(await fetchGuardedJson("https://boards-api.greenhouse.io/v1/boards/acme/jobs", { allowedHost: "boards-api.greenhouse.io", fetchImpl: redirect("https://boards-api.greenhouse.io/elsewhere") }))
      .toEqual({ ok: false, reason: "redirect_refused", status: 301 });
  });
});

// D-1211/D-1253: a host whose own terms forbid automated reading, or whose pages challenge our client, is refused
// by the shared reader before any request — robots.txt included — and every same-site redirect hop is checked.
describe("D-1211 refused hosts are refused by the shared reader before any request", () => {
  type TextAnswer = Awaited<ReturnType<BoardIo["text"]>>;
  function recordingIo(answer: (url: string, host: string) => TextAnswer): { io: BoardIo; calls: string[] } {
    const calls: string[] = [];
    const io: BoardIo = {
      text: async (url, host) => { calls.push(url); return answer(url, host); },
      json: async (url, host) => { calls.push(url); return { ok: false as const, reason: "http_error" as const, status: 404 }; },
      leverPace: async () => undefined,
    };
    return { io, calls };
  }

  it.each([
    "https://hcltech.com/careers",
    "https://www.hcltech.com/careers",
    "https://wipro.com/careers",
    "https://careers.wipro.com/jobs/123",
    "https://jobs.sap.com/en/jobs/1",
  ])("refuses %s before any io call, robots.txt included", async url => {
    const { io, calls } = recordingIo(() => ({ ok: true, text: "", bytes: 0 }));
    expect(await permittedCareerRead(io, url, "text")).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).toEqual([]);
  });

  it("refuses a feed read for a refused host before any io call", async () => {
    const { io, calls } = recordingIo(() => ({ ok: true, text: "", bytes: 0 }));
    expect(await permittedCareerRead(io, "https://careers.wipro.com/api/offers/", "json")).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).toEqual([]);
  });

  it("does not follow a same-site redirect from an allowed host into a refused host", async () => {
    const { io, calls } = recordingIo(url => {
      if (url === "https://www.sap.com/robots.txt") return { ok: true, text: "", bytes: 0 };
      if (url === "https://www.sap.com/careers") return { ok: false, reason: "redirect_refused", status: 301, location: "https://jobs.sap.com/en/jobs/" };
      return { ok: false, reason: "http_error", status: 404 };
    });
    expect(await permittedCareerRead(io, "https://www.sap.com/careers", "text")).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).toEqual(["https://www.sap.com/robots.txt", "https://www.sap.com/careers"]);
  });

  it("does not follow a robots.txt same-site redirect into a refused host", async () => {
    const { io, calls } = recordingIo(url => {
      if (url === "https://www.sap.com/robots.txt") return { ok: false, reason: "redirect_refused", status: 301, location: "https://jobs.sap.com/robots.txt" };
      return { ok: true, text: "", bytes: 0 };
    });
    expect(await permittedCareerRead(io, "https://www.sap.com/careers", "text")).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).toEqual(["https://www.sap.com/robots.txt"]);
  });

  it("still reads an allowed host exactly as today", async () => {
    const { io, calls } = recordingIo(url => url.endsWith("/robots.txt") ? { ok: true, text: "", bytes: 0 } : { ok: true, text: "<h1>Careers</h1>", bytes: 16 });
    expect(await permittedCareerRead(io, "https://example.com/careers", "text")).toEqual({ ok: true, text: "<h1>Careers</h1>", bytes: 16 });
    expect(calls).toEqual(["https://example.com/robots.txt", "https://example.com/careers"]);
  });

  it("tells an observer which refused entry stopped a same-site redirect, without changing the answer", async () => {
    const seen: string[] = [];
    const { io, calls } = recordingIo(url => url === "https://www.sap.com/robots.txt" ? { ok: true, text: "", bytes: 0 } : { ok: false, reason: "redirect_refused", status: 301, location: "https://jobs.sap.com/en/jobs/" });
    expect(await permittedCareerRead(io, "https://www.sap.com/careers", "text", entry => seen.push(entry.host))).toEqual({ ok: false, reason: "refused_host" });
    expect(seen).toEqual(["jobs.sap.com"]);
    expect(calls).toEqual(["https://www.sap.com/robots.txt", "https://www.sap.com/careers"]);
  });
});
