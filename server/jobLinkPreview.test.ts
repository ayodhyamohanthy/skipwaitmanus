import express from"express";import request from"supertest";import{beforeEach,describe,expect,it,vi}from"vitest";import{registerJobLinkPreviewRoutes}from"./jobLinkPreviewRoutes";import{fetchPublicJobLink,isPublicAddress,looksLikeJobsIndexUrl,previewJobLink,resetJobLinkPreviewCache}from"./jobLinkPreview";import{verifiedEmployerDomainFromCandidates}from"./employerRouting";

const undiciMock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("undici", async importOriginal => ({ ...await importOriginal<typeof import("undici")>(), fetch: undiciMock.fetch }));
const dnsMock = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: dnsMock.lookup }));
describe("job-link preview",()=>{it.each(["127.0.0.1","10.0.0.1","169.254.1.1","::1","fc00::1","::ffff:127.0.0.1","::ffff:10.0.0.1","::ffff:169.254.169.254","::ffff:100.64.0.1","64:ff9b::7f00:1","[::1]","[fd00::1]"])("blocks %s",a=>expect(isPublicAddress(a)).toBe(false));it.each(["93.184.216.34","2606:2800:220:1:248:1893:25c8:1946"])("still allows public %s",a=>expect(isPublicAddress(a)).toBe(true));it("shares final resolver and does not mutate",async()=>{const resolve=vi.fn(async()=>"acme.com"),mutate=vi.fn();const app=express();registerJobLinkPreviewRoutes(app,{resolveEmployerDomainFromTargetUrl:resolve,preview:async(url,r)=>({canonicalUrl:url,status:"fresh",employerConfidence:"direct-domain",companyDomain:await r(url),reason:"ok",recoveryAction:"continue"})});const response=await request(app).post("/api/job-link/preview").send({url:"https://careers.acme.com/jobs/1"});expect(response.body.companyDomain).toBe("acme.com");expect(resolve).toHaveBeenCalledOnce();expect(mutate).not.toHaveBeenCalled();expect(response.headers["cache-control"]).toBe("public, max-age=120");expect(Object.keys(response.body).sort()).toEqual(["canonicalUrl","companyDomain","employerConfidence","reason","recoveryAction","status"].sort())});it("fails prefix evidence closed",()=>{for(const [c,d]of[["meta","metaverse.com"],["check","checkout.com"],["stripe","stripetest.com"]])expect(verifiedEmployerDomainFromCandidates([c],[d])).toBeUndefined();expect(verifiedEmployerDomainFromCandidates(["acme"],["acme.com","acme.io"])).toBeUndefined()});it("marks unresolved as ambiguous before resume",async()=>{const result=await previewJobLink("https://jobs.lever.co/meta/1",async()=>undefined);expect(result.employerConfidence).toMatch(/ambiguous|unreachable/);expect(result.recoveryAction).toMatch(/Confirm|Check/)})});

describe("preview coalescing",()=>{it("shares fetch and resolver work for identical public URLs",async()=>{const {resetJobLinkPreviewCache}=await import("./jobLinkPreview");resetJobLinkPreviewCache();let release!:()=>void;const gate=new Promise<void>(r=>release=r);const fetcher=vi.fn(async()=>{await gate;return{canonicalUrl:"https://careers.coalesce.test/1",body:""}});const resolve=vi.fn(async()=>"coalesce.test");const a=previewJobLink("https://careers.coalesce.test/1",resolve,fetcher);const b=previewJobLink("https://careers.coalesce.test/1",resolve,fetcher);release();await Promise.all([a,b]);expect(fetcher).toHaveBeenCalledOnce();expect(resolve).toHaveBeenCalledOnce()});it("removes rejected promises so a retry can run",async()=>{const {resetJobLinkPreviewCache}=await import("./jobLinkPreview");resetJobLinkPreviewCache();const resolve=vi.fn(async()=>{throw Error("resolver")});const fetcher=vi.fn(async()=>{throw Error("network")});await previewJobLink("https://careers.retry.test/1",resolve,fetcher);resetJobLinkPreviewCache();await previewJobLink("https://careers.retry.test/1",resolve,fetcher);expect(fetcher).toHaveBeenCalledTimes(2)});it("uses only a normalized public URL as its cache key and public fields as values",async()=>{const {resetJobLinkPreviewCache}=await import("./jobLinkPreview");resetJobLinkPreviewCache();const result=await previewJobLink("https://careers.public.test/1#private-token",async()=>"public.test",async()=>({canonicalUrl:"https://careers.public.test/1",body:""}));expect(result.canonicalUrl).toBe("https://careers.public.test/1");expect(JSON.stringify(result)).not.toMatch(/token|user|auth/i)})});


