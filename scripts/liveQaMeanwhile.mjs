import { z } from "zod";
import { companyDetailResponseSchema, companyDirectoryResponseSchema, publicCompanySchema } from "../shared/companies.ts";
import { SIMILAR_SOURCE_MAX_AGE_MS, similarCompaniesResponseSchema } from "../shared/similarCompanies.ts";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { isSha } from "./releaseSmokeCore.mjs";

export const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 320, height: 640 }), Object.freeze({ width: 390, height: 844 }), Object.freeze({ width: 1280, height: 900 }),
]);
export const AUDIENCES = Object.freeze(["visitor", "seeker"]);
export const SCENARIOS = Object.freeze(["success", "title", "location", "empty", "error", "offline", "alternative"]);

const unsafeCharacters = /[\\\u0000-\u001f\u007f-\u009f]/u;
const fold = value => value.trim().toLowerCase();
const fail = code => { throw new Error(code); };

// Inspect decoded spellings too: URL() otherwise normalizes away backslashes,
// controls and encoded delimiters before the read-only boundary can see them.
function decodedTarget(target) {
  if (typeof target !== "string" || !target) fail("invalid_destination");
  let value = target;
  for (let depth = 0; depth < 8; depth += 1) {
    if (unsafeCharacters.test(value) || value.startsWith("//")) fail("invalid_destination");
    let url;
    try { url = new URL(value, ORIGIN); } catch { fail("invalid_destination"); }
    if (url.origin !== ORIGIN || url.username || url.password || url.pathname.includes("//")) fail("invalid_destination");
    for (const entry of url.searchParams.values()) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(entry)) {
        let destination;
        try { destination = new URL(entry, ORIGIN); } catch { fail("invalid_destination"); }
        if (destination.origin !== ORIGIN || destination.username || destination.password) fail("invalid_destination");
      }
    }
    if (!value.includes("%")) return value;
    let decoded;
    // A decoded literal percent in a filter is data, not another escape.
    const spelling = depth === 0 ? value : value.replace(/%(?![0-9a-f]{2})/gi, "%25");
    try { decoded = decodeURIComponent(spelling); } catch { fail("invalid_destination"); }
    if (decoded === value) return value;
    value = decoded;
  }
  fail("invalid_destination");
}

export function canonicalTarget(target) {
  decodedTarget(target);
  return new URL(target, ORIGIN);
}

const forbiddenPath = /(?:^|\/)(?:admin|auth|otp|tokens?|sessions?|sign-?out|logout|callback|verify|refresh|reconcile|sweep|tick|checkout|payments?|chargebee|mcp)(?:[/.;-]|$)/i;
const forbiddenProcedure = /(?:^|[./,])(?:signIn|signOut|logout|login|send|verify|consume|redeem|refresh|revoke|reset|create|update|delete|remove|apply|checkout|mutate)(?:[A-Z_./,-]|$)/;
const forbiddenQuery = /^(?:token|code|otp|password|secret|session|access_token|refresh_token|id_token|authorization|redirect|redirect_uri|callback)$/i;
const assetPath = /\.(?:css|js|mjs|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico)(?:$)/i;

export function allowedBrowserRequest({ method, url, navigation } = {}) {
  if (!["GET", "HEAD"].includes(method) || typeof url !== "string" || typeof navigation !== "boolean") return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || unsafeCharacters.test(url)) return false;
  if (parsed.origin !== ORIGIN) {
    return !navigation && parsed.protocol === "https:" && safeJobDestination(url) && (assetPath.test(parsed.pathname)
      || (parsed.hostname === "fonts.googleapis.com" && /^\/css2?$/.test(parsed.pathname)));
  }
  try {
    const decoded = new URL(decodedTarget(url), ORIGIN);
    const paths = decoded.pathname.startsWith("/api/trpc/")
      ? decoded.pathname.slice("/api/trpc/".length).split(",").map(procedure => procedure === "auth.me" ? "/" : `/${procedure}`)
      : [decoded.pathname];
    if (paths.some(path => forbiddenPath.test(path) || forbiddenProcedure.test(path))) return false;
    if ([...decoded.searchParams.keys()].some(key => forbiddenQuery.test(key))) return false;
    // These are direct discovery/refresh surfaces, not the company's normal jobs read.
    return !["/api/careers-site", "/api/discovered-companies/jobs"].includes(decoded.pathname);
  } catch { return false; }
}

// Reuse the wire schemas, tightening their old expand/contract allowances for
// new proof. Listing does not expose presence, availability or routing counts.
const listedCompanySchema = publicCompanySchema.omit({ openToReferrals: true, referrerPresence: true }).strict();
const directorySchema = companyDirectoryResponseSchema.omit({ openCount: true })
  .extend({ companies: z.array(listedCompanySchema) }).strict();
const detailSchema = companyDetailResponseSchema.extend({
  company: publicCompanySchema.omit({ openToReferrals: true }).required({ referrerPresence: true }).strict(),
}).strict();

function sameMetadata(listed, detail) {
  const sorted = values => values.map(fold).sort().join("\u0000");
  return ["slug", "name", "initials", "location", "blurb"].every(key => listed[key] === detail[key])
    && fold(listed.industry) === fold(detail.industry)
    && sorted(listed.functions) === sorted(detail.functions) && sorted(listed.domains) === sorted(detail.domains);
}

function related(target, candidate) {
  return target.slug !== candidate.slug && Boolean(fold(target.industry))
    && fold(target.industry) === fold(candidate.industry)
    && target.functions.some(left => candidate.functions.some(right => fold(left) === fold(right)));
}

