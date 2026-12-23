import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "./companies";
import {
  WARM_CSV_MAX_BYTES, WARM_CSV_MAX_ROWS, WARM_PATH_FINDER_ENABLED, matchWarmConnections,
  normalizeWarmCompanyName, parseLinkedInConnectionsInBrowser, warmConnectionSchema,
  type WarmConnection,
} from "./warmPathFinder";

const header = "First Name,Last Name,URL,Email Address,Company,Position,Connected On";
const row = "Ada,Lovelace,https://www.linkedin.com/in/ada-example,ada@example.com,Cedar Labs,Engineer,01 Dec 2026";
const csv = (...rows: string[]) => [header, ...rows].join("\r\n");
const connection = (company: string, firstName = "Ada"): WarmConnection => ({
  firstName, lastName: "Lovelace", profileUrl: "", email: "", company, position: "", connectedOn: "",
});
const company = (slug: string, name: string, domains = [`${slug}.example`]): PublicCompany => ({
  slug, name, domains, initials: "CL", industry: "", location: "", functions: [], blurb: "",
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("warm path finder release switch", () => {
  it("ships on (WARM-path-finder, D-475, D-497); false stays the rollback", () => {
    expect(WARM_PATH_FINDER_ENABLED).toBe(true);
  });
});

describe("LinkedIn connections held only in caller memory", () => {
  it("reads a BOM, Notes preamble, CRLF, reordered headers and missing optional columns", () => {
    expect(parseLinkedInConnectionsInBrowser('\uFEFFNotes:\r\n"Some connections do not share email addresses, by choice."\r\n\r\nCompany,Last Name,First Name\r\nCedar Labs,Lovelace,Ada\r\n'))
      .toEqual({ ok: true, connections: [connection("Cedar Labs")], totalRows: 1, missingCompanyRows: 0 });
  });

  it("preserves quoted commas, embedded newlines and escaped quotes without changing source text", () => {
    const result = parseLinkedInConnectionsInBrowser(csv('Ada,Lovelace,,,"Cedar, Labs","Lead\r\n""Platform"" engineer",'));
    expect(result).toEqual({ ok: true, connections: [{ ...connection("Cedar, Labs"), position: 'Lead\r\n"Platform" engineer' }], totalRows: 1, missingCompanyRows: 0 });
  });

  it("keeps a safe LinkedIn profile and an optional email for local display only", () => {
    const result = parseLinkedInConnectionsInBrowser(csv(row));
    expect(result).toEqual({ ok: true, connections: [{ ...connection("Cedar Labs"),
      profileUrl: "https://www.linkedin.com/in/ada-example", email: "ada@example.com", position: "Engineer", connectedOn: "01 Dec 2026",
    }], totalRows: 1, missingCompanyRows: 0 });
  });

  it.each([
    "Prénom,Nom,Entreprise", "Vorname,Nachname,Unternehmen", "Nombre,Apellidos,Empresa",
    "Nome,Sobrenome,Empresa", "Nome,Cognome,Azienda", "Voornaam,Achternaam,Bedrijf", "प्रथम नाम,उपनाम,कंपनी",
  ])("understands the explicit localized header aliases: %s", columns => {
    expect(parseLinkedInConnectionsInBrowser(`${columns}\nAda,Lovelace,Cedar Labs`))
      .toEqual({ ok: true, connections: [connection("Cedar Labs")], totalRows: 1, missingCompanyRows: 0 });
  });

  it("omits missing companies, counts those rows and accepts an empty export", () => {
    expect(parseLinkedInConnectionsInBrowser(csv("Grace,Hopper,,,,,", "", row))).toMatchObject({ ok: true, totalRows: 2, missingCompanyRows: 1 });
    expect(parseLinkedInConnectionsInBrowser(`${header}\n\n`)).toEqual({ ok: true, connections: [], totalRows: 0, missingCompanyRows: 0 });
  });

  it.each([
    `${header}\nAda,Lovelace,,,"Cedar Labs,Engineer,`,
    `${header}\nAda,Love"lace,,,Cedar Labs,Engineer,`,
    `${header}\nAda,Lovelace,,,"Cedar Labs"unexpected,Engineer,`,
    `${header}\nAda,Lovelace,,,Cedar Labs,Engineer`,
    `${header}\n${row},extra`,
  ])("refuses malformed records without returning a partial contact list", input => {
    const result = parseLinkedInConnectionsInBrowser(`${csv(row)}\n${input.split("\n").slice(1).join("\n")}`);
    expect(result).toMatchObject({ ok: false, code: "invalid_csv" });
    expect(result).not.toHaveProperty("connections");
  });

  it.each([
    "", "Name,Company\nAda,Cedar Labs", "First Name,Last Name,Company,Secret\nAda,Lovelace,Cedar Labs,x",
    "First Name,Prénom,Last Name,Company\nAda,Ada,Lovelace,Cedar Labs",
    "Company,Last Name\nCedar Labs,Lovelace", "Unexpected text\nFirst Name,Last Name,Company\nAda,Lovelace,Cedar Labs",
    "Notes:\nOne\nTwo\nThree\nFirst Name,Last Name,Company\nAda,Lovelace,Cedar Labs",
  ])("refuses unsupported, duplicate or missing headers", input => {
    expect(parseLinkedInConnectionsInBrowser(input)).toMatchObject({ ok: false, code: "unsupported_headers" });
  });

  it.each([
    "Ada,Lovelace,javascript:alert(1),,Cedar Labs,,",
    "Ada,Lovelace,https://linkedin.com.evil.example/in/ada,,Cedar Labs,,",
    "Ada,Lovelace,https://user:password@www.linkedin.com/in/ada,,Cedar Labs,,",
    "Ada,Lovelace,,not an email,Cedar Labs,,",
    ",,,,Cedar Labs,,",
  ])("refuses unsafe links or invalid contact data with no input in its error", input => {
    const result = parseLinkedInConnectionsInBrowser(csv(input));
    expect(result).toEqual({ ok: false, code: "invalid_connection", message: "A connection has invalid details. Check the export and choose it again." });
    expect(JSON.stringify(result)).not.toContain(input);
  });

  it("bounds both individual fields and UTF-8 input before retaining data", () => {
    expect(parseLinkedInConnectionsInBrowser(csv(`Ada,Lovelace,,,${"x".repeat(4097)},,`))).toMatchObject({ ok: false, code: "field_too_long" });
    expect(parseLinkedInConnectionsInBrowser("x".repeat(WARM_CSV_MAX_BYTES + 1))).toMatchObject({ ok: false, code: "file_too_large" });
    expect(parseLinkedInConnectionsInBrowser("é".repeat(Math.floor(WARM_CSV_MAX_BYTES / 2) + 1))).toMatchObject({ ok: false, code: "file_too_large" });
    expect(parseLinkedInConnectionsInBrowser("😀".repeat(Math.floor(WARM_CSV_MAX_BYTES / 4) + 1))).toMatchObject({ ok: false, code: "file_too_large" });
    expect(warmConnectionSchema.safeParse({ ...connection("Cedar Labs"), position: "x".repeat(501) }).success).toBe(false);
    expect(warmConnectionSchema.safeParse({ ...connection("Cedar Labs"), hiddenData: "not allowed" }).success).toBe(false);
  });

  it("accepts exactly 25,000 data rows and refuses 25,001 including rows missing companies", () => {
    const valid = csv(...Array.from({ length: WARM_CSV_MAX_ROWS }, () => row));
    const startedAt = performance.now();
    const result = parseLinkedInConnectionsInBrowser(valid);
    process.stdout.write(`WARM CSV 25000-row parse: ${(performance.now() - startedAt).toFixed(2)} ms\n`);
    expect(result.ok && result.connections[WARM_CSV_MAX_ROWS - 1]?.firstName).toBe("Ada");
    expect(result).toMatchObject({ ok: true, totalRows: WARM_CSV_MAX_ROWS, missingCompanyRows: 0 });
    expect(parseLinkedInConnectionsInBrowser(`${valid}\nGrace,Hopper,,,,,`)).toMatchObject({ ok: false, code: "too_many_rows" });
  });

  it("never transmits, persists, serializes or logs contacts on success or failure", () => {
    const transport = vi.fn(() => { throw new Error("Contact transport must not run"); });
    const storage = { setItem: transport, getItem: transport, removeItem: transport, clear: transport };
    for (const key of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) vi.stubGlobal(key, transport);
    for (const key of ["localStorage", "sessionStorage"]) vi.stubGlobal(key, storage);
    vi.stubGlobal("indexedDB", { open: transport });
    vi.stubGlobal("navigator", { sendBeacon: transport });
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const serialize = vi.spyOn(JSON, "stringify");
    const parsed = parseLinkedInConnectionsInBrowser(csv(row));
    if (!parsed.ok) throw new Error("Expected valid local export");
    const groups = matchWarmConnections(parsed.connections, [company("cedar", "Cedar Labs")]);
    const invalid = parseLinkedInConnectionsInBrowser(csv(`${row},unexpected`));
    const serializationCount = serialize.mock.calls.length;
    serialize.mockRestore();
    expect(groups[0]?.connections[0]?.email).toBe("ada@example.com");
    expect(invalid.ok).toBe(false);
    expect(transport).not.toHaveBeenCalled();
    expect(serializationCount).toBe(0);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

describe("deterministic company matching without employer guesses", () => {
  it("normalizes accents, whitespace, punctuation and only trailing legal suffixes", () => {
    expect(normalizeWarmCompanyName("  Société Générale, Pvt. Ltd.  ")).toBe("societe generale");
    expect(normalizeWarmCompanyName("  CEDAR & BIRCH LLC ")).toBe("cedar and birch");
    expect(normalizeWarmCompanyName("株式会社さくら")).toBe("株式会社さくら");
    expect(normalizeWarmCompanyName("Incognito")).toBe("incognito");
    expect(normalizeWarmCompanyName("Inc.")).toBe("");
  });

  it("matches directory names and existing aliases, puts waiting targets first and preserves contact order", () => {
    const companies = [company("cedar", "Cedar Labs"), company("birch", "Birch Works"), company("tcs", "TCS")];
    const contacts = [connection("Cedar Labs Inc.", "Ada"), connection("Tata Consultancy Services", "Grace"), connection("Cedar Labs", "Katherine"), connection("Birch Works")];
    const options = { waitingCompanySlugs: ["tcs", "birch"] };
    const groups = matchWarmConnections(contacts, companies, options);
    expect(groups.map(group => [group.company.slug, group.isWaiting, group.connections.map(contact => contact.firstName)]))
      .toEqual([["tcs", true, ["Grace"]], ["birch", true, ["Ada"]], ["cedar", false, ["Ada", "Katherine"]]]);
    expect(matchWarmConnections(contacts, [...companies].reverse(), options)).toEqual(groups);
    expect(contacts[0]?.company).toBe("Cedar Labs Inc.");
    expect(companies[0]?.slug).toBe("cedar");
  });

  it("matches a valid company slug that is an inherited JavaScript property, without treating it as an alias", () => {
    const target = company("constructor", "Constructor");
    expect(matchWarmConnections([connection("Constructor Inc.")], [target])).toEqual([
      { company: target, connections: [connection("Constructor Inc.")], isWaiting: false },
    ]);
  });

  it("does not infer brands from substrings, lookalikes or unknown employers", () => {
    expect(matchWarmConnections([connection("Cedar Labs Consulting"), connection("Birch"), connection(""), connection("cedar-labs.evil.example")],
      [company("cedar", "Cedar Labs"), company("birch-works", "Birch Works")])).toEqual([]);
  });

  it("withholds ambiguous normalized names even when one candidate is the seeker's own employer", () => {
    const companies = [company("cedar-one", "Cedar Labs, Inc.", ["cedar.example"]), company("cedar-two", "Cedar Labs LLC", ["other.example"])];
    expect(matchWarmConnections([connection("Cedar Labs")], companies)).toEqual([]);
    expect(matchWarmConnections([connection("Cedar Labs")], companies, { ownEmployerDomains: ["cedar.example"] })).toEqual([]);
  });

  it("excludes every own-employer domain and subdomain without excluding a lookalike", () => {
    const companies = [company("cedar", "Cedar Labs", ["cedar.example", "cedar-global.example"]), company("birch", "Birch Works", ["birch.example"]), company("lookalike", "Other Cedar", ["notcedar.example"])];
    const groups = matchWarmConnections(companies.map(item => connection(item.name)), companies,
      { ownEmployerDomains: [" US.CEDAR-GLOBAL.EXAMPLE. ", "www.birch.example"] });
    expect(groups.map(group => group.company.slug)).toEqual(["lookalike"]);
  });

  it("returns an honest empty result for empty contacts or directory", () => {
    expect(matchWarmConnections([], [company("cedar", "Cedar Labs")])).toEqual([]);
    expect(matchWarmConnections([connection("Cedar Labs")], [])).toEqual([]);
  });
});
