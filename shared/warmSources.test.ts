import { describe, expect, it } from "vitest";
import type { PublicCompany } from "./companies";
import { matchWarmConnections, type WarmConnection } from "./warmPathFinder";
import {
  WARM_SOURCES_ENABLED, WARM_SOURCE_IDS, WARM_SOURCE_LABELS, mergeWarmSourceMatches, normalizeWarmProfileUrl,
  parsePeopleListCsv, warmSourceLabel,
} from "./warmSources";

const company = (slug: string, name: string, domains: string[]): PublicCompany => ({
  slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "", location: "", functions: [], blurb: "", domains,
});
const CEDAR = company("cedar-labs", "Cedar Labs", ["cedarlabs.io"]);
const NORTHWIND = company("northwind", "Northwind Traders", ["northwind.dev"]);
const KESTREL = company("kestrel-pay", "Kestrel Pay", ["kestrelpay.com"]);
const COMPANIES = [CEDAR, NORTHWIND, KESTREL];

const connection = (firstName: string, lastName: string, employer: string, profileUrl = ""): WarmConnection => ({
  firstName, lastName, company: employer, profileUrl, email: "", position: "", connectedOn: "",
});

describe("WARM_SOURCES_ENABLED and labels", () => {
  it("is released and names each source by the list the seeker chose, never a relationship", () => {
    expect(WARM_SOURCES_ENABLED).toBe(true);
    expect(WARM_SOURCE_IDS).toEqual(["linkedin", "college", "past_employer"]);
    expect(WARM_SOURCE_LABELS).toEqual({
      linkedin: "LinkedIn connection",
      college: "College list",
      past_employer: "Past-employer list",
    });
    for (const label of Object.values(WARM_SOURCE_LABELS)) expect(label).not.toMatch(/verified|alum|classmate|colleague/i);
    expect(warmSourceLabel("college")).toBe("College list");
  });
});