function safeJobDestination(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, "");
    return !unsafeCharacters.test(value) && !url.username && !url.password
      && ["http:", "https:"].includes(url.protocol) && host.includes(".")
      && !/^[\d.]+$/.test(host) && !host.includes(":")
      && !/(?:^|\.)(?:localhost|local|internal)$/.test(host)
      && (url.origin !== ORIGIN || allowedBrowserRequest({ method: "GET", url: value, navigation: true }));
  } catch { return false; }
}

function safeCompanies(companies, targetSlug) {
  return companies.length > 0 && companies.every(company => company.slug !== targetSlug
    && company.jobs.every(job => safeJobDestination(job.applyUrl)));
}

async function readEvidence(read, path) {
  try { return await read(path); } catch { fail("invalid_live_evidence"); }
}

export async function findMeanwhilePair(read, nowMs = Date.now()) {
  if (typeof read !== "function" || !Number.isFinite(nowMs)) fail("invalid_live_evidence");
  const reply = await readEvidence(read, "/api/companies");
  const directory = directorySchema.safeParse(reply?.body);
  if (reply?.status !== 200 || !directory.success) fail("invalid_live_evidence");
  const listed = new Map(directory.data.companies.map(company => [company.slug, company]));
  if (listed.size !== directory.data.companies.length) fail("invalid_live_evidence");
  const details = new Map();
  async function detail(slug) {
    if (details.has(slug)) return details.get(slug);
    const response = await readEvidence(read, `/api/companies/${slug}`);
    const parsed = detailSchema.safeParse(response?.body);
    if (response?.status !== 200 || !parsed.success || !sameMetadata(listed.get(slug), parsed.data.company)) fail("invalid_live_evidence");
    details.set(slug, parsed.data.company);
    return parsed.data.company;
  }
  for (const target of listed.values()) {
    if (!directory.data.companies.some(candidate => related(target, candidate))) continue;
    if ((await detail(target.slug)).referrerPresence !== "none") continue;
    const response = await readEvidence(read, `/api/companies/${target.slug}/similar?q=&loc=`);
    if (response?.status === 404) fail("feature_off");
    const parsed = similarCompaniesResponseSchema.safeParse(response?.body);
    if (response?.status !== 200 || typeof response.cacheControl !== "string"
      || !response.cacheControl.split(",").some(value => fold(value) === "no-store") || !parsed.success) fail("invalid_live_evidence");
    const { companies } = parsed.data;
    if (!companies.length) continue;
    if (!safeCompanies(companies, target.slug)) fail("invalid_live_evidence");
    for (const company of companies) {
      const metadata = listed.get(company.slug);
      const syncedAt = Date.parse(company.syncedAt);
      if (!metadata || metadata.name !== company.name || !related(target, metadata)
        || !Number.isFinite(syncedAt) || syncedAt < nowMs - SIMILAR_SOURCE_MAX_AGE_MS || syncedAt > nowMs
        || (await detail(company.slug)).referrerPresence !== "present") fail("invalid_live_evidence");
    }
    return { target: { slug: target.slug, name: target.name }, companies };
  }
  fail("no_live_eligible_alternative");
}

const pairSchema = z.strictObject({
  target: publicCompanySchema.pick({ slug: true, name: true }).strict(),
  companies: similarCompaniesResponseSchema.shape.companies,
}).superRefine((pair, context) => {
  const suggestions = similarCompaniesResponseSchema.safeParse({ companies: pair.companies });
  if (!suggestions.success || !safeCompanies(pair.companies, pair.target.slug)) context.addIssue({ code: "custom", message: "invalid_pair" });
});
const artifactSchema = z.string().trim().min(1).refine(value => !/[\u0000-\u001f\u007f]/u.test(value));
// Consumed-field projections let the runner attach sanitized diagnostics without
// allowing any of those extra fields to substitute for required evidence.
const stepSchema = z.object({
  audience: z.enum(AUDIENCES), width: z.union([z.literal(320), z.literal(390), z.literal(1280)]),
  scenario: z.enum(SCENARIOS), status: z.literal(200),
  captures: z.array(artifactSchema).min(1), snapshots: z.array(artifactSchema).min(1), fails: z.array(z.string()).length(0),
});
const summarySchema = z.object({
  release: z.object({ api: z.string().refine(isSha), web: z.string().refine(isSha) }),
  stableRelease: z.literal(true), signIn: z.object({ ok: z.literal(true), identityVerified: z.literal(true) }),
  pair: pairSchema, steps: z.array(stepSchema), failureCode: z.null(),
});

export function completenessProblems(summary) {
  const parsed = summarySchema.safeParse(summary);
  if (!parsed.success) return ["Incomplete canonical Meanwhile evidence"];
  const counts = new Map();
  const artifacts = new Set();
  for (const step of parsed.data.steps) {
    const key = `${step.audience}:${step.width}:${step.scenario}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const artifact of [...step.captures, ...step.snapshots]) {
      if (artifacts.has(artifact)) return ["Incomplete canonical Meanwhile evidence"];
      artifacts.add(artifact);
    }
  }
  for (const audience of AUDIENCES) for (const { width } of VIEWPORTS) for (const scenario of SCENARIOS) {
    if (counts.get(`${audience}:${width}:${scenario}`) !== 1) return ["Incomplete canonical Meanwhile evidence"];
  }
  return [];
}
