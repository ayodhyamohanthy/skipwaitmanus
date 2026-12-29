import { flowBaselineSchema } from "../shared/flowBaseline";

const UNAVAILABLE = "Supply reading (D-064): unavailable. The flow-health baseline could not be read or validated; no supply counts are reported.";
const NOT_REPORTED = "not reported";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The founder's Monday D-064 supply reading for the ops email (D-064, D-018).
 * Aggregate counts and company domains only, from the validated flow-health
 * baseline; a count the baseline did not send says so and is never printed as zero.
 */
export function formatSupplyReadingEmail(input?: object): string {
  const parsed = flowBaselineSchema.safeParse(input);
  if (!parsed.success) return UNAVAILABLE;
  const baseline = parsed.data;
  const coverage = baseline.coverageSummary;
  const demand = baseline.demandSummary;
  const lines = [
    "Supply reading (D-064)",
    `Generated: ${baseline.generatedAt}. Companies outside operator and sandbox domains only.`,
    coverage ? `Verified companies: ${coverage.totalCompanies}` : `Verified companies: ${baseline.coverage.length} listed; the full count was not reported`,
    `Verified referrers: ${coverage?.totalVerifiedReferrers ?? NOT_REPORTED}`,
    `Available now: ${coverage?.totalAvailableReferrers ?? NOT_REPORTED}`,
    `Paused or full: ${coverage?.totalPausedOrFull ?? NOT_REPORTED}`,
    `Companies with 1+ / 2+ / 3+ available referrers: ${[coverage?.atOrAboveOneAvailable, coverage?.atOrAboveTwoAvailable, coverage?.atOrAboveThreeAvailable].map(count => count ?? NOT_REPORTED).join(" / ")}`,
  ];
  if (!demand) lines.push(`Companies with waiting demand: ${baseline.demand.length} listed; the full count was not reported`);
  else if (demand.totalCompanies > baseline.demand.length) {
    lines.push(`Companies with waiting demand: ${demand.totalCompanies} (showing the top ${baseline.demand.length} by waiting requests; ${demand.totalCompanies - baseline.demand.length} more are on the live panel)`);
  } else lines.push(`Companies with waiting demand: ${demand.totalCompanies}`);
  if (baseline.demand.length === 0) lines.push("Waiting demand: none.");
  for (const row of baseline.demand) {
    lines.push(`- ${row.companyDomain}: ${row.waitingAsks} waiting, oldest ${row.oldestWaitingDays} d, ${row.verifiedReferrers} verified, ${row.availableReferrers} available now, ${row.pausedOrFull} paused or full`);
  }
  lines.push(`External referrers active: ${baseline.externalReferrers.activeLast7Days} in the last 7 days, ${baseline.externalReferrers.activeInWindow} in the window`);
  const latency = baseline.decisionLatency;
  lines.push(latency.sampleSize === 0 || latency.medianHours === null
    ? "Median time to first decision: no referrer decision in the window yet."
    : `Median time to first decision: ${latency.medianHours} h (p90 ${latency.p90Hours === null ? NOT_REPORTED : `${latency.p90Hours} h`}, ${plural(latency.sampleSize, "ask", "asks")} with an accept, pass or decline)`);
  lines.push("Live panel: https://skipwait.me/admin/flow-health");
  return lines.join("\n");
}
