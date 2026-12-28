import { JOBS_COVERAGE_PROVENANCE, type JobsCoverageReport } from "@shared/jobsCoverage";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { number } from "./goalOpsParts";
import { JobsCoverageTables } from "./JobsCoverageTables";
import { useJobsCoverage } from "./useJobsCoverage";

function UtcStamp({ value }: { value: string }) {
  return <time dateTime={value}><GoalNum>{value.slice(0, 19).replace("T", " ")} UTC</GoalNum></time>;
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 border-b border-g-hairline py-2">
      <dt>{label}</dt>
      <dd className="ml-auto text-g-ink"><GoalNum>{number(value)}</GoalNum></dd>
    </div>
  );
}

function Inventory({ catalog }: Pick<JobsCoverageReport, "catalog">) {
  if (catalog.state === "unavailable") {
    return <p role="status" className="p-4">Current catalog, country and provider figures are unavailable. Recheck coverage to try again.</p>;
  }
  return (
    <div className="grid gap-5 p-4 gdesk:grid-cols-2 gdesk:gap-8">
      <div className="min-w-0">
        <h3 className="text-g-label text-g-ink">Current catalog</h3>
        <dl className="mt-1">
          <Count label="Open jobs" value={catalog.openJobs} />
          <Count label="Readable companies" value={catalog.readableCompanies} />
          <Count label="Companies with a fresh match" value={catalog.freshMatchingCompanies} />
          <Count label="Read in time, count mismatch" value={catalog.countMismatchCompanies} />
          <Count label="Past its sweep interval, not swept" value={catalog.dueNotSweptCompanies} />
        </dl>
        {catalog.openJobs === 0 ? <p className="mt-3 text-g-ink">No open jobs in the catalog.</p> : null}
        <p className="mt-3">Open jobs come from listed companies’ own verified sources. Readable companies have a successful source read with a stored count.</p>
        <p className="mt-2">{JOBS_COVERAGE_PROVENANCE.freshness}</p>
        <p className="mt-3 text-g-ink-3">
          {catalog.oldestReadAt && catalog.newestReadAt ? (
            <>Successful source reads · <UtcStamp value={catalog.oldestReadAt} /> to <UtcStamp value={catalog.newestReadAt} /></>
          ) : "No successful source reads on record."}
        </p>
      </div>
      <JobsCoverageTables catalog={catalog} />
    </div>
  );
}

const searchStatus = {
  disabled: "Search collection is off.",
  collecting: "Collection hasn’t covered a full UTC week yet.",
  empty: "No company matches were recorded from searches that week.",
  unavailable: "Search coverage is unavailable. Recheck coverage to try again.",
};

function SearchWeek({ report }: { report: JobsCoverageReport }) {
  const { topSearched, window: { weekStart, weekEndExclusive } } = report;
  const lastDay = new Date(Date.parse(weekEndExclusive) - 1).toISOString().slice(0, 10);
  return (
    <div className="border-t border-g-hairline p-4">
      <h3 className="text-g-label text-g-ink">Most-searched companies</h3>
      <p className="mt-1 text-g-ink-3">Previous full UTC week · <GoalNum>{weekStart}</GoalNum> to <GoalNum>{lastDay}</GoalNum></p>
      {topSearched.state === "ok" ? (
        <>
          <p className="mt-2 text-g-ink">
            Fresh matches now · <GoalNum>{number(topSearched.matchingCompanies)}</GoalNum> of <GoalNum>{number(topSearched.sampleSize)}</GoalNum>{" "}
            <GoalNum>({number(Number((topSearched.share * 100).toFixed(2)))}%)</GoalNum>
          </p>
          <p className="mt-1">{JOBS_COVERAGE_PROVENANCE.reach}</p>
        </>
      ) : (
        <p className="mt-2"><GoalStatus className="whitespace-normal" status={topSearched.state === "collecting" ? "waiting" : "withdrawn"} label={searchStatus[topSearched.state]} /></p>
      )}
    </div>
  );
}

export function GoalJobsCoverage() {
  const view = useJobsCoverage();
  const loading = view.state === "loading";
  return (
    <section aria-labelledby="jobs-coverage" aria-busy={loading || undefined} className="mt-6 border border-g-hairline bg-g-surface text-g-meta text-g-ink-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-g-hairline px-4 py-3">
        <div>
          <h2 id="jobs-coverage" className="text-g-label text-g-ink">Jobs coverage</h2>
          {view.state === "ready" ? <p role="status" className="mt-1 text-g-ink-3">SkipWait job catalog snapshot · <UtcStamp value={view.report.generatedAt} /></p> : null}
        </div>
        {view.recheck ? <GoalButton size="sm" variant="outline" busy={loading} busyLabel="Checking coverage…" onClick={view.recheck}>Recheck coverage</GoalButton> : null}
      </div>
      {view.state === "ready" ? (
        <>
          <Inventory catalog={view.report.catalog} />
          <SearchWeek report={view.report} />
        </>
      ) : <p role={view.state === "error" ? "alert" : "status"} className="p-4">{view.message}</p>}
    </section>
  );
}
