// A role title read off a posting page is only worth showing when it is the
// role. Pages we could not really read answer with their own titles ("Careers",
// "Just a moment…", "Page not found"), and a wrong title costs more trust than
// no title, so anything doubtful is dropped.
const MAX_LENGTH = 120;
const MIN_LENGTH = 3;

/** Titles of pages that are not one job: indexes, blocks, sign-in walls and errors. */
const NOT_A_ROLE =
  /\b(careers?|open (?:roles|positions|jobs)|current openings|job (?:search|openings|listings?|board)|jobs? at|all jobs|search jobs|search results|join (?:us|our team)|work with us|page not found|not found|404|access denied|forbidden|just a moment|attention required|are you (?:a )?(?:human|robot)|verify you are human|security check|sign in|log ?in|error|home ?page)\b/i;

const SEPARATOR = /\s+[|·•–—-]\s+/;

const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

function companyLabels(company: { name?: string | null; domain?: string | null }): Set<string> {
  const labels = new Set<string>();
  if (company.name) labels.add(fold(company.name));
  if (company.domain) {
    labels.add(fold(company.domain));
    const first = company.domain.split(".")[0];
    if (first) labels.add(fold(first));
  }
  labels.delete("");
  return labels;
}

/** The role as a person would say it, or null when the text is not clearly one role. */
export function cleanRoleTitle(raw: string | null | undefined, company: { name?: string | null; domain?: string | null } = {}): string | null {
  if (typeof raw !== "string") return null;
  let title = raw.replace(/\s+/g, " ").trim();
  if (!title) return null;

  // Greenhouse and friends: "Job Application for Staff Engineer at Acme".
  title = title.replace(/^job application for\s+/i, "");

  const labels = companyLabels(company);
  const isCompany = (part: string) => labels.has(fold(part));

  // "Staff Engineer - Payments | Acme": keep the role, drop the site's own name.
  const parts = title.split(SEPARATOR).map((part) => part.trim()).filter(Boolean);
  const kept = parts.filter((part) => !isCompany(part) && !NOT_A_ROLE.test(part));
  if (kept.length === 0) return null;
  title = kept.join(" - ");

  // "Staff Engineer at Acme" when Acme is the company we already name.
  const at = title.match(/^(.*\S)\s+at\s+(\S.*)$/i);
  if (at && at[1] && at[2] && isCompany(at[2])) title = at[1];

  title = title.trim();
  if (title.length < MIN_LENGTH || title.length > MAX_LENGTH) return null;
  if (NOT_A_ROLE.test(title) || isCompany(title)) return null;
  return title;
}
