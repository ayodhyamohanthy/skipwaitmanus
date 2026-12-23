import { z } from "zod";
import type { PublicCompany } from "./companies";
import { COMPANY_NAME_ALIASES } from "./companyNameAliases";
import { isSameEmployerDomain } from "./ownEmployer";

/** D-475/D-477: on since WARM-path-finder (D-497); false is the rollback. The route, /share link and own-employer read follow it. */
export { WARM_PATH_FINDER_ENABLED } from "./clientRouteFlags";
export const WARM_CSV_MAX_BYTES = 5_000_000;
export const WARM_CSV_MAX_ROWS = 25_000;
const MAX_FIELD_CHARACTERS = 4096;

const CONNECTION_COLUMNS = ["firstName", "lastName", "profileUrl", "email", "company", "position", "connectedOn"] as const;
type Column = (typeof CONNECTION_COLUMNS)[number];
const FIELD_LIMITS = { firstName: 200, lastName: 200, profileUrl: 2048, email: 254, company: 240, position: 500, connectedOn: 80 } as const;

function isSafeLinkedInProfile(value: string): boolean {
  if (value === "") return true;
  const url = URL.parse(value);
  return url !== null && url.protocol === "https:" && url.username === "" && url.password === ""
    && url.port === "" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))
    && url.pathname.startsWith("/in/");
}

function validConnectionDetails(value: Readonly<Record<Column, string>>): boolean {
  for (const column of CONNECTION_COLUMNS) if (value[column].length > FIELD_LIMITS[column]) return false;
  return (value.firstName.length > 0 || value.lastName.length > 0) && value.company.length > 0
    && (value.email === "" || z.regexes.email.test(value.email)) && isSafeLinkedInProfile(value.profileUrl);
}

/** Local display contract only; never pass contacts to telemetry, storage or an API. */
export const warmConnectionSchema = z.strictObject({
  firstName: z.string(), lastName: z.string(), profileUrl: z.string(), email: z.string(),
  company: z.string(), position: z.string(), connectedOn: z.string(),
}).refine(validConnectionDetails);
export type WarmConnection = z.infer<typeof warmConnectionSchema>;

const ERROR_MESSAGES = {
  file_too_large: "Choose a Connections.csv file no larger than 5 MB.",
  too_many_rows: "Choose an export with at most 25,000 connections.",
  field_too_long: "A field in this export is too long. Choose a LinkedIn Connections.csv export.",
  unsupported_headers: "Choose a LinkedIn Connections.csv export with first name, last name and company columns.",
  invalid_csv: "This export has a malformed CSV record. Export Connections.csv again.",
  invalid_connection: "A connection has invalid details. Check the export and choose it again.",
} as const;
type WarmParseErrorCode = keyof typeof ERROR_MESSAGES;
type WarmParseFailure = { readonly ok: false; readonly code: WarmParseErrorCode; readonly message: string };
export type WarmConnectionsParseResult = WarmParseFailure | {
  readonly ok: true; readonly connections: readonly WarmConnection[];
  readonly totalRows: number; readonly missingCompanyRows: number;
};
const failure = (code: WarmParseErrorCode): WarmParseFailure => ({ ok: false, code, message: ERROR_MESSAGES[code] });

const COLUMN_LABELS = {
  firstName: ["First Name", "Prénom", "Vorname", "Nombre", "Nome", "Voornaam", "प्रथम नाम"],
  lastName: ["Last Name", "Nom", "Nachname", "Apellidos", "Apellido", "Sobrenome", "Cognome", "Achternaam", "उपनाम"],
  profileUrl: ["URL", "Profile URL", "यूआरएल"],
  email: ["Email Address", "Adresse e-mail", "E-Mail-Adresse", "Dirección de correo electrónico", "Endereço de e-mail", "Indirizzo email", "E-mailadres", "ईमेल पता"],
  company: ["Company", "Entreprise", "Unternehmen", "Empresa", "Azienda", "Bedrijf", "कंपनी"],
  position: ["Position", "Poste", "Cargo", "Posizione", "Functie", "पद"],
  connectedOn: ["Connected On", "Connecté le", "Vernetzt am", "Conectado el", "Conectado em", "Collegato il", "Verbonden op", "कनेक्ट होने की तारीख"],
} as const satisfies Readonly<Record<Column, readonly string[]>>;
const NON_HEADER_CHARACTERS = new RegExp("[^\\p{L}\\p{N}\\p{M}]", "gu");
const NON_NAME_CHARACTERS = new RegExp("[^\\p{L}\\p{N}\\p{M}]+", "gu");
const normalizeHeader = (value: string) => value.normalize("NFKD").toLowerCase()
  .replace(/[\u0300-\u036f]/g, "").replace(NON_HEADER_CHARACTERS, "");
