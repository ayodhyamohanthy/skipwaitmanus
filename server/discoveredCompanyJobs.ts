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
import { BOARD_TOKEN, guardedBoardIo, probeBoard, type BoardEvidence, type BoardIo, type BoardProbe, type BoardTarget } from "./discoveredJobBoards";
import { careerTargets, probeCareerBoard } from "./jobSources/careerBoards";
import { probeOfficialCareers } from "./jobSources/officialCareers";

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
const SECOND_LEVEL_SUFFIX = /^(?:co|com|net|org|gov|edu|ac|ltd|plc)\.[a-z]{2}$/;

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
  const labels = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "").split(".");
  const keep = labels.length >= 3 && SECOND_LEVEL_SUFFIX.test(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.slice(-keep).join(".");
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

export type DiscoveredJobsDeps = { io?: BoardIo; now?: () => number; deadlineMs?: number };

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
}

const answer = (company: DiscoveredCompanyRef, at: number, rest: Pick<HeldBoard, "state" | "source" | "jobs" | "total">): HeldBoard =>
  ({ ...rest, company: { name: company.name, domain: company.domain }, checkedAt: new Date(at).toISOString() });

export function lookupDiscoveredCompanyJobs(company: DiscoveredCompanyRef, deps: DiscoveredJobsDeps = {}): Promise<HeldBoard> {
  const now = deps.now ?? (() => Date.now());
  const at = now();
  const key = `${company.domain}|${nameWords(company.name).join(" ")}`;
  const held = cache.get(key);
  if (held && at - held.at < DISCOVERED_JOBS_CACHE_TTL_MS) return Promise.resolve(held.answer);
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
  const rawExtraIo = io.careerIo ?? io;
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
  const all = Promise.all([
    ...targets.map((target, index) => probeBoard(io, target).then(probe => { settled[index] = probe; foundBoard(probe); })),
    ...extraTargets.map(target => probeCareerBoard(extraIo, target, company).then(probe => { extra.push(probe); foundBoard(probe); })),
    probeOfficialCareers(extraIo, company, probe => { extra.push(probe); foundBoard(probe); }).then(() => { officialSettled = true; }),
  ]);
  await Promise.race([all, deadline, firstBoard]);
  stopped = true;
  clearTimeout(timer);
  // Preserve legacy provider order, but an empty older tenant never hides a populated verified board.
  const candidates = [
    ...settled.flatMap((probe, index) => probe?.status === "found" && boardBelongsTo(probe.evidence, targets[index].token, company) ? [probe] : []),
    ...extra.flatMap(probe => {
      if (probe.status !== "found") return [];
      const token = extraTargets.find(target => target.provider === probe.provider && target.boardUrl === probe.boardUrl)?.token ?? "";
      return boardBelongsTo(probe.evidence, token, company) ? [probe] : [];
    }),
  ];
  const selected = candidates.find(probe => probe.jobs.length > 0) ?? candidates[0];
  if (selected) {
    const { jobs, total } = holdJobs(selected.provider, selected.jobs);
    return answer(company, at, { state: "listed", source: { provider: selected.provider, boardUrl: selected.boardUrl }, jobs, total });
  }
  const unsure = settled.some(probe => probe === undefined || probe.status === "failed") || extra.some(probe => probe.status === "failed") || extra.length < extraTargets.length || !officialSettled;
  return answer(company, at, { state: unsure ? "degraded" : "none", source: null, jobs: [], total: 0 });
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