describe("reachable employer evidence",()=>{
 it("does not trust a hostname-derived employer when DNS/page fetch fails",async()=>{const result=await previewJobLink("https://careers.no-such-company-zzz987.com/jobs/12345",async()=>"no-such-company-zzz987.com",async()=>{throw Error("dns")});expect(result).toMatchObject({status:"unreachable",employerConfidence:"unreachable"});expect(result.companyDomain).toBeUndefined()});
 it("treats a safely reached oversized direct careers page as reachable without parsing its body",async()=>{const result=await previewJobLink("https://careers.google.com",async()=>"google.com",async url=>({canonicalUrl:"https://www.google.com/about/careers/applications/",body:""}));expect(result).toMatchObject({status:"fresh",companyDomain:"google.com"})});
 it("allows public Greenhouse company boards through the pinned fetcher policy",async()=>{const source=await import("node:fs").then(fs=>fs.readFileSync(new URL("./jobLinkPreview.ts",import.meta.url),"utf8"));expect(source).toContain('url.hostname==="boards.greenhouse.io"');expect(source).toContain('url.hostname==="job-boards.greenhouse.io"')});
 it("resolves a reachable Greenhouse board when employer evidence is returned",async()=>{const result=await previewJobLink("https://boards.greenhouse.io/stripe/jobs/4567",async()=>"stripe.com",async()=>({canonicalUrl:"https://stripe.com/jobs/search",body:"Stripe jobs"}));expect(result).toMatchObject({status:"fresh",companyDomain:"stripe.com"})});
});