describe("parsePeopleListCsv", () => {
  it("parses a college list with localized headers and optional fields", () => {
    const csv = [
      "Entreprise,Prénom,Nom,Poste,URL,Adresse e-mail",
      "Cedar Labs,Ada,Lovelace,Staff Engineer,https://www.linkedin.com/in/ada-example,ada@example.org",
      "Northwind Traders,Alan,Turing,Analyst,,alan@example.org",
    ].join("\r\n");
    const result = parsePeopleListCsv(csv, "college");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe("college");
    expect(result.totalRows).toBe(2);
    expect(result.missingCompanyRows).toBe(0);
    expect(result.contacts).toEqual([
      { source: "college", firstName: "Ada", lastName: "Lovelace", company: "Cedar Labs", position: "Staff Engineer", profileUrl: "https://www.linkedin.com/in/ada-example", email: "ada@example.org", connectedOn: "" },
      { source: "college", firstName: "Alan", lastName: "Turing", company: "Northwind Traders", position: "Analyst", profileUrl: "", email: "alan@example.org", connectedOn: "" },
    ]);
  });

  it("accepts a single Name column and a First Name + Last Name pair", () => {
    const single = parsePeopleListCsv("Name,Company\nGrace Hopper,Kestrel Pay\n", "past_employer");
    expect(single.ok).toBe(true);
    if (single.ok) expect(single.contacts[0]).toMatchObject({ source: "past_employer", firstName: "Grace Hopper", lastName: "", company: "Kestrel Pay" });

    const pair = parsePeopleListCsv("First Name,Last Name,Company\nGrace,Hopper,Kestrel Pay\n", "college");
    expect(pair.ok).toBe(true);
    if (pair.ok) expect(pair.contacts[0]).toMatchObject({ firstName: "Grace", lastName: "Hopper", company: "Kestrel Pay" });
  });

  it("counts and omits blank-company rows and accepts an empty export", () => {
    const result = parsePeopleListCsv("Name,Company\nAda Lovelace,Cedar Labs\nMary Blank,\n\n", "college");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.contacts).toHaveLength(1);
    expect(result.totalRows).toBe(2);
    expect(result.missingCompanyRows).toBe(1);

    const empty = parsePeopleListCsv("Name,Company\n", "college");
    expect(empty).toEqual({ ok: true, source: "college", contacts: [], totalRows: 0, missingCompanyRows: 0 });
  });

  it("refuses unsupported or duplicate headers, malformed CSV and wrong widths with fixed messages", () => {
    for (const csv of ["Name,Company,School\nAda,Cedar Labs,X\n", "Name,Company,Company\nAda,Cedar Labs,Cedar Labs\n", "First Name,Company\nAda,Cedar Labs\n"]) {
      const result = parsePeopleListCsv(csv, "college");
      expect(result).toMatchObject({ ok: false, code: "unsupported_headers" });
    }
    expect(parsePeopleListCsv('Name,Company\n"Ada,Cedar Labs\n', "college")).toMatchObject({ ok: false, code: "invalid_csv" });
    expect(parsePeopleListCsv("Name,Company\nAda,Cedar Labs,extra\n", "college")).toMatchObject({ ok: false, code: "invalid_csv" });
  });

  it("refuses unsafe URLs, invalid emails and blank names without echoing any field value", () => {
    const unsafe = parsePeopleListCsv("Name,Company,URL\nAda Lovelace,Cedar Labs,https://evil.example/in/ada\n", "college");
    expect(unsafe).toMatchObject({ ok: false, code: "invalid_contact" });
    expect(JSON.stringify(unsafe)).not.toContain("evil.example");
    const http = parsePeopleListCsv("Name,Company,URL\nAda Lovelace,Cedar Labs,http://www.linkedin.com/in/ada\n", "college");
    expect(http).toMatchObject({ ok: false, code: "invalid_contact" });
    const email = parsePeopleListCsv("Name,Company,Email\nAda Lovelace,Cedar Labs,secret-not-an-email\n", "college");
    expect(email).toMatchObject({ ok: false, code: "invalid_contact" });
    expect(JSON.stringify(email)).not.toContain("secret-not-an-email");
    expect(parsePeopleListCsv("First Name,Last Name,Company\n,,Cedar Labs\n", "college")).toMatchObject({ ok: false, code: "invalid_contact" });
  });

  it("enforces the byte, row and field bounds", () => {
    const big = `Name,Company\nAda,${"x".repeat(5_000_001)}\n`;
    expect(parsePeopleListCsv(big, "college")).toMatchObject({ ok: false, code: "file_too_large" });
    const rows = ["Name,Company", ...Array.from({ length: 25_001 }, (_, index) => `Person ${index},Cedar Labs`)].join("\n");
    expect(parsePeopleListCsv(rows, "college")).toMatchObject({ ok: false, code: "too_many_rows" });
    const longField = `Name,Company\n${"a".repeat(4097)},Cedar Labs\n`;
    expect(parsePeopleListCsv(longField, "college")).toMatchObject({ ok: false, code: "field_too_long" });
    const longName = `Name,Company\n${"a".repeat(201)},Cedar Labs\n`;
    expect(parsePeopleListCsv(longName, "college")).toMatchObject({ ok: false, code: "invalid_contact" });
  });

  it("takes the source from the argument, never from the file content", () => {
    const result = parsePeopleListCsv("Name,Company\nAda Lovelace,Cedar Labs\n", "past_employer");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.contacts.every(contact => contact.source === "past_employer")).toBe(true);
  });
});

describe("normalizeWarmProfileUrl", () => {
  it("normalizes identical HTTPS LinkedIn profile URLs and refuses anything else", () => {
    expect(normalizeWarmProfileUrl("https://www.linkedin.com/in/Ada-Example/")).toBe("linkedin.com/in/ada-example");
    expect(normalizeWarmProfileUrl("https://linkedin.com/in/ada-example")).toBe("linkedin.com/in/ada-example");
    expect(normalizeWarmProfileUrl("")).toBeNull();
    expect(normalizeWarmProfileUrl("https://evil.example/in/ada")).toBeNull();
    expect(normalizeWarmProfileUrl("http://www.linkedin.com/in/ada")).toBeNull();
  });
});

