// WARM-sources (D-553, D-566): two more seeker-chosen, on-device CSV lists beside LinkedIn Connections.csv.
// College and past-employer list contents are read and matched entirely in browser memory: never uploaded,
// stored, logged or inferred. The source is the control the seeker chose, never parsed from the file.
import { z } from "zod";
import type { PublicCompany } from "./companies";
import type { WarmCompanyMatch, WarmConnection } from "./warmPathFinder";

/** D-566: off until WARM-sources-release proves the zero-network-leak journey; false is the rollback. */
export const WARM_SOURCES_ENABLED = false;

export const WARM_SOURCE_IDS = ["linkedin", "college", "past_employer"] as const;
export type WarmSourceId = (typeof WARM_SOURCE_IDS)[number];
export type WarmPeopleListSource = Exclude<WarmSourceId, "linkedin">;

/** The label names the list the seeker chose; never a verified, alum, classmate or colleague claim. */
export const WARM_SOURCE_LABELS: Readonly<Record<WarmSourceId, string>> = Object.freeze({
  linkedin: "LinkedIn connection",
  college: "College list",
  past_employer: "Past-employer list",
});

export function warmSourceLabel(source: WarmSourceId): string {
  return WARM_SOURCE_LABELS[source];
}

export const WARM_PEOPLE_CSV_MAX_BYTES = 5_000_000;
export const WARM_PEOPLE_CSV_MAX_ROWS = 25_000;
const MAX_FIELD_CHARACTERS = 4096;
const FIELD_LIMITS = { firstName: 200, lastName: 200, company: 240, position: 500, profileUrl: 2048, email: 254 } as const;

const ERROR_MESSAGES = {
  file_too_large: "Choose a CSV file no larger than 5 MB.",
  too_many_rows: "Choose a list with at most 25,000 people.",
  field_too_long: "A field in this list is too long. Choose a CSV with one person per row.",
  unsupported_headers: "Choose a CSV with Company and Name columns (or First Name and Last Name).",
  invalid_csv: "This list has a malformed CSV record. Save it as CSV and choose it again.",
  invalid_contact: "A person in this list has invalid details. Check the list and choose it again.",
} as const;
export type WarmPeopleListErrorCode = keyof typeof ERROR_MESSAGES;
export type WarmPeopleListFailure = { readonly ok: false; readonly code: WarmPeopleListErrorCode; readonly message: string };
const failure = (code: WarmPeopleListErrorCode): WarmPeopleListFailure => ({ ok: false, code, message: ERROR_MESSAGES[code] });

/** A parsed person from a college or past-employer list; the source is the control the seeker chose. */
export interface WarmSourceContact extends WarmConnection {
  readonly source: WarmPeopleListSource;
}

export type WarmPeopleListParseResult = WarmPeopleListFailure | {
  readonly ok: true;
  readonly source: WarmPeopleListSource;
  readonly contacts: readonly WarmSourceContact[];
  readonly totalRows: number;
  readonly missingCompanyRows: number;
};

const COLUMNS = ["company", "name", "firstName", "lastName", "position", "profileUrl", "email"] as const;
type Column = (typeof COLUMNS)[number];
const COLUMN_LABELS = {
  company: ["Company", "Entreprise", "Unternehmen", "Empresa", "Azienda", "Bedrijf", "कंपनी"],
  name: ["Name", "Full Name", "Nom complet", "Nombre completo", "Nome completo", "Vollständiger Name", "नाम"],
  firstName: ["First Name", "Prénom", "Vorname", "Nombre", "Nome", "Voornaam", "प्रथम नाम"],
  lastName: ["Last Name", "Nom", "Nachname", "Apellidos", "Apellido", "Sobrenome", "Cognome", "Achternaam", "उपनाम"],
  position: ["Position", "Poste", "Cargo", "Posizione", "Functie", "पद"],
  profileUrl: ["URL", "Profile URL", "यूआरएल"],
  email: ["Email Address", "Email", "Adresse e-mail", "E-Mail-Adresse", "Dirección de correo electrónico", "Endereço de e-mail", "Indirizzo email", "E-mailadres", "ईमेल पता"],
} as const satisfies Readonly<Record<Column, readonly string[]>>;
const NON_HEADER_CHARACTERS = new RegExp("[^\\p{L}\\p{N}\\p{M}]", "gu");
const normalizeHeader = (value: string) => value.normalize("NFKD").toLowerCase()
  .replace(/[\u0300-\u036f]/g, "").replace(NON_HEADER_CHARACTERS, "");
const HEADER_COLUMNS = new Map<string, Column>();
for (const column of COLUMNS) {
  for (const label of COLUMN_LABELS[column]) HEADER_COLUMNS.set(normalizeHeader(label), column);
}