describe("bounded public job-link fetch options",()=>{
 it("keeps the 512 KB / 5 s link-preview defaults for callers that pass no options",async()=>{const {PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_TIMEOUT_MS,PUBLIC_JOB_LINK_MAX_BYTES_CAP,PUBLIC_JOB_LINK_TIMEOUT_MS_CAP,boundedPublicJobLinkOption}=await import("./jobLinkPreview");expect(PUBLIC_JOB_LINK_MAX_BYTES).toBe(512_000);expect(PUBLIC_JOB_LINK_TIMEOUT_MS).toBe(5_000);expect(boundedPublicJobLinkOption(undefined,PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_MAX_BYTES_CAP)).toBe(512_000);expect(boundedPublicJobLinkOption(Number.NaN,PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_MAX_BYTES_CAP)).toBe(512_000);expect(boundedPublicJobLinkOption(undefined,PUBLIC_JOB_LINK_TIMEOUT_MS,PUBLIC_JOB_LINK_TIMEOUT_MS_CAP)).toBe(5_000)});
 it("lets Skippy's whole-page reader ask for 2 MB / 10 s and clamps larger or tiny asks",async()=>{const {PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_TIMEOUT_MS,PUBLIC_JOB_LINK_MAX_BYTES_CAP,PUBLIC_JOB_LINK_TIMEOUT_MS_CAP,boundedPublicJobLinkOption}=await import("./jobLinkPreview");expect(boundedPublicJobLinkOption(2_000_000,PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_MAX_BYTES_CAP)).toBe(2_000_000);expect(boundedPublicJobLinkOption(10_000,PUBLIC_JOB_LINK_TIMEOUT_MS,PUBLIC_JOB_LINK_TIMEOUT_MS_CAP)).toBe(10_000);expect(boundedPublicJobLinkOption(9_000_000,PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_MAX_BYTES_CAP)).toBe(2_000_000);expect(boundedPublicJobLinkOption(99_000,PUBLIC_JOB_LINK_TIMEOUT_MS,PUBLIC_JOB_LINK_TIMEOUT_MS_CAP)).toBe(15_000);expect(boundedPublicJobLinkOption(0,PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_MAX_BYTES_CAP)).toBe(1)});

 it("SEARCH-own-job-page-link (D-866): answers a SkipWait job page URL from the catalog, never skipwait.me",async()=>{const preview=vi.fn(async(url:string)=>({canonicalUrl:url,status:"fresh" as const,employerConfidence:"direct-domain" as const,companyDomain:"skipwait.me",reason:"Company identified from the job link.",recoveryAction:"Continue to your resume."}));const lookup=vi.fn(async(id:number)=>id===491182?{companyDomain:"stripe.com",companyName:"Stripe",roleTitle:"Head of Specialist Solutions Architecture, Revenue Suite (Billing)",closed:false}:null);const app=express();registerJobLinkPreviewRoutes(app,{resolveEmployerDomainFromTargetUrl:async()=>"skipwait.me",preview,lookupCatalogJobById:lookup});const response=await request(app).post("/api/job-link/preview").send({url:"https://skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing"});expect(response.status).toBe(200);expect(response.body).toMatchObject({companyDomain:"stripe.com",companyName:"Stripe",roleTitle:"Head of Specialist Solutions Architecture, Revenue Suite (Billing)",employerConfidence:"verified",status:"fresh",fetched:false,catalogListed:true});expect(preview).not.toHaveBeenCalled();expect(lookup).toHaveBeenCalledWith(491182)});
 it("SEARCH-own-job-page-link (D-866): a closed or unknown SkipWait job page URL answers honestly, never skipwait.me",async()=>{const preview=vi.fn(async(url:string)=>({canonicalUrl:url,status:"fresh" as const,employerConfidence:"direct-domain" as const,companyDomain:"skipwait.me",reason:"Company identified from the job link.",recoveryAction:"Continue to your resume."}));const lookup=vi.fn(async(id:number)=>id===491182?{companyDomain:"stripe.com",companyName:"Stripe",roleTitle:"Head of Specialist Solutions Architecture, Revenue Suite (Billing)",closed:true}:null);const app=express();registerJobLinkPreviewRoutes(app,{resolveEmployerDomainFromTargetUrl:async()=>"skipwait.me",preview,lookupCatalogJobById:lookup});const closed=await request(app).post("/api/job-link/preview").send({url:"https://skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing"});expect(closed.body).toMatchObject({companyDomain:"stripe.com",companyName:"Stripe",status:"unreachable",employerConfidence:"verified",catalogListed:true,reason:"This role is no longer listed."});const unknown=await request(app).post("/api/job-link/preview").send({url:"https://skipwait.me/jobs/999999-missing-role"});expect(unknown.body).toMatchObject({status:"unreachable",employerConfidence:"unreachable",fetched:false});expect(unknown.body.companyDomain).toBeUndefined();expect(preview).not.toHaveBeenCalled()});
});

