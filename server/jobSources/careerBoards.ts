import type { DiscoveredCompanyRef, DiscoveredJobProvider } from "../../shared/discoveredJobs";
import type { BoardIo, BoardProbe } from "../discoveredJobBoards";
import { parseBambooJobs, parseRecruiteeBoard, parseWorkableBoard, type CareerBoard } from "./careerJson";
import { parsePersonioBoard, parseTeamtailorBoard } from "./careerFeeds";
import { pageName } from "./careerPage";
import { ripplingBoard } from "./ripplingBoard";
import { permittedCareerRead } from "./careerRead";
import { isSourceAdmitted, refusedCareerHost } from "./sourceAdmission";
import { TEAMTAILOR_HOST_TOKEN } from "../../shared/boardDiscovery";
import { readCareerPageBoard } from "./providerPageFallback";

export const MORE_CAREER_PROVIDERS = ["workable", "personio", "bamboohr", "rippling", "teamtailor", "recruitee"] as const;
export type MoreCareerProvider = typeof MORE_CAREER_PROVIDERS[number];
/**
 * Providers whose terms forbid automated reading: still detected, parsers kept fixture-tested, never requested
 * (D-423; D-424 (4) keeps SmartRecruiters unread on the same ground).
 * BambooHR Terms §4.2 restricts robot/spider monitoring or copying of Service content.
 * Rippling Customer Terms §2.6 restrict automated systems and scraping (checked Dec 2 2026), whatever its robots.txt allows.
 */
export const TERMS_FORBID_READING: ReadonlySet<MoreCareerProvider> = new Set<MoreCareerProvider>(["bamboohr", "rippling"]);
export type CareerTarget = { provider: MoreCareerProvider; token: string; boardUrl: string; officialLink?: boolean };
const tokenPattern = /^[a-z0-9][a-z0-9-]{0,62}$/;
export function careerTargets(token: string): CareerTarget[] {
  // D-1025: a token containing a dot is the host where the postings live, and the feed is read from that origin -
  // Wise publishes on wise.jobs, Spendesk on career.spendesk.com, and neither has a provable teamtailor subdomain.
  if (TEAMTAILOR_HOST_TOKEN.test(token)) return [{ provider: "teamtailor", token, boardUrl: `https://${token}` }];
  if (!tokenPattern.test(token)) return [];
  return [
    { provider: "workable", token, boardUrl: `https://apply.workable.com/${token}/` },
    { provider: "personio", token, boardUrl: `https://${token}.jobs.personio.de` },
    { provider: "bamboohr", token, boardUrl: `https://${token}.bamboohr.com/careers` },
    { provider: "rippling", token, boardUrl: `https://ats.rippling.com/${token}/jobs` },
    { provider: "teamtailor", token, boardUrl: `https://${token}.teamtailor.com` },
    { provider: "recruitee", token, boardUrl: `https://${token}.recruitee.com` },
  ];
}
export function careerTargetOf(url: string): CareerTarget | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  let token = parts[0] ?? "";
  let provider: MoreCareerProvider | undefined;
  if (parsed.hostname === "apply.workable.com" && token !== "j") provider = "workable";
  if (parsed.hostname === "ats.rippling.com") provider = "rippling";
  for (const [kind, suffix] of [["personio", ".jobs.personio.de"], ["personio", ".jobs.personio.com"], ["bamboohr", ".bamboohr.com"], ["teamtailor", ".teamtailor.com"], ["recruitee", ".recruitee.com"]] as const) {
    if (parsed.hostname.endsWith(suffix)) { provider = kind; token = parsed.hostname.slice(0, -suffix.length); }
  }
  if (!provider || !tokenPattern.test(token)) return null;
  if (provider === "personio") return { provider, token, boardUrl: parsed.origin };
  return careerTargets(token).find(target => target.provider === provider) ?? null;
}
export const careerBoardFound = (target: { provider: DiscoveredJobProvider; boardUrl: string }, board: CareerBoard, company?: DiscoveredCompanyRef): Extract<BoardProbe, { status: "found" }> => {
  const jobHosts = new Set<string>();
  for (const job of board.jobs) {
    try { jobHosts.add(new URL(job.applyUrl).hostname.toLowerCase()); } catch { /* Invalid links supply no host evidence. */ }
  }
  return {
    status: "found", ...target, jobs: board.jobs, ...(company ? { officialLink: true } : {}),
    evidence: { name: board.name, website: company ? `https://${company.domain}` : board.website, jobHosts: Array.from(jobHosts) },
  };
};
/**
 * D-500: a first read that answers, for good, that no board is served at this address: robots.txt refuses us, the
 * feed is missing or gone, or the tenant's host redirects away (Recruitee sends every unknown tenant's robots.txt
 * to recruitee.com/careers_not_hosted). A retry cannot change any of these, so the board is absent. Reading them
 * as "failed" made the whole lookup "degraded" ("we couldn't reach the careers board just now") for every company
 * without a board, so the honest "none" answer and its request button were never reached.
 */