const HEADER_COLUMNS = new Map<string, Column>();
for (const column of CONNECTION_COLUMNS) {
  for (const label of COLUMN_LABELS[column]) HEADER_COLUMNS.set(normalizeHeader(label), column);
}

function fitsByteLimit(text: string): boolean {
  let bytes = text.length;
  if (bytes > WARM_CSV_MAX_BYTES) return false;
  if (!/[^\x00-\x7f]/.test(text)) return true;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) continue;
    if (code < 0x800) bytes += 1;
    else {
      bytes += 2;
      const next = text.charCodeAt(index + 1);
      if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    if (bytes > WARM_CSV_MAX_BYTES) return false;
  }
  return true;
}

/** Pure synchronous parsing: no browser globals, transport, serialization or retained contact cache. */
function parseConnectionsCsv(text: string): WarmConnectionsParseResult {
  if (!fitsByteLimit(text)) return failure("file_too_large");
  const connections: WarmConnection[] = [];
  let columns: readonly Column[] | undefined;
  let notesRecords = 0;
  let totalRows = 0;
  let missingCompanyRows = 0;
  const consume = (fields: readonly string[]): WarmParseFailure | undefined => {
    if (fields.every(field => field.trim() === "")) return;
    if (columns === undefined) {
      const recognized = fields.map(field => HEADER_COLUMNS.get(normalizeHeader(field)));
      const known = recognized.filter((column): column is Column => column !== undefined);
      if (known.length === fields.length && new Set(known).size === known.length
        && known.includes("firstName") && known.includes("lastName") && known.includes("company")) {
        columns = known;
        return;
      }
      if (notesRecords === 0 && fields.length === 1 && fields[0]?.trim().toLowerCase() === "notes:") {
        notesRecords = 1;
        return;
      }
      if (notesRecords > 0 && notesRecords < 3 && known.length === 0) {
        notesRecords += 1;
        return;
      }
      return failure("unsupported_headers");
    }
    if (fields.length !== columns.length) return failure("invalid_csv");
    totalRows += 1;
    if (totalRows > WARM_CSV_MAX_ROWS) return failure("too_many_rows");
    const fieldColumns = columns;
    const value = (column: Column) => fields[fieldColumns.indexOf(column)]?.trim() ?? "";
    const company = value("company");
    if (company === "") { missingCompanyRows += 1; return; }
    const connection: WarmConnection = {
      firstName: value("firstName"), lastName: value("lastName"), company,
      profileUrl: value("profileUrl"), email: value("email"), position: value("position"), connectedOn: value("connectedOn"),
    };
    if (!validConnectionDetails(connection)) return failure("invalid_connection");
    connections.push(connection);
  };

  let fields: string[] = [];
  const delimiters = /[",\r\n]/g;
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const recordBreak = /[\r\n]/g;
  let nextQuote = text.indexOf('"', index);
  while (index <= text.length) {
    // Ordinary unquoted records stay in native string operations; quoted records use the same consumer below.
    if (fields.length === 0) {
      recordBreak.lastIndex = index;
      const lineEnd = recordBreak.exec(text)?.index ?? text.length;
      if (nextQuote < 0 || nextQuote >= lineEnd) {
        const record = text.slice(index, lineEnd).split(",", 8);
        if (record.length > 7) return failure(columns === undefined ? "unsupported_headers" : "invalid_csv");
        if (record.some(field => field.length > MAX_FIELD_CHARACTERS)) return failure("field_too_long");
        const error = consume(record);
        if (error !== undefined) return error;
        if (lineEnd === text.length) break;
        index = lineEnd + (text[lineEnd] === "\r" && text[lineEnd + 1] === "\n" ? 2 : 1);
        continue;
      }
    }
    const quoted = text[index] === '"';
    const start = index + (quoted ? 1 : 0);
    let end: number;
    let boundary: number;
    let escaped = false;
    if (quoted) {
      end = text.indexOf('"', start);
      while (end >= 0 && text[end + 1] === '"') {
        if (end - start > MAX_FIELD_CHARACTERS) return failure("field_too_long");
        escaped = true;
        end = text.indexOf('"', end + 2);
      }
      if (end < 0) return failure("invalid_csv");
      boundary = end + 1;
      const next = text[boundary];
      if (next !== undefined && next !== "," && next !== "\r" && next !== "\n") return failure("invalid_csv");
    } else {
      delimiters.lastIndex = start;
      end = delimiters.exec(text)?.index ?? text.length;
      if (text[end] === '"') return failure("invalid_csv");
      boundary = end;
    }
    if (end - start > MAX_FIELD_CHARACTERS) return failure("field_too_long");
    const field = text.slice(start, end);
    fields.push(escaped ? field.replace(/""/g, '"') : field);
    if (fields.length > 7) return failure(columns === undefined ? "unsupported_headers" : "invalid_csv");
    const character = text[boundary];
    if (character !== ",") {
      const error = consume(fields);
      if (error !== undefined) return error;
      fields = [];
      if (character === "\r" && text[boundary + 1] === "\n") boundary += 1;
      if (nextQuote >= 0 && nextQuote <= boundary) nextQuote = text.indexOf('"', boundary + 1);
    }
    if (character === undefined) break;
    index = boundary + 1;
  }
  return columns === undefined ? failure("unsupported_headers") : { ok: true, connections, totalRows, missingCompanyRows };
}

const connectionsCsvSchema = z.string().transform(parseConnectionsCsv);

/** Validate the raw boundary once; fields are strings by construction, with shared value constraints. */
export function parseLinkedInConnectionsInBrowser(text: string): WarmConnectionsParseResult {
  const parsed = connectionsCsvSchema.safeParse(text);
  return parsed.success ? parsed.data : failure("invalid_csv");
}

/** Exact normalized names only: suffix cleanup is not fuzzy employer inference. */
export function normalizeWarmCompanyName(value: string): string {
  let name = value.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ").replace(NON_NAME_CHARACTERS, " ").trim();
  const suffix = /(?:^| )(?:incorporated|inc|corporation|corp|llc|limited|ltd|plc|gmbh|pvt|private)$/;
  while (suffix.test(name)) name = name.replace(suffix, "").trimEnd();
  return name;
}

export interface WarmMatchOptions {
  readonly waitingCompanySlugs?: readonly string[];
  /** All verified work-email domains of the seeker's canonical person, supplied by the owning UI. */
  readonly ownEmployerDomains?: readonly string[];
}
export interface WarmCompanyMatch {
  readonly company: PublicCompany;
  readonly connections: readonly WarmConnection[];
  readonly isWaiting: boolean;
}

/** Input companies already passed the public directory contract. Output remains caller-owned local memory. */
export function matchWarmConnections(connections: readonly WarmConnection[], companies: readonly PublicCompany[],
  options: WarmMatchOptions = {}): readonly WarmCompanyMatch[] {
  const byName = new Map<string, PublicCompany | null>();
  for (const company of companies) {
    const aliases = Object.hasOwn(COMPANY_NAME_ALIASES, company.slug) ? COMPANY_NAME_ALIASES[company.slug] : [];
    for (const name of [company.name, company.slug, ...aliases]) {
      const key = normalizeWarmCompanyName(name);
      if (key === "") continue;
      const existing = byName.get(key);
      byName.set(key, existing === undefined || existing?.slug === company.slug ? company : null);
    }
  }
  const waiting = new Map<string, number>();
  for (const slug of options.waitingCompanySlugs ?? []) if (!waiting.has(slug)) waiting.set(slug, waiting.size);
  const groups = new Map<string, { company: PublicCompany; connections: WarmConnection[]; isWaiting: boolean }>();
  for (const connection of connections) {
    const company = byName.get(normalizeWarmCompanyName(connection.company));
    if (company === undefined || company === null || company.domains.some(domain =>
      options.ownEmployerDomains?.some(workDomain => isSameEmployerDomain(workDomain, domain)))) continue;
    const group = groups.get(company.slug);
    if (group !== undefined) group.connections.push(connection);
    else groups.set(company.slug, { company, connections: [connection], isWaiting: waiting.has(company.slug) });
  }
  return Array.from(groups.values()).sort((left, right) => {
    const order = (waiting.get(left.company.slug) ?? Number.MAX_SAFE_INTEGER) - (waiting.get(right.company.slug) ?? Number.MAX_SAFE_INTEGER);
    return order || left.company.name.localeCompare(right.company.name, "en") || left.company.slug.localeCompare(right.company.slug, "en");
  });
}