describe("job-link preview funnel visit counter (D-937)", () => {
  const preview = async (url: string) => ({ canonicalUrl: url, status: "fresh" as const, employerConfidence: "direct-domain" as const, companyDomain: "acme.com", reason: "ok", recoveryAction: "continue" });
  const makeApp = async (recordFunnelVisit: (step: string, source: string, device: string) => void | Promise<unknown>) => {
    vi.resetModules();
    const { registerJobLinkPreviewRoutes: register } = await import("./jobLinkPreviewRoutes");
    const app = express();
    register(app, { resolveEmployerDomainFromTargetUrl: async () => "acme.com", preview, recordFunnelVisit });
    return app;
  };
  const validBody = { url: "https://careers.acme.com/jobs/1", source: "search", step: "landing_link_valid" };

  it("counts one valid preview with the closed labels and the device derived from the User-Agent", async () => {
    const record = vi.fn();
    const app = await makeApp(record);
    const response = await request(app).post("/api/job-link/preview").set("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148").send(validBody);
    expect(response.status).toBe(200);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("landing_link_valid", "search", "mobile");
    expect(Object.keys(response.body).sort()).toEqual(["canonicalUrl", "companyDomain", "employerConfidence", "reason", "recoveryAction", "status"].sort());
    expect(JSON.stringify(response.body)).not.toMatch(/source|step|device|userAgent|referrer/i);
  });

  it("never infers the source from the request Referer", async () => {
    const record = vi.fn();
    const app = await makeApp(record);
    const response = await request(app).post("/api/job-link/preview").set("Referer", "https://www.google.com/search?q=jobs").set("User-Agent", "Mozilla/5.0 (Macintosh)").send({ url: validBody.url, step: "landing_link_valid" });
    expect(response.status).toBe(200);
    expect(record).not.toHaveBeenCalled();
  });

  it("never counts the non-visit counter steps a caller sends on the preview route", async () => {
    for (const step of ["search_executed", "ask_drawer_opened", "ask_drafted_from_search", "demand_saved"]) {
      const record = vi.fn();
      const app = await makeApp(record);
      const response = await request(app).post("/api/job-link/preview").send({ url: validBody.url, source: "search", step });
      expect(response.status).toBe(200);
      expect(record).not.toHaveBeenCalled();
    }
  });

  it("still counts both visit steps with the closed source label and derived device", async () => {
    for (const step of ["landing_link_valid", "ask_link_valid"]) {
      const record = vi.fn();
      const app = await makeApp(record);
      const response = await request(app).post("/api/job-link/preview").set("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148").send({ url: validBody.url, source: "search", step });
      expect(response.status).toBe(200);
      expect(record).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenCalledWith(step, "search", "mobile");
    }
  });

  it("does not count an invalid link, a missing or invalid label, a bot or an oversized body", async () => {
    const record = vi.fn();
    const app = await makeApp(record);
    expect((await request(app).post("/api/job-link/preview").send({ url: "not-a-url", source: "search", step: "landing_link_valid" })).status).toBe(400);
    expect((await request(app).post("/api/job-link/preview").send({ url: validBody.url, source: "search" })).status).toBe(200);
    expect((await request(app).post("/api/job-link/preview").send({ url: validBody.url, source: "carrier_pigeon", step: "landing_link_valid" })).status).toBe(200);
    expect((await request(app).post("/api/job-link/preview").send({ url: validBody.url, source: "search", step: "visit" })).status).toBe(200);
    expect((await request(app).post("/api/job-link/preview").set("User-Agent", "Googlebot/2.1 (+http://www.google.com/bot.html)").send(validBody)).status).toBe(200);
    expect((await request(app).post("/api/job-link/preview").send({ ...validBody, pad: "x".repeat(9000) })).status).toBe(413);
    expect(record).not.toHaveBeenCalled();
  });

  it("does not count a rate-limited request", async () => {
    const record = vi.fn();
    const app = await makeApp(record);
    for (let i = 0; i < 12; i += 1) expect((await request(app).post("/api/job-link/preview").send(validBody)).status).toBe(200);
    expect(record).toHaveBeenCalledTimes(12);
    expect((await request(app).post("/api/job-link/preview").send(validBody)).status).toBe(429);
    expect(record).toHaveBeenCalledTimes(12);
  });

  it("never fails the preview when the counter throws or rejects", async () => {
    const throwing = await makeApp(() => { throw new Error("counter down"); });
    expect((await request(throwing).post("/api/job-link/preview").send(validBody)).status).toBe(200);
    const rejecting = await makeApp(async () => { throw new Error("counter down"); });
    expect((await request(rejecting).post("/api/job-link/preview").send(validBody)).status).toBe(200);
  });
});