export function noBoardHere(response: { reason: string; status?: number }): boolean {
  if (response.reason === "refused_host" || response.reason === "redirect_refused") return true;
  return response.reason === "http_error" && (response.status === 404 || response.status === 410);
}
export async function probeCareerBoard(io: BoardIo, target: CareerTarget, company: DiscoveredCompanyRef): Promise<BoardProbe> {
  const probe = await readCareerBoard(io, target);
  if (probe.status !== "found" || !target.officialLink) return probe;
  return { ...probe, officialLink: true, evidence: { ...probe.evidence, website: `https://${company.domain}` } };
}
/** The host a target reads from: its board URL is the only place a target names where it goes. */
function careerTargetHost(target: CareerTarget): string {
  try { return new URL(target.boardUrl).host.toLowerCase(); } catch { return ""; }
}
/** Read a complete board and its own evidence; an official link never supplies identity here. */
export async function readCareerBoard(io: BoardIo, target: CareerTarget): Promise<BoardProbe> {
  const { provider, token } = target;
  if (!tokenPattern.test(token)) return { status: "failed", reason: "invalid_input" };
  // JOBS-crawl-delay (2 Jan 2027): a host whose own robots.txt refuses us is refused before any I/O, whatever provider
  // or token names it. The refusal list is keyed by host and a target carries its host only inside boardUrl, so that is
  // where the check reads it - checking target.host would silently compare against undefined and refuse nothing.
  if (refusedCareerHost(careerTargetHost(target))) return { status: "failed", reason: "refused_host" };
  // BambooHR and Rippling terms forbid automated reading (TERMS_FORBID_READING): no request, not even robots.txt.
  if (TERMS_FORBID_READING.has(provider)) return { status: "absent" };
  // D-524: an interface with no admission decision is denied before any provider I/O.
  if (!isSourceAdmitted(provider)) return { status: "failed", reason: "source_not_admitted" };
  let primary: CareerFeedResult;
  try { primary = await readCareerBoardFeed(io, target); }
  catch { primary = { status: "failed", reason: "invalid_payload" }; }
  if (primary.status === "found") return primary.probe;
  if (primary.status === "absent" && primary.skipFallback) return { status: "absent" };
  const second = await readCareerPageFallback(io, target);
  if (second) return second;
  return primary.status === "absent" ? { status: "absent" } : { status: "failed", reason: primary.reason };
}

type CareerFeedResult =
  | { status: "found"; probe: Extract<BoardProbe, { status: "found" }> }
  | { status: "absent"; skipFallback: boolean }
  | { status: "failed"; reason: string };

async function readCareerPageFallback(io: BoardIo, target: CareerTarget): Promise<Extract<BoardProbe, { status: "found" }> | null> {
  try {
    const page = await readCareerPageBoard(io, target.boardUrl);
    return page.ok ? careerBoardFound(target, page.board) : null;
  } catch {
    return null;
  }
}

async function readCareerBoardFeed(io: BoardIo, target: CareerTarget): Promise<CareerFeedResult> {
  const { provider, token, boardUrl } = target;
  try {
    const origin = new URL(boardUrl).origin;
    const feed = provider === "workable" ? `https://apply.workable.com/api/v1/widget/accounts/${token}`
      : provider === "personio" ? `${origin}/xml?language=en`
      : provider === "rippling" ? `https://ats.rippling.com/api/v1/board/${token}/jobs`
      : provider === "teamtailor" ? `${origin}/jobs.rss` : `${origin}/api/offers/`;
    const xml = provider === "personio" || provider === "teamtailor";
    const response = await permittedCareerRead(io, feed, xml ? "text" : "json");
    if (!response.ok) {
      // A redirect or robots refusal is the site's answer to us; a second route on the same host does not retry it.
      if (noBoardHere(response)) {
        return { status: "absent", skipFallback: response.reason === "refused_host" || response.reason === "redirect_refused" };
      }
      return { status: "failed", reason: response.reason };
    }
    let board: CareerBoard;
    if (xml && "text" in response) board = provider === "personio" ? parsePersonioBoard(response.text, origin) : parseTeamtailorBoard(response.text);
    else if ("payload" in response) {
      if (provider === "rippling") {
        const result = await ripplingBoard(io, response.payload, token);
        if ("status" in result) {
          if (result.status === "found") return { status: "found", probe: result };
          return result.status === "absent" ? { status: "absent", skipFallback: false } : { status: "failed", reason: result.reason };
        }
        board = result;
      } else board = provider === "workable" ? parseWorkableBoard(response.payload)
        : provider === "recruitee" ? parseRecruiteeBoard(response.payload)
        : { jobs: parseBambooJobs(response.payload, origin) };
    } else return { status: "failed", reason: "invalid_payload" };
    if (provider === "teamtailor") {
      let pageSize = board.jobs.length;
      const seen = new Set(board.jobs.map(job => job.applyUrl));
      while (pageSize === 100) {
        if (board.jobs.length >= 10_000) return { status: "failed", reason: "over_cap" };
        const next = await permittedCareerRead(io, `${feed}?offset=${board.jobs.length}`, "text");
        if (!next.ok) return { status: "failed", reason: next.reason };
        if (!("text" in next)) return { status: "failed", reason: "invalid_payload" };
        const page = parseTeamtailorBoard(next.text);
        if (page.name !== board.name || page.jobs.some(job => seen.has(job.applyUrl))) return { status: "failed", reason: "incomplete_career_feed" };
        for (const job of page.jobs) seen.add(job.applyUrl);
        board.jobs.push(...page.jobs);
        pageSize = page.jobs.length;
      }
    }
    if (!target.officialLink && board.jobs.length === 0) return { status: "absent", skipFallback: true };
    if (!board.name && !target.officialLink) {
      const page = await permittedCareerRead(io, boardUrl, "text");
      if (!page.ok || !("text" in page)) return { status: "failed", reason: "evidence_unavailable" };
      board.name = pageName(page.text);
    }
    return { status: "found", probe: careerBoardFound(target, board) };
  } catch { return { status: "failed", reason: "invalid_payload" }; }
}