function isSafeLinkedInProfile(value: string): boolean {
  if (value === "") return true;
  const url = URL.parse(value);
  return url !== null && url.protocol === "https:" && url.username === "" && url.password === ""
    && url.port === "" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))
    && url.pathname.startsWith("/in/");
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Bounded RFC-4180 scanner: fixed field/record errors, no partial rows and no echoed field values. */
function scanCsv(text: string, onRecord: (fields: readonly string[]) => WarmPeopleListFailure | undefined): WarmPeopleListFailure | undefined {
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let fields: string[] = [];
  let field = "";
  let fieldChars = 0;
  let inQuotes = false;
  let quoteClosed = false;
  const pushField = (): WarmPeopleListFailure | undefined => {
    fields.push(field);
    field = "";
    fieldChars = 0;
    quoteClosed = false;
    return undefined;
  };
  const consume = (): WarmPeopleListFailure | undefined => {
    const record = fields;
    fields = [];
    if (record.every(value => value.trim() === "")) return undefined;
    return onRecord(record);
  };
  while (index < text.length) {
    const character = text[index];
    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 2; continue; }
        inQuotes = false;
        quoteClosed = true;
        index += 1;
        continue;
      }
      fieldChars += 1;
      if (fieldChars > MAX_FIELD_CHARACTERS) return failure("field_too_long");
      field += character;
      index += 1;
      continue;
    }
    if (character === '"' && field === "" && !quoteClosed) {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (character === ",") {
      const error = pushField();
      if (error) return error;
      index += 1;
      continue;
    }
    if (character === "\r" || character === "\n") {
      const error = pushField() ?? consume();
      if (error) return error;
      index += character === "\r" && text[index + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (quoteClosed) return failure("invalid_csv");
    fieldChars += 1;
    if (fieldChars > MAX_FIELD_CHARACTERS) return failure("field_too_long");
    field += character;
    index += 1;
  }
  if (inQuotes) return failure("invalid_csv");
  if (field !== "" || fields.length > 0 || quoteClosed) {
    const error = pushField() ?? consume();
    if (error) return error;
  }
  return undefined;
}

/**
 * Parse a seeker-chosen college or past-employer people list. Required: Company and a name as either a
 * single Name column or First Name + Last Name. Optional: Position, URL (blank or safe HTTPS LinkedIn
 * profile URL) and Email. All-or-nothing: any invalid row refuses the whole file with a fixed message.
 */
export function parsePeopleListCsv(text: string, source: WarmPeopleListSource): WarmPeopleListParseResult {
  if (utf8Bytes(text) > WARM_PEOPLE_CSV_MAX_BYTES) return failure("file_too_large");
  const contacts: WarmSourceContact[] = [];
  let columns: readonly Column[] | undefined;
  let totalRows = 0;
  let missingCompanyRows = 0;
  const onRecord = (fields: readonly string[]): WarmPeopleListFailure | undefined => {
    if (columns === undefined) {
      if (fields.length > COLUMNS.length) return failure("unsupported_headers");
      const recognized = fields.map(value => HEADER_COLUMNS.get(normalizeHeader(value)));
      if (recognized.some(column => column === undefined)) return failure("unsupported_headers");
      const known = recognized as Column[];
      if (new Set(known).size !== known.length) return failure("unsupported_headers");
      const has = (column: Column) => known.includes(column);
      if (!has("company")) return failure("unsupported_headers");
      const singleName = has("name");
      const pairName = has("firstName") && has("lastName");
      if (singleName === pairName) return failure("unsupported_headers");
      if (singleName && (has("firstName") || has("lastName"))) return failure("unsupported_headers");
      if (!singleName && (has("firstName") !== has("lastName"))) return failure("unsupported_headers");
      columns = known;
      return undefined;
    }
    const active = columns;
    if (fields.length !== active.length) return failure("invalid_csv");
    totalRows += 1;
    if (totalRows > WARM_PEOPLE_CSV_MAX_ROWS) return failure("too_many_rows");
    const value = (column: Column) => {
      const position = active.indexOf(column);
      return position < 0 ? "" : (fields[position] ?? "").trim();
    };
    const company = value("company");
    if (company === "") { missingCompanyRows += 1; return undefined; }
    const single = value("name");
    const firstName = active.includes("name") ? single : value("firstName");
    const lastName = active.includes("name") ? "" : value("lastName");
    if (firstName === "" && lastName === "") return failure("invalid_contact");
    const position = value("position");
    const profileUrl = value("profileUrl");
    const email = value("email");
    if (firstName.length > FIELD_LIMITS.firstName || lastName.length > FIELD_LIMITS.lastName
      || company.length > FIELD_LIMITS.company || position.length > FIELD_LIMITS.position
      || profileUrl.length > FIELD_LIMITS.profileUrl || email.length > FIELD_LIMITS.email) return failure("invalid_contact");
    if (!isSafeLinkedInProfile(profileUrl)) return failure("invalid_contact");
    if (email !== "" && !z.regexes.email.test(email)) return failure("invalid_contact");
    contacts.push({ source, firstName, lastName, company, position, profileUrl, email, connectedOn: "" });
    return undefined;
  };
  const error = scanCsv(text, onRecord);
  if (error) return error;
  if (columns === undefined) return failure("unsupported_headers");
  return { ok: true, source, contacts, totalRows, missingCompanyRows };
}

/** Normalized HTTPS LinkedIn profile URL used only to merge the same person across sources. */
export function normalizeWarmProfileUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  let url: URL;
  try { url = new URL(trimmed); } catch { return null; }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  const path = url.pathname.toLowerCase().replace(/\/+$/, "");
  if (!path.startsWith("/in/") || path.length <= 4) return null;
  return `${host}${path}`;
}

