import{describe,expect,it}from"vitest";import{boardTokenMatches,directEmployerDomainFromTargetUrl,hostedEmployerCandidatesFromTargetUrl,hostedJobBoardIdentityFromTargetUrl,isHostedJobPlatform}from"./employerRouting";
describe("PSL employer routing",()=>{it.each([["https://careers.acme.co.uk/jobs/1","acme.co.uk"],["https://jobs.acme.com.au/x","acme.com.au"],["https://careers.acme.co.in/x","acme.co.in"],["https://jobs.acme.co.jp/x","acme.co.jp"],["https://careers.acme.com/x","acme.com"],["https://deep.jobs.careers.acme.co.uk/x","acme.co.uk"],["https://xn--bcher-kva.de/jobs","xn--bcher-kva.de"],["https://bücher.de/jobs","xn--bcher-kva.de"]])("resolves %s",(url,domain)=>expect(directEmployerDomainFromTargetUrl(url)).toBe(domain));it.each(["https://127.0.0.1/jobs","https://[::1]/jobs","http://localhost/jobs","not a url","ftp://acme.com/jobs","https://co.uk/jobs"])("fails closed for %s",url=>expect(directEmployerDomainFromTargetUrl(url)).toBeUndefined());it.each(["linkedin.com","jobs.linkedin.com","boards.greenhouse.io","acme.myworkdayjobs.com"])("keeps hosted ATS separate: %s",host=>expect(isHostedJobPlatform(host)).toBe(true));it("does not treat an unreviewed hosted listing as a direct employer",()=>expect(directEmployerDomainFromTargetUrl("https://boards.greenhouse.io/acme/jobs/1")).toBeUndefined())});
describe("ATS vendor hosts are never the employer (D-012)",()=>{
  const vendorJobs=["https://acme.keka.com/careers/jobdetails/123","https://acme.darwinbox.in/ms/candidate/careers/a1","https://acme.darwinbox.com/ms/candidate/careers/a1","https://acme.zohorecruit.com/jobs/Careers/1","https://acme.zohorecruit.in/jobs/Careers/1","https://jobs.zoho.com/portal/acme/careers","https://acme.taleo.net/careersection/2/jobdetail.ftl?job=1","https://career4.successfactors.com/career?company=acme","https://career2.sapsf.eu/career?company=acme","https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1","https://acme.wd3.myworkdaysite.com/recruiting/acme/x/job/1","https://acme.freshteam.com/jobs/1"];
  it.each(vendorJobs)("does not route %s to the vendor",url=>{expect(directEmployerDomainFromTargetUrl(url)).toBeUndefined();expect(isHostedJobPlatform(new URL(url).hostname)).toBe(true)});
  it.each([["https://acme.keka.com/careers/jobdetails/123","acme"],["https://acme.darwinbox.in/ms/candidate/careers/a1","acme"],["https://acme.zohorecruit.com/jobs/Careers/1","acme"],["https://acme.taleo.net/careersection/2/jobdetail.ftl?job=1","acme"],["https://acme.wd3.myworkdaysite.com/recruiting/acme/x/job/1","acme"],["https://acme.freshteam.com/jobs/1","acme"]])("offers the tenant handle of %s as an exact-match candidate",(url,handle)=>expect(hostedEmployerCandidatesFromTargetUrl(url)).toContain(handle));
  // Trade-off: a vendor's own careers page on its bare domain (keka.com/careers) is treated as hosted too, so it resolves through page evidence instead of routing to the vendor directly.
  it("treats the vendor's bare domain as hosted, without a tenant handle",()=>{expect(directEmployerDomainFromTargetUrl("https://keka.com/careers")).toBeUndefined();expect(hostedEmployerCandidatesFromTargetUrl("https://keka.com/careers")).toEqual([])});
  it("keeps zoho.com itself a direct employer domain",()=>expect(directEmployerDomainFromTargetUrl("https://www.zoho.com/careers/jobdetails/1")).toBe("zoho.com"));
  it.each(["https://unknown.jobs.personio.de/job/1", "https://unknown.jobs.personio.com/job/1"])("never routes a Personio tenant to the vendor: %s", url => {
    expect(directEmployerDomainFromTargetUrl(url)).toBeUndefined();
    expect(isHostedJobPlatform(new URL(url).hostname)).toBe(true);
  });
  it("keeps Personio's own company domain direct", () => expect(directEmployerDomainFromTargetUrl("https://personio.com/careers")).toBe("personio.com"));
});

