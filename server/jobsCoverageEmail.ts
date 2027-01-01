import { JOBS_COVERAGE_PROVENANCE, jobsCoverageReportSchema } from "../shared/jobsCoverage";

/** The email boundary accepts only a complete aggregate contract; invalid data is visibly unavailable. */
export function formatJobsCoverageEmail(input?: object): string {
  const parsed = jobsCoverageReportSchema.safeParse(input);
  if (!parsed.success) return "Jobs coverage: unavailable. The coverage snapshot could not be read or validated; no coverage counts are reported.";
  const report = parsed.data;
  const lines = [
    "Jobs coverage", `Snapshot: ${report.generatedAt} · current normalized stored catalog.`,
    `Search cohort: prior full UTC week ${report.window.weekStart} to ${report.window.weekEndExclusive} (exclusive), compared with current matching lists.`,
    JOBS_COVERAGE_PROVENANCE.freshness,
  ];
  const catalog = report.catalog;
  if (catalog.state === "unavailable") lines.push("Catalog: unavailable. Open jobs, readable companies, countries and provider source counts could not be established.");
  else {
    lines.push(`Open jobs: ${catalog.openJobs}`, `Readable companies: ${catalog.readableCompanies}`, `Fresh matching companies: ${catalog.freshMatchingCompanies}`,
      `Read in time but count disagrees: ${catalog.countMismatchCompanies}`, `Due and not swept: ${catalog.dueNotSweptCompanies}`,
      `Countries: ${catalog.countries.length}`, `Jobs without a resolved country: ${catalog.jobsWithoutCountry}`,
      `Stored successful reads: ${catalog.oldestReadAt ?? "none"} to ${catalog.newestReadAt ?? "none"}.`, JOBS_COVERAGE_PROVENANCE.countries);
    for (const country of catalog.countries) lines.push(`${country.code} · ${country.name}: ${country.openJobs} open jobs`);
    lines.push("Currently failing sources / registered sources by provider:");
    if (catalog.providers.length === 0) lines.push("No registered sources.");
    for (const provider of catalog.providers) lines.push(`${provider.provider}: ${provider.currentlyFailingSources}/${provider.sources}`);
  }
  lines.push("Historical read attempts and failure rates: unavailable.");
  const top = report.topSearched;
  lines.push("Search coverage sample: up to 1,000 most-searched companies; current aliases are merged before ranking, and companies without a readable list stay in the denominator.");
  if (top.state === "ok") lines.push(`Fresh matching companies among the searched sample: ${top.matchingCompanies}/${top.sampleSize} (${Number((top.share * 100).toFixed(2))}%).`);
  else {
    const explanation = {
      disabled: "Search collection is disabled; no searched-company share is reported.",
      collecting: "The full week is still collecting; no searched-company share is reported.",
      empty: "There were no recorded company resolutions in the full week; no searched-company share is reported.",
      unavailable: "Search coverage is unavailable; no searched-company share is reported.",
    };
    lines.push(explanation[top.state]);
  }
  return lines.join("\n");
}
