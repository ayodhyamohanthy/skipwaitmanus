// SEARCH-worldwide-company-jobs (D-423): a worldwide (discovered) company's open jobs, careers-page
// style. From the company's official domain and name, try the few board slugs it would use on
// Greenhouse, Ashby and Lever, keep only a board that proves it is the company's, and list its jobs
// newest first. Free, keyless public boards only (D-031, D-204); never an invented job.
//
// Ownership rule. A board is the company's when its own website (or, on Greenhouse, its job links)
// sits on the company's official domain, or when it calls itself by the company's name AND its slug
// is the company's own domain label. A namesake board under another slug is never shown.
//
// Honest failure: a board that failed or ran out of time makes the answer "degraded" (never cached,
// never "none"); "none" means every board answered and none is the company's.
import { getDomain } from "tldts";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";
import { assignJobLevel } from "../shared/jobLevel";
import { classifyJobFunction } from "../shared/jobFunctionClassifier";
import {
  DISCOVERED_JOBS_MAX,
  discoveredJobSchema,
  type DiscoveredCompanyRef,
  type DiscoveredJob,
  type DiscoveredJobProvider,
  type DiscoveredJobsResponse,
} from "../shared/discoveredJobs";
import { CAREERS_SITE_ENABLED } from "../shared/careersSite";
import { BOARD_TOKEN, guardedBoardIo, probeBoard, type BoardEvidence, type BoardIo, type BoardProbe, type BoardTarget } from "./discoveredJobBoards";
import { careerBoardFound, careerTargets, probeCareerBoard, MORE_CAREER_PROVIDERS, TERMS_FORBID_READING, type CareerTarget, type MoreCareerProvider } from "./jobSources/careerBoards";
import { probeOfficialCareers } from "./jobSources/officialCareers";
import { cachedCareersSite, careersSiteFor, memoIo, resetCareersSiteCache, type CareersSite } from "./careersSite";

export const DISCOVERED_JOBS_CACHE_VERSION = "v2";
export const DISCOVERED_JOBS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// Bounded memory: at most this many companies, each at most DISCOVERED_JOBS_MAX jobs.
export const DISCOVERED_JOBS_CACHE_MAX_KEYS = 100;
export const DISCOVERED_JOBS_DEADLINE_MS = 12_000;
/** Lookups reading boards at once; more answer "degraded" and the seeker can try again. */
export const DISCOVERED_JOBS_MAX_CONCURRENT = 4;
const MAX_TOKENS = 3;

/** Legal-form and filler words that do not change which company a name means. */
const NAME_FILLER = new Set([
  "the", "inc", "incorporated", "llc", "llp", "ltd", "limited", "plc", "corp", "corporation", "co", "company",
  "gmbh", "ag", "se", "sa", "sas", "nv", "bv", "ab", "asa", "oy", "oyj", "spa", "srl", "pte", "pty", "kk", "group", "holding", "holdings",
]);


/** The words of a company name that identify it, lowercase ASCII, legal forms dropped. */
export function nameWords(name: string): string[] {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/\./g, "")
    .split(/[^a-z0-9]+/).filter(word => word && !NAME_FILLER.has(word));
}
export const sameCompanyName = (a: string | undefined, b: string): boolean => {
  if (!a) return false;
  const key = nameWords(a).join("");
  return key.length > 0 && key === nameWords(b).join("");
};

/** The registrable domain of a host (example.co.uk, example.com), lowercase, no www. */
export function registrableDomain(host: string): string {
  return getDomain(host.toLowerCase().replace(/\.$/, ""), { allowPrivateDomains: true }) ?? "";
}
const hostOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try { return new URL(url).hostname; } catch { return undefined; }
};
const domainLabel = (domain: string): string => registrableDomain(domain).split(".")[0] ?? "";

/** Board slugs to try, most telling first: the domain label, then the name as one word and hyphenated. */
export function boardTokens(company: DiscoveredCompanyRef): string[] {
  const words = nameWords(company.name);
  const tokens = [domainLabel(company.domain), words.join(""), words.join("-")];
  return Array.from(new Set(tokens)).filter(token => token.length >= 2 && BOARD_TOKEN.test(token)).slice(0, MAX_TOKENS);
}