describe("exact supported job-board identities", () => {
  it.each([
    ["https://jobs.ashbyhq.com/openai/7200090e-a3fe-49f4-8e02-f2df58d46d1a/application", "ashby", "openai"],
    ["https://api.ashbyhq.com/posting-api/job-board/Open.AI", "ashby", "Open.AI"],
    ["https://job-boards.greenhouse.io/Stripe/jobs/1", "greenhouse", "Stripe"],
    ["https://boards.greenhouse.io/embed/job_app?for=stripe&token=1", "greenhouse", "stripe"],
    ["https://boards-api.greenhouse.io/v1/boards/stripe/jobs/1", "greenhouse", "stripe"],
    ["https://jobs.lever.co/palantir/1/apply", "lever", "palantir"],
    ["https://jobs.eu.lever.co/Acme.Labs/1", "lever", "Acme.Labs"],
    ["https://apply.workable.com/Acme/j/1", "workable", "Acme"],
    ["https://acme.workable.com/jobs/1", "workable", "acme"],
    ["https://acme.jobs.personio.de/job/1", "personio", "acme"],
    ["https://acme.jobs.personio.com/job/1", "personio", "acme"],
    ["https://acme.teamtailor.com/jobs/1", "teamtailor", "acme"],
    ["https://acme.recruitee.com/o/engineer", "recruitee", "acme"],
    // JOBS-smartrecruiters (D-1095, owner, 22 Dec 2026): SmartRecruiters is a catalog provider now, so its
    // public posting page is a supported identity rather than an unsupported one. This assertion moved from
    // the refusal list above; the refusal list keeps every malformed and custom-domain case unchanged.
    ["https://jobs.smartrecruiters.com/Acme/1", "smartrecruiters", "Acme"],
  ])("extracts the supported identity of %s", (url, provider, boardToken) => {
    expect(hostedJobBoardIdentityFromTargetUrl(url)).toEqual({ provider, boardToken });
  });

  it.each([
    "https://jobs.ashbyhq.com.evil.test/openai/1", "https://eviljobs.ashbyhq.com/openai/1",
    "https://openai.jobs.ashbyhq.com/openai/1", "https://jobs.ashbyhq.com@evil.test/openai/1",
    "https://user:password@jobs.ashbyhq.com/openai/1", "ftp://jobs.ashbyhq.com/openai/1",
    "https://jobs.ashbyhq.com:8443/openai/1", "https://jobs.ashbyhq.com/%6fpenai/1",
    "https://jobs.ashbyhq.com/openai%2Fforeign/1", "https://jobs.ashbyhq.com/openai/%ZZ",
    "https://jobs.ashbyhq.com/openai/../foreign/1", "https://jobs.ashbyhq.com/openai\\foreign/1",
    "https://jobs.ashbyhq.com//openai/1", "https://apply.workable.com/j/123",
    "https://acme.jobs.personio.de.evil.test/job/1", "https://foreign.acme.teamtailor.com/jobs/1",
    "https://landing.recruitee.com/o/1", "https://acme.recruiteecdn.com/1",
    "https://careers.acme.com/jobs/1", "https://acme.bamboohr.com/careers/1",
    "not a url",
  ])("refuses a malformed, custom-domain or unsupported identity: %s", url => {
    expect(hostedJobBoardIdentityFromTargetUrl(url)).toBeUndefined();
  });
});

describe("board token case (job-link preview)",()=>{
  it("matches a copied link's display capitalisation to the stored board token",()=>{
    expect(boardTokenMatches("elevenlabs","ElevenLabs")).toBe(true);
    expect(boardTokenMatches("paytm","paytm")).toBe(true);
  });
  it("keeps every other difference exact",()=>{
    expect(boardTokenMatches("elevenlabs","elevenlabs-io")).toBe(false);
    expect(boardTokenMatches("acme","acme2")).toBe(false);
    expect(boardTokenMatches("acme","")).toBe(false);
  });
  it("reads the board token from an Ashby link that keeps the org's capitalisation",()=>{
    expect(hostedJobBoardIdentityFromTargetUrl("https://jobs.ashbyhq.com/ElevenLabs/6b5a902d-49ea-4fa9-ab67-d6e88c361695/application")).toEqual({provider:"ashby",boardToken:"ElevenLabs"});
  });
});