// EXTENSION-jobs-list (owner, Dec 24 2026): his careers.atherenergy.com/jobs click answered "We could not reach this
// job link", which blames a link that opens fine. A bare jobs index is named as one; a posting never is.
describe("a jobs list is not a broken link", () => {
  it.each([
    "https://careers.atherenergy.com/jobs",
    "https://careers.atherenergy.com/jobs/",
    "https://boards.greenhouse.io/stripe",
    "https://www.linkedin.com/jobs",
    "https://acme.com/careers",
  ])("reads %s as a jobs index", url => expect(looksLikeJobsIndexUrl(url)).toBe(true));

  it("never calls a bare host a jobs list, because a home page is not a list", () => {
    expect(looksLikeJobsIndexUrl("https://jobs.lever.co")).toBe(false);
    expect(looksLikeJobsIndexUrl("https://acme.com")).toBe(false);
  });

  it.each([
    "https://careers.atherenergy.com/jobs/12345",
    "https://boards.greenhouse.io/stripe/jobs/4567",
    "https://www.linkedin.com/jobs/view/4446365088",
    "https://acme.com/careers/senior-product-designer",
    "https://jobs.lever.co/stripe/1a2b3c4d-1111-2222-3333-444455556666",
  ])("still reads %s as one posting", url => expect(looksLikeJobsIndexUrl(url)).toBe(false));

  it("names the list instead of blaming the link, and keeps the seeker's next step", async () => {
    const result = await previewJobLink("https://careers.atherenergy.com/jobs", async () => undefined, async () => { throw Error("blocked"); });
    expect(result.reason).toBe("This link is a jobs list, not one job posting.");
    expect(result.recoveryAction).toBe("Open the role you want, then paste its link.");
  });

  it("keeps the honest reach failure for a posting link that cannot be reached", async () => {
    const result = await previewJobLink("https://careers.no-such-company-zzz987.com/jobs/12345", async () => undefined, async () => { throw Error("dns"); });
    expect(result.reason).toBe("We could not reach this job link.");
    expect(result.recoveryAction).toBe("Check the link and try again.");
  });

  it("answers a jobs index on a recognised employer's own domain as a jobs list, not a posting", async () => {
    resetJobLinkPreviewCache();
    const result = await previewJobLink("https://stripe.com/jobs", async () => "stripe.com", async () => ({ canonicalUrl: "https://stripe.com/jobs", body: "<!doctype html><html><head><title>Stripe careers</title></head><body>Open roles</body></html>" }));
    expect(result.reason).toBe("This link is a jobs list, not one job posting.");
    expect(result.recoveryAction).toBe("Open the role you want, then paste its link.");
    expect(result.employerConfidence).not.toMatch(/verified|direct-domain/);
    expect(result.companyDomain).toBeUndefined();
    expect(result.companyName).toBeUndefined();
  });

  it("answers a recognised job board root as a jobs list, not a verified posting", async () => {
    resetJobLinkPreviewCache();
    const result = await previewJobLink("https://boards.greenhouse.io/stripe", async () => ({ domain: "stripe.com", evidence: "verified-job-source", companyName: "Stripe" }), async () => ({ canonicalUrl: "https://boards.greenhouse.io/stripe", body: "Stripe jobs" }));
    expect(result.reason).toBe("This link is a jobs list, not one job posting.");
    expect(result.recoveryAction).toBe("Open the role you want, then paste its link.");
    expect(result.employerConfidence).not.toMatch(/verified|direct-domain/);
    expect(result.companyDomain).toBeUndefined();
    expect(result.companyName).toBeUndefined();
  });

  it("keeps posting URLs on the same employers as postings", async () => {
    resetJobLinkPreviewCache();
    const page = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Engineering Manager" })}</script></head><body></body></html>`;
    const stripe = await previewJobLink("https://stripe.com/jobs/search?gh_jid=8509491", async () => "stripe.com", async () => ({ canonicalUrl: "https://stripe.com/jobs/search?gh_jid=8509491", body: page }));
    expect(stripe).toMatchObject({ status: "fresh", employerConfidence: "direct-domain", companyDomain: "stripe.com", roleTitle: "Engineering Manager" });
    const greenhouse = await previewJobLink("https://boards.greenhouse.io/stripe/jobs/4567", async () => ({ domain: "stripe.com", evidence: "verified-job-source", companyName: "Stripe" }), async () => ({ canonicalUrl: "https://boards.greenhouse.io/stripe/jobs/4567", body: "Stripe jobs" }));
    expect(greenhouse).toMatchObject({ status: "fresh", employerConfidence: "verified", companyDomain: "stripe.com", companyName: "Stripe" });
  });
});