/** Every board read for a lookup: each slug on Greenhouse, Ashby and Lever; Lever EU for the first slug only. */
export function boardTargets(company: DiscoveredCompanyRef): BoardTarget[] {
  return boardTokens(company).flatMap((token, index) => [
    { provider: "greenhouse" as const, token },
    { provider: "ashby" as const, token },
    { provider: "lever" as const, token },
    ...(index === 0 ? [{ provider: "lever" as const, token, region: "eu" as const }] : []),
  ]);
}

/** The ownership rule above. */
export function boardBelongsTo(evidence: BoardEvidence, token: string, company: DiscoveredCompanyRef): boolean {
  const official = registrableDomain(company.domain);
  if (!official) return false;
  const website = hostOf(evidence.website);
  if (website && registrableDomain(website) === official) return true;
  if (evidence.jobHosts.some(host => registrableDomain(host) === official)) return true;
  return token === domainLabel(company.domain) && sameCompanyName(evidence.name, company.name);
}

function toDiscoveredJob(provider: DiscoveredJobProvider, job: NormalizedCatalogJob): DiscoveredJob | null {
  // The catalog's own classifiers (server/jobSources/sync.ts), so a level or function reads alike on both job lists.
  const parsed = discoveredJobSchema.safeParse({
    id: `${provider}:${job.externalId}`.slice(0, 200),
    title: job.title.trim().slice(0, 300),
    locations: Array.from(new Set(job.locations.map(place => place.trim().slice(0, 200)).filter(Boolean))).slice(0, 20),
    workMode: job.workMode,
    department: job.department?.trim().slice(0, 200) || null,
    level: assignJobLevel({ title: job.title, description: job.snippet, url: job.applyUrl }).level,
    jobFunction: classifyJobFunction(`${job.title} ${job.department ?? ""}`),
    applyUrl: job.applyUrl,
    publishedAt: job.publishedAt,
  });
  return parsed.success ? parsed.data : null;
}

/** A verified board's jobs, malformed entries dropped, newest first, held up to DISCOVERED_JOBS_MAX. */
export function holdJobs(provider: DiscoveredJobProvider, jobs: NormalizedCatalogJob[]): { jobs: DiscoveredJob[]; total: number } {
  const valid = jobs.map(job => toDiscoveredJob(provider, job)).filter((job): job is DiscoveredJob => job !== null);
  valid.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  return { jobs: valid.slice(0, DISCOVERED_JOBS_MAX), total: valid.length };
}

/** `careersSite` overrides CAREERS_SITE_ENABLED (tests): whether the lookup also checks the company's own site. */
export type DiscoveredJobsDeps = {
  io?: BoardIo;
  now?: () => number;
  deadlineMs?: number;
  careersSite?: boolean;
  /** Process-cache age ceiling, 0..DISCOVERED_JOBS_CACHE_TTL_MS (default); zero only joins fresh in-flight reads. */
  maxAgeMs?: number;
};

/** What a lookup holds for a company: its board and every job on it (the route serves pages of it). */
export type HeldBoard = Pick<DiscoveredJobsResponse, "state" | "company" | "source" | "total" | "checkedAt"> & { jobs: DiscoveredJob[] };

const cache = new Map<string, { at: number; answer: HeldBoard }>();
const inflight = new Map<string, Promise<HeldBoard>>();
let active = 0;

/** Test hook: forget cached answers between cases. */
export function resetDiscoveredJobsCache(): void {
  cache.clear();
  inflight.clear();
  active = 0;
  resetCareersSiteCache();
}

const answer = (company: DiscoveredCompanyRef, at: number, rest: Pick<HeldBoard, "state" | "source" | "jobs" | "total">): HeldBoard =>
  ({ ...rest, company: { name: company.name, domain: company.domain }, checkedAt: new Date(at).toISOString() });