export interface WarmSourceInput {
  readonly source: WarmSourceId;
  readonly matches: readonly WarmCompanyMatch[];
}

export interface WarmMergedPerson {
  readonly firstName: string;
  readonly lastName: string;
  readonly position: string;
  readonly profileUrl: string;
  readonly email: string;
  readonly sources: readonly WarmSourceId[];
}

export interface WarmMergedCompanyMatch {
  readonly company: PublicCompany;
  readonly people: readonly WarmMergedPerson[];
  readonly isWaiting: boolean;
}

interface MutablePerson {
  firstName: string;
  lastName: string;
  position: string;
  profileUrl: string;
  email: string;
  sources: WarmSourceId[];
}

/**
 * Join per-source company matches by company slug. Companies stay waiting-first then name/slug; people
 * keep source order LinkedIn -> College -> Past-employer and file order inside a source. Two entries merge
 * only when both carry the same normalized HTTPS LinkedIn profile URL and come from different sources;
 * namesakes without a URL stay separate and duplicates inside one source are kept.
 */
export function mergeWarmSourceMatches(
  inputs: readonly WarmSourceInput[],
  options: { readonly waitingCompanySlugs?: readonly string[] } = {},
): readonly WarmMergedCompanyMatch[] {
  const bySource = new Map<WarmSourceId, readonly WarmCompanyMatch[]>();
  for (const input of inputs) if (!bySource.has(input.source)) bySource.set(input.source, input.matches);
  const waitingOrder = new Map<string, number>();
  for (const slug of options.waitingCompanySlugs ?? []) if (!waitingOrder.has(slug)) waitingOrder.set(slug, waitingOrder.size);
  const companies = new Map<string, { company: PublicCompany; isWaiting: boolean; people: MutablePerson[]; byUrl: Map<string, MutablePerson> }>();
  for (const source of WARM_SOURCE_IDS) {
    for (const match of bySource.get(source) ?? []) {
      let entry = companies.get(match.company.slug);
      if (!entry) {
        entry = { company: match.company, isWaiting: match.isWaiting, people: [], byUrl: new Map() };
        companies.set(match.company.slug, entry);
      }
      if (match.isWaiting) entry.isWaiting = true;
      for (const connection of match.connections) {
        const key = normalizeWarmProfileUrl(connection.profileUrl);
        const existing = key === null ? undefined : entry.byUrl.get(key);
        if (existing && !existing.sources.includes(source)) {
          existing.sources.push(source);
          if (existing.position === "" && connection.position !== "") existing.position = connection.position;
          if (existing.email === "" && connection.email !== "") existing.email = connection.email;
          continue;
        }
        const person: MutablePerson = {
          firstName: connection.firstName, lastName: connection.lastName, position: connection.position,
          profileUrl: connection.profileUrl, email: connection.email, sources: [source],
        };
        entry.people.push(person);
        if (key !== null && !entry.byUrl.has(key)) entry.byUrl.set(key, person);
      }
    }
  }
  const rank = (slug: string) => waitingOrder.get(slug) ?? Number.MAX_SAFE_INTEGER;
  return Array.from(companies.values())
    .sort((left, right) => {
      const order = rank(left.company.slug) - rank(right.company.slug);
      return order || left.company.name.localeCompare(right.company.name, "en") || left.company.slug.localeCompare(right.company.slug, "en");
    })
    .map(entry => ({ company: entry.company, isWaiting: entry.isWaiting, people: entry.people }));
}
