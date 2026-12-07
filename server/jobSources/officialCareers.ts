import type { DiscoveredCompanyRef } from "../../shared/discoveredJobs";
import type { BoardIo, BoardProbe } from "../discoveredJobBoards";
import { careerBoardFound, careerTargetOf, probeCareerBoard, type CareerTarget } from "./careerBoards";
import { pageLinks, parseCareerPage } from "./careerPage";
import { permittedCareerRead } from "./careerRead";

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
        if (page.reason !== "refused_host" && !(page.reason === "http_error" && page.status === 404) && page.reason !== "unsafe_destination" && page.reason !== "redirect_refused") {
          incomplete = true;
          emit({ status: "failed", reason: page.reason });
        }
        return;
      }
      if (!("text" in page)) return;
      const board = parseCareerPage(page.text, url, Date.now(), company);
      const origin = new URL(url).origin;
      const token = company.domain.split(".")[0] ?? "";
      if (/https:\/\/[^/"'\s]+\.recruiteecdn\.com\//i.test(page.text)) targets.set(origin, { provider: "recruitee", token, boardUrl: origin, officialLink: true });
      if (/https:\/\/[^/"'\s]+\.teamtailor-cdn\.com\//i.test(page.text)) targets.set(origin, { provider: "teamtailor", token, boardUrl: origin, officialLink: true });
      if (board.jobs.length) {
        structuredUrl ??= url;
        for (const job of board.jobs) structured.set(job.applyUrl, job);
      }
      for (const link of pageLinks(page.text, url)) {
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