describe("permitted job-board redirects in the public fetch (ASK-preview-permitted-board-redirect)", () => {
  const PUBLIC_ANSWERS = [{ address: "93.184.216.34", family: 4 }];
  const headersOf = (values: Record<string, string>) => ({ get: (name: string) => values[name.toLowerCase()] ?? null });
  const redirectTo = (status: number, location: string) => ({ ok: false, status, headers: headersOf({ location }), body: { cancel: async () => {} } });
  const htmlPage = (html: string) => {
    const bytes = new TextEncoder().encode(html);
    return {
      ok: true, status: 200, headers: headersOf({ "content-length": String(bytes.byteLength) }),
      body: { getReader: () => { let sent = false; return { read: async () => sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes }), cancel: async () => {} }; }, cancel: async () => {} },
    };
  };
  const jobPostingPage = (title: string) => `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title })}</script></head><body></body></html>`;
  const requestedUrls = () => undiciMock.fetch.mock.calls.map(call => String(call[0]));

  beforeEach(() => {
    vi.resetAllMocks();
    dnsMock.lookup.mockResolvedValue(PUBLIC_ANSWERS);
    undiciMock.fetch.mockImplementation(async (url: URL) => { throw new Error(`unexpected fetch ${String(url)}`); });
    resetJobLinkPreviewCache();
  });

  it("follows a company link's redirect onto a permitted Recruitee board and answers fresh with the role title", async () => {
    undiciMock.fetch.mockImplementation(async (url: URL) => {
      const host = new URL(String(url)).hostname;
      if (host === "transperfect.com") return redirectTo(301, "https://www.transperfect.com/o/software-engineer-3");
      if (host === "www.transperfect.com") return redirectTo(301, "https://transperfect.recruitee.com/o/software-engineer-3");
      if (host === "transperfect.recruitee.com") return htmlPage(jobPostingPage("Software Engineer"));
      throw new Error(`unexpected fetch ${host}`);
    });

    const result = await previewJobLink("https://transperfect.com/o/software-engineer-3", async () => "transperfect.com");

    expect(result).toMatchObject({ status: "fresh", employerConfidence: "direct-domain", companyDomain: "transperfect.com", roleTitle: "Software Engineer", fetched: true });
    expect(requestedUrls()).toEqual([
      "https://transperfect.com/o/software-engineer-3",
      "https://www.transperfect.com/o/software-engineer-3",
      "https://transperfect.recruitee.com/o/software-engineer-3",
    ]);
  });

  it("follows a redirect onto a permitted Teamtailor board and keeps the employer domain", async () => {
    undiciMock.fetch.mockImplementation(async (url: URL) => {
      const host = new URL(String(url)).hostname;
      if (host === "careers.acme.com") return redirectTo(302, "https://acme.teamtailor.com/jobs/1");
      if (host === "acme.teamtailor.com") return htmlPage(jobPostingPage("Product Designer"));
      throw new Error(`unexpected fetch ${host}`);
    });

    const result = await previewJobLink("https://careers.acme.com/jobs/1", async () => "acme.com");

    expect(result).toMatchObject({ status: "fresh", companyDomain: "acme.com", roleTitle: "Product Designer", fetched: true });
    expect(requestedUrls()).toEqual(["https://careers.acme.com/jobs/1", "https://acme.teamtailor.com/jobs/1"]);
  });

  it.each([
    ["Workday", "https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1"],
    ["LinkedIn", "https://www.linkedin.com/jobs/view/1234567890"],
    ["Indeed", "https://www.indeed.com/viewjob?jk=abc123"],
    ["SmartRecruiters", "https://jobs.smartrecruiters.com/Acme/7440001"],
  ])("keeps a redirect to a forbidden %s host blocked and never fetches it", async (_name, forbidden) => {
    undiciMock.fetch.mockImplementation(async () => redirectTo(302, forbidden));
    await expect(fetchPublicJobLink("https://careers.acme.com/jobs/1")).rejects.toThrow("hosted_redirect_blocked");
    expect(requestedUrls()).toEqual(["https://careers.acme.com/jobs/1"]);
  });

  it("keeps a top-level forbidden host blocked before any fetch", async () => {
    await expect(fetchPublicJobLink("https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1")).rejects.toThrow("hosted_redirect_blocked");
    expect(undiciMock.fetch).not.toHaveBeenCalled();
  });

  it("still bounds a redirect chain at 8 hops", async () => {
    undiciMock.fetch.mockImplementation(async () => redirectTo(302, "https://careers.acme.com/next"));
    await expect(fetchPublicJobLink("https://careers.acme.com/jobs/1")).rejects.toThrow("redirect_limit");
    expect(undiciMock.fetch).toHaveBeenCalledTimes(8);
  });

  it("still refuses a redirect to a private or metadata destination without fetching it", async () => {
    dnsMock.lookup.mockImplementation(async (host: string) => host === "169.254.169.254" ? [{ address: "169.254.169.254", family: 4 }] : PUBLIC_ANSWERS);
    undiciMock.fetch.mockImplementation(async () => redirectTo(302, "http://169.254.169.254/latest/meta-data"));
    await expect(fetchPublicJobLink("https://careers.acme.com/jobs/1")).rejects.toThrow("unsafe_destination");
    expect(requestedUrls()).toEqual(["https://careers.acme.com/jobs/1"]);
  });
});