describe("mergeWarmSourceMatches", () => {
  const linkedinMatches = matchWarmConnections([connection("Ada", "Lovelace", "Cedar Labs", "https://www.linkedin.com/in/ada-example")], COMPANIES);
  const collegeParsed = parsePeopleListCsv("Name,Company,URL\nAda Lovelace,Cedar Labs,https://linkedin.com/in/ada-example/\nGrace Hopper,Cedar Labs,\n", "college");
  const pastParsed = parsePeopleListCsv("Name,Company,URL\nAda Lovelace,Cedar Labs,https://www.linkedin.com/in/ada-example\nAlan Turing,Northwind Traders,\n", "past_employer");
  if (!collegeParsed.ok || !pastParsed.ok) throw new Error("fixtures must parse");
  const collegeMatches = matchWarmConnections(collegeParsed.contacts, COMPANIES);
  const pastMatches = matchWarmConnections(pastParsed.contacts, COMPANIES);

  it("merges by company slug, keeps waiting companies first and orders people by source then file order", () => {
    const merged = mergeWarmSourceMatches([
      { source: "past_employer", matches: pastMatches },
      { source: "linkedin", matches: linkedinMatches },
      { source: "college", matches: collegeMatches },
    ], { waitingCompanySlugs: ["northwind"] });
    expect(merged.map(match => match.company.slug)).toEqual(["northwind", "cedar-labs"]);
    const cedar = merged.find(match => match.company.slug === "cedar-labs");
    expect(cedar?.people.map(person => `${person.firstName} ${person.lastName}`.trim())).toEqual(["Ada Lovelace", "Grace Hopper"]);
    expect(cedar?.people[0]?.sources).toEqual(["linkedin", "college", "past_employer"]);
    expect(cedar?.people[1]?.sources).toEqual(["college"]);
    expect(merged.find(match => match.company.slug === "northwind")?.people[0]?.sources).toEqual(["past_employer"]);
  });

  it("merges across sources only by identical normalized profile URL, never by name alone", () => {
    const noUrl = parsePeopleListCsv("Name,Company\nAda Lovelace,Cedar Labs\n", "college");
    if (!noUrl.ok) throw new Error("fixture must parse");
    const merged = mergeWarmSourceMatches([
      { source: "linkedin", matches: matchWarmConnections([connection("Ada", "Lovelace", "Cedar Labs")], COMPANIES) },
      { source: "college", matches: matchWarmConnections(noUrl.contacts, COMPANIES) },
    ]);
    expect(merged[0]?.people).toHaveLength(2);
    expect(merged[0]?.people.map(person => person.sources)).toEqual([["linkedin"], ["college"]]);
  });

  it("keeps duplicates inside one source", () => {
    const merged = mergeWarmSourceMatches([
      { source: "college", matches: matchWarmConnections([
        connection("Ada", "Lovelace", "Cedar Labs", "https://www.linkedin.com/in/ada-example"),
        connection("Ada", "Lovelace", "Cedar Labs", "https://www.linkedin.com/in/ada-example"),
      ], COMPANIES) },
    ]);
    expect(merged[0]?.people).toHaveLength(2);
    expect(merged[0]?.people.every(person => person.sources.length === 1 && person.sources[0] === "college")).toBe(true);
  });

  it("applies the own-employer exclusion to every source", () => {
    const own = { ownEmployerDomains: ["cedarlabs.io"] };
    const merged = mergeWarmSourceMatches([
      { source: "linkedin", matches: matchWarmConnections([connection("Ada", "Lovelace", "Cedar Labs")], COMPANIES, own) },
      { source: "college", matches: matchWarmConnections(collegeParsed.contacts, COMPANIES, own) },
      { source: "past_employer", matches: matchWarmConnections(pastParsed.contacts, COMPANIES, own) },
    ]);
    expect(merged.map(match => match.company.slug)).toEqual(["northwind"]);
  });

  it("is deterministic for the same inputs in any source order", () => {
    const a = mergeWarmSourceMatches([
      { source: "linkedin", matches: linkedinMatches },
      { source: "college", matches: collegeMatches },
      { source: "past_employer", matches: pastMatches },
    ]);
    const b = mergeWarmSourceMatches([
      { source: "past_employer", matches: pastMatches },
      { source: "college", matches: collegeMatches },
      { source: "linkedin", matches: linkedinMatches },
    ]);
    expect(a).toEqual(b);
  });
});
