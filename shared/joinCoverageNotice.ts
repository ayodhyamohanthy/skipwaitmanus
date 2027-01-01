import { runtimeFlag } from "./runtimeFlag";

/**
 * JOIN-coverage-notice: a verified employee joining a company is an event the seekers waiting on that company can see,
 * and nothing told them. Owner-gated like every other built-and-off switch: the constant is the build default, the
 * Worker can override it from one environment variable, and it ships off until the owner has read the sentence.
 */
export const JOIN_COVERAGE_NOTICE_ENABLED = runtimeFlag("JOIN_COVERAGE_NOTICE_ENABLED", false);

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * What a seeker is told when a verified employee joins the company their open request waits on.
 *
 * Two sentences that state the join and stop. Do not smooth them into "we will let you know when they pick it up":
 * nothing promises that, the email leg is best-effort and may never arrive, and the claim has its own sentence in the
 * claim handler ("A verified employee ... claimed your private request"). "Nothing has been claimed yet" is what keeps
 * this notice from borrowing the claim's promise - a reader has to be able to tell the two events apart.
 */
export function joinCoverageNotice(companyLabel: string) {
  const company = companyLabel.trim() || "your target company";
  const title = `A verified employee just joined ${company}`;
  const body = `Your referral request at ${company} is waiting for them. Nothing has been claimed yet.`;
  return { title, body, subject: title, html: `<p>${escapeHtml(body)}</p>` };
}

/**
 * Who the join notice is for: the people with an open (pending) request at the company, one entry per person however many
 * requests they have there, never the employee who just joined. The database read hands over the rows; the rule that
 * decides who hears lives here so it can be read and tested without a database.
 */
export function seekersWithOpenRequests(
  rows: ReadonlyArray<{ userId: unknown; email?: string | null; status?: string | null; companyDomain?: string | null }>,
  options: { domains: readonly string[]; excludeUserId?: number },
): Array<{ userId: number; email: string | null }> {
  const domains = new Set(options.domains.map(domain => domain.trim().toLowerCase()).filter(Boolean));
  const byPerson = new Map<number, string | null>();
  for (const row of rows) {
    if (row.status !== "pending") continue;
    const domain = typeof row.companyDomain === "string" ? row.companyDomain.trim().toLowerCase() : "";
    if (domains.size > 0 && !domains.has(domain)) continue;
    const id = Number(row.userId);
    if (!Number.isInteger(id) || id <= 0 || id === options.excludeUserId || byPerson.has(id)) continue;
    byPerson.set(id, row.email ?? null);
  }
  return Array.from(byPerson, ([userId, email]) => ({ userId, email }));
}
