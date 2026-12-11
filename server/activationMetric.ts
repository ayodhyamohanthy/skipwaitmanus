import {
  activationCompletedWeek, activationMetricExportSchema, activationMetricReportSchema,
  type ActivationMetricCohort, type ActivationMetricEvent, type ActivationMetricExport,
  type ActivationMetricReport, type ActivationMetricUnavailableReason, type ActivationMetricWeek,
} from "../shared/activationMetric";

type EvidenceReader = (week: ActivationMetricWeek) => Promise<object | string | null>;
interface FirstMoments { visit: number | null; action: number | null }

function unavailable(now: Date, reason: ActivationMetricUnavailableReason, source: ActivationMetricReport["source"] = null,
  history: ActivationMetricReport["history"] = "unavailable"): ActivationMetricReport {
  return activationMetricReportSchema.parse({
    version: 1, ...activationCompletedWeek(now), source, history, status: "unavailable", reason,
    seeker: null, referrer: null,
  });
}

function cohort(snapshot: ActivationMetricExport, audience: ActivationMetricEvent["audience"], start: number, end: number): ActivationMetricCohort {
  // Any explicit refusal/revocation or operator witness excludes the whole subject,
  // including a different audience. Never convert operational audit rows to consent.
  const excluded = new Set(snapshot.events.filter(event => !event.analyticsConsent || event.population === "operator" ||
    (snapshot.source === "consented_export" && event.population === "sandbox")).map(event => event.subjectKey));
  const people = new Map<string, FirstMoments>();
  for (const event of snapshot.events) {
    if (event.audience !== audience || excluded.has(event.subjectKey)) continue;
    const person = people.get(event.subjectKey) ?? { visit: null, action: null };
    const time = Date.parse(event.occurredAt);
    if (event.kind === "first_visit") person.visit = person.visit === null ? time : Math.min(person.visit, time);
    else person.action = person.action === null ? time : Math.min(person.action, time);
    people.set(event.subjectKey, person);
  }
  let visitors = 0;
  const durations: number[] = [];
  for (const { visit, action } of Array.from(people.values())) {
    if (visit === null || visit < start || visit >= end) continue;
    visitors += 1;
    if (action !== null && action >= visit && action < end) durations.push(action - visit);
  }
  durations.sort((a, b) => a - b);
  const middle = Math.floor(durations.length / 2);
  const median = durations.length === 0 ? null : durations.length % 2 === 1
    ? durations[middle] : durations[middle - 1] / 2 + durations[middle] / 2;
  return {
    visitors, activatedVisitors: durations.length,
    activationRate: visitors === 0 ? null : durations.length / visitors,
    medianTimeToActivationMs: median,
  };
}

/** Offline read-only report; caller supplies existing explicitly consented evidence. */
export function buildActivationMetricReport(input: object, now: Date): ActivationMetricReport {
  const snapshot = activationMetricExportSchema.parse(input);
  const week = activationCompletedWeek(now);
  if (snapshot.observedThrough > week.generatedAt) throw new Error("Future activation observation watermark");
  if (snapshot.history !== "complete") return unavailable(now, "incomplete_history", snapshot.source, "partial");
  if (snapshot.observedThrough < week.weekEndExclusive) return unavailable(now, "incomplete_window", snapshot.source, "complete");
  const receipts = new Map<string, string>();
  for (const event of snapshot.events) {
    const serialized = JSON.stringify(event);
    const previous = receipts.get(event.eventId);
    if (previous !== undefined && previous !== serialized) throw new Error("Conflicting activation event receipt");
    receipts.set(event.eventId, serialized);
  }
  const start = Date.parse(week.weekStart), end = Date.parse(week.weekEndExclusive);
  return activationMetricReportSchema.parse({
    version: 1, ...week, source: snapshot.source, history: "complete", status: "ok", reason: null,
    seeker: cohort(snapshot, "seeker", start, end), referrer: cohort(snapshot, "referrer", start, end),
  });
}

/** Reader errors and invalid exports become closed failure codes, never private provider messages. */
export function createActivationMetricReporter({ read }: { read: EvidenceReader }) {
  return async (now: Date): Promise<ActivationMetricReport> => {
    const week = activationCompletedWeek(now);
    let evidence: object | string | null;
    try { evidence = await read(week); } catch { return unavailable(now, "source_unavailable"); }
    if (evidence === null) return unavailable(now, "source_unavailable");
    try { return buildActivationMetricReport(typeof evidence === "string" ? JSON.parse(evidence) : evidence, now); }
    catch { return unavailable(now, "invalid_source"); }
  };
}

/** Text for the existing Monday report; this function never sends email or writes state. */
export function formatActivationMetricSummary(input: ActivationMetricReport): string {
  const report = activationMetricReportSchema.parse(input);
  const period = `${report.weekStart.slice(0, 10)}–${report.weekEndExclusive.slice(0, 10)} UTC`;
  if (report.status !== "ok" || report.seeker === null || report.referrer === null) {
    return `Activation ${period}: unavailable (${report.reason}, history: ${report.history}); no measured baseline.`;
  }
  const describe = (value: ActivationMetricCohort) => {
    const rate = value.activationRate === null ? "n/a" : `${(value.activationRate * 100).toFixed(1)}%`;
    const median = value.medianTimeToActivationMs === null ? "n/a" : `${value.medianTimeToActivationMs} ms`;
    return `${value.activatedVisitors}/${value.visitors} (${rate}), median ${median}`;
  };
  return `Activation ${period} [${report.source}]: seekers ${describe(report.seeker)}; referrers ${describe(report.referrer)}. Consented first-visit cohorts; actions before week end.`;
}