export function lookupDiscoveredCompanyJobs(company: DiscoveredCompanyRef, deps: DiscoveredJobsDeps = {}): Promise<HeldBoard> {
  const maxAgeMs = deps.maxAgeMs === undefined ? DISCOVERED_JOBS_CACHE_TTL_MS : deps.maxAgeMs;
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0 || maxAgeMs > DISCOVERED_JOBS_CACHE_TTL_MS) {
    return Promise.reject(new RangeError("maxAgeMs must be finite and between 0 and DISCOVERED_JOBS_CACHE_TTL_MS"));
  }
  const now = deps.now ?? (() => Date.now());
  const at = now();
  const key = `${DISCOVERED_JOBS_CACHE_VERSION}|${company.domain}|${nameWords(company.name).join(" ")}`;
  const held = cache.get(key);
  if (held && maxAgeMs > 0 && at - held.at < maxAgeMs) {
    // An hourly careers refresh can replace or remove a held JobPosting list before its six-hour TTL.
    const site = (deps.careersSite ?? CAREERS_SITE_ENABLED) && held.answer.source?.provider === "schema"
      ? cachedCareersSite(company, at) : null;
    if (!site || site.checkedAt <= Date.parse(held.answer.checkedAt)) return Promise.resolve(held.answer);
    cache.delete(key);
  }
  const pending = inflight.get(key);
  if (pending) return pending;
  if (active >= DISCOVERED_JOBS_MAX_CONCURRENT) return Promise.resolve(answer(company, at, { state: "degraded", source: null, jobs: [], total: 0 }));
  active += 1;
  const run = readBoards(company, at, deps).then(result => {
    if (result.state !== "degraded") remember(key, at, result);
    return result;
  }).finally(() => { active -= 1; inflight.delete(key); });
  inflight.set(key, run);
  return run;
}

async function readBoards(company: DiscoveredCompanyRef, at: number, deps: DiscoveredJobsDeps): Promise<HeldBoard> {
  const io = deps.io ?? guardedBoardIo;
  const targets = boardTargets(company);
  const settled: (BoardProbe | undefined)[] = targets.map(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, deps.deadlineMs ?? DISCOVERED_JOBS_DEADLINE_MS); });
  // One request per URL for this lookup, shared by the official-careers probe and the careers-site check.
  const rawExtraIo = memoIo(io.careerIo ?? io);
  const end = Date.now() + (deps.deadlineMs ?? DISCOVERED_JOBS_DEADLINE_MS);
  let stopped = false;
  const canRead = () => !stopped && Date.now() < end;
  const extraIo: BoardIo = {
    json: (url, host) => !canRead() ? Promise.resolve({ ok: false, reason: "network_error" }) : rawExtraIo.json(url, host),
    text: (url, host) => !canRead() ? Promise.resolve({ ok: false, reason: "network_error" }) : rawExtraIo.text(url, host),
    leverPace: rawExtraIo.leverPace,
  };
  const extraTargets = careerTargets(boardTokens(company)[0] ?? "");
  const extra: BoardProbe[] = [];
  let officialSettled = false;
  let foundBoard: (probe: BoardProbe) => void = () => undefined;
  const firstBoard = new Promise<void>(resolve => {
    foundBoard = probe => {
      if (probe.status !== "found" || !probe.jobs.length) return;
      const token = extraTargets.find(target => target.provider === probe.provider && target.boardUrl === probe.boardUrl)?.token
        ?? targets.find(target => target.provider === probe.provider)?.token ?? "";
      if (boardBelongsTo(probe.evidence, token, company)) resolve();
    };
  });
  // SEARCH-careers-site-detect: the board the company's own careers page links is proven its own (D-424 (3)).
  const official: BoardProbe[] = [];
  const officialKeys = new Set<string>();
  let site: CareersSite | null = null;
  // On (CAREERS_SITE_ENABLED true, shared/careersSite.ts:12); while it is false the company's own site is not checked and the lookup is unchanged.
  const checkSite = deps.careersSite ?? CAREERS_SITE_ENABLED;
  let siteSettled = !checkSite;
  const all = Promise.all([
    ...targets.map((target, index) => probeBoard(io, target).then(probe => { settled[index] = probe; foundBoard(probe); })),
    ...extraTargets.map(target => probeCareerBoard(extraIo, target, company).then(probe => { extra.push(probe); foundBoard(probe); })),
    probeOfficialCareers(extraIo, company, probe => { extra.push(probe); foundBoard(probe); }).then(() => { officialSettled = true; }),
    ...(checkSite ? [careersSiteFor(company, { io: rawExtraIo, now: deps.now }).then(async found => {
      site = found;
      const probe = await probeDetectedBoard({ io, extraIo, site: found, company, targets, extraTargets, officialKeys });
      if (probe) { official.push(probe); foundBoard(probe); }
    }).catch(() => undefined).finally(() => { siteSettled = true; })] : []),
  ]);
  await Promise.race([all, deadline, firstBoard]);
  stopped = true;
  clearTimeout(timer);
  // Preserve legacy provider order, but an empty older tenant never hides a populated verified board.
  // A board the official careers page links comes first: it is the company's current board, even when empty.
  // P0-discovered-empty-board (D-500): an empty guessed board (such as apply.workable.com/microsoft or
  // /razorpay with 0 jobs and no link from the official careers page) is absent, never presented as the
  // company's board.
  const candidates = [
    ...official.flatMap(probe => probe.status === "found" ? [probe] : []),
    ...settled.flatMap((probe, index) => {
      if (probe?.status !== "found") return [];
      const officialLinked = officialKeys.has(guessKey(targets[index]));
      if (!officialLinked && probe.jobs.length === 0) return [];
      return officialLinked || boardBelongsTo(probe.evidence, targets[index].token, company) ? [probe] : [];
    }),
    ...extra.flatMap(probe => {
      if (probe.status !== "found") return [];
      const guessed = extraTargets.find(target => target.provider === probe.provider && target.boardUrl === probe.boardUrl);
      const officialLinked = Boolean(probe.officialLink) || !guessed || officialKeys.has(`${probe.provider}|${probe.boardUrl}`);
      if (!officialLinked && probe.jobs.length === 0) return [];
      const token = guessed?.token ?? "";
      return officialLinked || boardBelongsTo(probe.evidence, token, company) ? [probe] : [];
    }),
  ];
  const selected = candidates.find(probe => probe.jobs.length > 0) ?? candidates[0];
  const checked = site as CareersSite | null;
  if (selected) {
    const { jobs, total } = holdJobs(selected.provider, selected.jobs);
    // A list read from the company's own job pages is as old as the check that read it, never newer (D-452 (8)).
    const readAt = selected.provider === "schema" && checked?.schemaJobs && selected.boardUrl === checked.careersUrl ? checked.checkedAt : at;
    return answer(company, readAt, { state: "listed", source: { provider: selected.provider, boardUrl: selected.boardUrl }, jobs, total });
  }
  const unsure = settled.some(probe => probe === undefined || probe.status === "failed") || extra.some(probe => probe.status === "failed") || extra.length < extraTargets.length || !officialSettled
    || !siteSettled || checked?.state === "degraded" || official.some(probe => probe.status === "failed");
  return answer(company, at, { state: unsure ? "degraded" : "none", source: null, jobs: [], total: 0 });
}

