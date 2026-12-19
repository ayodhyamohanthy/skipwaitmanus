import type { DiscoveredCompanyRef } from "../../shared/discoveredJobs";
import type { BoardIo, BoardProbe } from "../discoveredJobBoards";
import { careerBoardFound, careerTargetOf, probeCareerBoard, type CareerTarget } from "./careerBoards";
import { pageLinks, parseCareerPage } from "./careerPage";
import { permittedCareerRead } from "./careerRead";

/** The company's own site answered that it will not serve this page to us: 401, 403 and 451 refuse, 404 and 410 have nothing. */
const REFUSED_OR_MISSING = new Set([401, 403, 404, 410, 451]);
/**
 * D-500: a guessed official page that answered, for good, that there is nothing here for us to read: robots.txt
 * disallows it, the host does not resolve or redirects, or the site refuses our crawler (a 403 on robots.txt, as
 * www.swiggy.com answers). A retry cannot change any of these, so the page is skipped and the lookup settles on
 * the boards that did answer. Only a read a retry could fix (a timeout, a 5xx, a broken page) leaves it "degraded".
 */
export function nothingToReadHere(page: { reason: string; status?: number }): boolean {
  if (page.reason === "refused_host" || page.reason === "unsafe_destination" || page.reason === "redirect_refused") return true;
  return page.reason === "http_error" && page.status !== undefined && REFUSED_OR_MISSING.has(page.status);
}

export async function probeOfficialCareers(io: BoardIo, company: DiscoveredCompanyRef, onProbe: (probe: BoardProbe) => void = () => undefined): Promise<BoardProbe[]> {
  const results: BoardProbe[] = [];
  const emit = (probe: BoardProbe) => { results.push(probe); onProbe(probe); };
  const visited = new Set<string>();
  const queue = [`https://${company.domain}/careers`, `https://www.${company.domain}/careers`, `https://jobs.${company.domain}/`, `https://careers.${company.domain}/`];
  const targets = new Map<string, CareerTarget>();
  const structured = new Map<string, ReturnType<typeof parseCareerPage>["jobs"][number]>();
  let structuredUrl: string | undefined;
  let incomplete = false;
  while (queue.length && visited.size < 7) {
    const batch = queue.splice(0, Math.min(4, 7 - visited.size)).filter(url => !visited.has(url));
    batch.forEach(url => visited.add(url));
    await Promise.all(batch.map(async url => {
    try {
      const page = await permittedCareerRead(io, url, "text");
      if (!page.ok) {
        // The official address sends visitors to another site. That page is never read, but when the address is a
        // careers board, the company itself has named its board.
        const elsewhere = page.reason === "redirect_refused" && "location" in page ? page.location : undefined;
        const target = elsewhere ? careerTargetOf(elsewhere) : null;
        if (target) targets.set(target.boardUrl, { ...target, officialLink: true });
        if (!nothingToReadHere(page)) {
          incomplete = true;
          emit({ status: "failed", reason: page.reason });
        }
        return;
      }
      if (!("text" in page)) return;
      // After a same-site redirect (/careers -> /careers/), links are relative to the page that answered.
      const base = "finalUrl" in page && typeof page.finalUrl === "string" ? page.finalUrl : url;
      const board = parseCareerPage(page.text, base, Date.now(), company);
      const origin = new URL(base).origin;
      const token = company.domain.split(".")[0] ?? "";
      if (/https:\/\/[^/"'\s]+\.recruiteecdn\.com\//i.test(page.text)) targets.set(origin, { provider: "recruitee", token, boardUrl: origin, officialLink: true });
      if (/https:\/\/[^/"'\s]+\.teamtailor-cdn\.com\//i.test(page.text)) targets.set(origin, { provider: "teamtailor", token, boardUrl: origin, officialLink: true });
      if (board.jobs.length) {
        structuredUrl ??= base;
        for (const job of board.jobs) structured.set(job.applyUrl, job);
      }
      for (const link of pageLinks(page.text, base)) {
        const target = careerTargetOf(link);
        if (target) { targets.set(target.boardUrl, { ...target, officialLink: true }); continue; }
        const parsed = new URL(link);
        if ((parsed.hostname === company.domain || parsed.hostname.endsWith(`.${company.domain}`)) && /\/(?:careers?|jobs|open-roles)(?:\/|$)/i.test(parsed.pathname) && !parsed.search && !visited.has(link) && !queue.includes(link)) {
          if (queue.length < 7) queue.push(link);
          else incomplete = true;
        }
      }
    } catch { incomplete = true; emit({ status: "failed", reason: "invalid_payload" }); }
    }));
  }
  // Emit one complete structured board; a first page must never win the lookup race.
  if (queue.some(url => !visited.has(url))) incomplete = true;
  if (structuredUrl) {
    if (incomplete) emit({ status: "failed", reason: "incomplete_career_pages" });
    else emit(careerBoardFound({ provider: "schema", boardUrl: structuredUrl }, { jobs: Array.from(structured.values()) }, company));
  }
  const boards = await Promise.all(Array.from(targets.values()).slice(0, 4).map(async target => { const probe = await probeCareerBoard(io, target, company); onProbe(probe); return probe; }));
  return [...results, ...boards];
}
