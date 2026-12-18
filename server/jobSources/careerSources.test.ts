import { describe, expect, it } from "vitest";
import { parseWorkableBoard, parseBambooJobs, parseRipplingJobs, parseRecruiteeBoard } from "./careerJson";
import { parsePersonioBoard, parseTeamtailorBoard } from "./careerFeeds";
import { parseCareerPage } from "./careerPage";
import { robotsAllows } from "./careerRobots";

const id = "96501a74-e7b6-469d-8c69-6fdfd1c83bc0";

describe("permitted public JSON career feeds", () => {
  it("reads Workable's widget jobs and company evidence", () => {
    const board = parseWorkableBoard({ name: "Example", jobs: [{ shortcode: "ABCD", title: "Data Analyst", url: "https://apply.workable.com/j/ABCD", city: "Berlin", country: "Germany", telecommuting: true, published_on: "2026-11-20", department: "Data" }] });
    expect(board.name).toBe("Example");
    expect(board.jobs[0]).toMatchObject({ externalId: "ABCD", title: "Data Analyst", locations: ["Berlin, Germany"], workMode: "remote", publishedAt: "2026-11-20T00:00:00.000Z", department: "Data" });
  });
  it("reads BambooHR without inventing a date or missing location", () => {
    expect(parseBambooJobs({ meta: { totalCount: 1 }, result: [{ id: "12", jobOpeningName: "Engineer", departmentLabel: "Tech", location: null }] }, "https://example.bamboohr.com")[0]).toMatchObject({ externalId: "12", locations: [], publishedAt: null, applyUrl: "https://example.bamboohr.com/careers/12" });
    expect(() => parseBambooJobs({ meta: { totalCount: 2 }, result: [] }, "https://example.bamboohr.com")).toThrow();
  });
  it("reads Rippling's public board response", () => {
    expect(parseRipplingJobs([{ uuid: id, name: "Senior Engineer", url: `https://ats.rippling.com/example/jobs/${id}`, department: { label: "Engineering" }, workLocation: { label: "Remote" } }])[0]).toMatchObject({ title: "Senior Engineer", workMode: "remote", department: "Engineering", publishedAt: null });
  });
  it("reads Recruitee's public tenant endpoint only and excludes closed offers", () => {
    const offer = { id: 31, title: "Engineer", company_name: "Example", careers_url: "https://example.recruitee.com/o/engineer", remote: true, city: "Berlin", country: "Germany", status: "published", published_at: "2026-11-20T10:00:00Z" };
    expect(parseRecruiteeBoard({ offers: [offer, { ...offer, id: 32, status: "closed" }] })).toMatchObject({ name: "Example", jobs: [{ externalId: "31", workMode: "remote", locations: ["Berlin, Germany"] }] });
  });
  it.each([{}, { jobs: null }, { jobs: [{ title: "missing link" }] }])("rejects malformed Workable payload %#", payload => {
    expect(() => parseWorkableBoard(payload)).toThrow();
  });
});

describe("XML feeds", () => {
  it("reads the complete Personio feed and additional offices", () => {
    const result = parsePersonioBoard('<workzag-jobs><position><id>42</id><subcompany>Example</subcompany><name><![CDATA[Engineer & Developer]]></name><office>Berlin</office><additionalOffices><office>Munich</office></additionalOffices><department>Tech</department><createdAt>2026-11-20T10:00:00Z</createdAt></position></workzag-jobs>', "https://example.jobs.personio.de");
    expect(result.name).toBe("Example");
    expect(result.jobs[0]).toMatchObject({ title: "Engineer & Developer", locations: ["Berlin", "Munich"], applyUrl: "https://example.jobs.personio.de/job/42", department: "Tech" });
  });
  it("reads Teamtailor RSS with remote status and locations", () => {
    const result = parseTeamtailorBoard('<rss><channel><title>Example</title><item><guid>one</guid><title>Engineer</title><link>https://example.teamtailor.com/jobs/one</link><remoteStatus>hybrid</remoteStatus><tt:locations><tt:location><tt:city>Berlin</tt:city><tt:country>Germany</tt:country></tt:location></tt:locations><tt:department>Engineering</tt:department></item></channel></rss>');
    expect(result).toMatchObject({ name: "Example", jobs: [{ externalId: "one", workMode: "hybrid", locations: ["Berlin, Germany"] }] });
  });
  it.each(['<html>not a feed</html>', '<rss><channel>', '<!DOCTYPE rss [<!ENTITY a SYSTEM "file:///etc/passwd">]><rss/>'])('refuses malformed or entity-bearing XML %#', xml => {
    expect(() => parseTeamtailorBoard(xml)).toThrow();
  });
});

describe("official careers structured data", () => {
  it("reads JobPosting in an ItemList and drops expired and unproven postings", () => {
    const posting = { '@type': 'JobPosting', title: 'Engineer', url: '/jobs/one', hiringOrganization: { name: 'Example', sameAs: 'https://example.com' }, jobLocationType: 'TELECOMMUTE' };
    const page = `<script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: posting }, { ...posting, url: '/jobs/old', validThrough: '2020-01-01' }] }] })}</script>`;
    expect(parseCareerPage(page, 'https://example.com/careers', Date.parse('2026-12-01')).jobs).toMatchObject([{ title: 'Engineer', applyUrl: 'https://example.com/jobs/one', workMode: 'remote' }]);
  });
  it("reads JSON-LD closed by an end tag with whitespace or attributes, in any case", () => {
    const posting = JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', url: '/jobs/one', hiringOrganization: { name: 'Example' } });
    for (const end of ['</script >', '</SCRIPT\t\n bar>']) {
      const page = `<script type="application/ld+json">${posting}${end}<p>after</p>`;
      expect(parseCareerPage(page, 'https://example.com/careers', 0).jobs).toMatchObject([{ applyUrl: 'https://example.com/jobs/one' }]);
    }
  });
  it("does not turn arbitrary JSON or HTML into invented jobs", () => {
    expect(parseCareerPage('<script type="application/ld+json">{"@type":"Organization","name":"Example"}</script>', 'https://example.com/careers', 0).jobs).toEqual([]);
    expect(() => parseCareerPage('<script type="application/ld+json">{broken}</script>', 'https://example.com/careers', 0)).toThrow();
  });
});

describe("tenant robots rules", () => {
  it("honors the longest matching rule, wildcard, end anchor and specific user agent", () => {
    expect(robotsAllows('User-agent: *\nDisallow: /\nAllow: /careers', '/careers/jobs')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow: /*private*', '/careers/private-role')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /careers$','/careers/jobs')).toBe(true);
    expect(robotsAllows('User-agent: *\nAllow: /\nUser-agent: skipwait\nDisallow: /', '/jobs')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow:\nUser-agent: other\nDisallow: /', '/jobs')).toBe(true);
  });
});