const guessKey = (target: BoardTarget) => `${target.provider}|${target.token}|${target.region ?? ""}`;
const isMoreProvider = (provider: string): provider is MoreCareerProvider => (MORE_CAREER_PROVIDERS as readonly string[]).includes(provider);

/**
 * Read the board the careers-site check found on the company's own official page, or its JobPosting jobs. A board
 * the guesses already read is not read twice: it is marked official instead. Never-read providers stay unread.
 */
async function probeDetectedBoard(input: {
  io: BoardIo; extraIo: BoardIo; site: CareersSite; company: DiscoveredCompanyRef; targets: BoardTarget[]; extraTargets: CareerTarget[]; officialKeys: Set<string>;
}): Promise<BoardProbe | null> {
  const { io, extraIo, site, company, targets, extraTargets, officialKeys } = input;
  const board = site.board;
  if (board?.readable && board.slug && (board.provider === "greenhouse" || board.provider === "ashby" || board.provider === "lever")) {
    const target: BoardTarget = { provider: board.provider, token: board.slug, ...(board.region ? { region: board.region } : {}) };
    officialKeys.add(guessKey(target));
    if (targets.some(guess => guessKey(guess) === guessKey(target))) return null;
    const probe = await probeBoard(io, target);
    return probe.status === "found" ? { ...probe, evidence: { ...probe.evidence, website: `https://${company.domain}` } } : probe;
  }
  if (board?.readable && isMoreProvider(board.provider) && !TERMS_FORBID_READING.has(board.provider)) {
    const target: CareerTarget = { provider: board.provider, token: board.slug ?? domainLabel(company.domain), boardUrl: board.boardUrl, officialLink: true };
    officialKeys.add(`${target.provider}|${target.boardUrl}`);
    if (extraTargets.some(guess => guess.provider === target.provider && guess.boardUrl === target.boardUrl)) return null;
    return probeCareerBoard(extraIo, target, company);
  }
  if (site.schemaJobs?.length && site.careersUrl) return careerBoardFound({ provider: "schema", boardUrl: site.careersUrl }, { jobs: site.schemaJobs }, company);
  return null;
}

function remember(key: string, at: number, result: HeldBoard): void {
  cache.delete(key);
  cache.set(key, { at, answer: result });
  while (cache.size > DISCOVERED_JOBS_CACHE_MAX_KEYS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}
