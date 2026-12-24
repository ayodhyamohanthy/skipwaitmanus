import { JOBS_COVERAGE_PROVENANCE, type JobsCoverageReport } from "@shared/jobsCoverage";
import { GoalNum } from "@/components/goal/GoalNum";
import { number } from "./goalOpsParts";

type Catalog = Extract<JobsCoverageReport["catalog"], { state: "ok" }>;

export function JobsCoverageTables({ catalog }: { catalog: Catalog }) {
  const { providers, countries, jobsWithoutCountry } = catalog;
  return (
    <div className="min-w-0">
      <h3 className="text-g-label text-g-ink">Current source failures</h3>
      {providers.length ? (
        <table className="mt-1 w-full text-left">
          <caption className="sr-only">Current source failures by provider</caption>
          <thead className="text-g-ink-3">
            <tr>
              <th scope="col" className="py-2 pr-2 font-medium">Provider</th>
              <th scope="col" className="py-2 text-right font-medium">Failing / registered</th>
            </tr>
          </thead>
          <tbody>
            {providers.map(({ provider, currentlyFailingSources, sources }) => (
              <tr key={provider} className="border-t border-g-hairline">
                <th scope="row" className="py-2 pr-2 font-medium text-g-ink">{provider.charAt(0).toUpperCase() + provider.slice(1)}</th>
                <td className="py-2 text-right"><GoalNum>{number(currentlyFailingSources)}</GoalNum> of <GoalNum>{number(sources)}</GoalNum></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="mt-2">No registered sources at listed companies.</p>}
      <p className="mt-2">{JOBS_COVERAGE_PROVENANCE.failures}</p>

      <div className="mt-4 border-t border-g-hairline pt-3">
        <p>Jobs without a resolved country · <GoalNum>{number(jobsWithoutCountry)}</GoalNum></p>
        {countries.length ? (
          <details>
            <summary className="cursor-pointer py-3 text-g-label text-g-ink hover:underline">Jobs by country (<GoalNum>{number(countries.length)}</GoalNum>)</summary>
            <p>{JOBS_COVERAGE_PROVENANCE.countries}</p>
            <table className="mt-1 w-full text-left">
              <caption className="sr-only">Open jobs by country</caption>
              <thead className="text-g-ink-3">
                <tr>
                  <th scope="col" className="py-2 pr-2 font-medium">Country</th>
                  <th scope="col" className="py-2 text-right font-medium">Open jobs</th>
                </tr>
              </thead>
              <tbody>
                {countries.map(({ code, name, openJobs }) => (
                  <tr key={code} className="border-t border-g-hairline">
                    <th scope="row" className="py-2 pr-2 font-medium text-g-ink [overflow-wrap:anywhere]">{name}</th>
                    <td className="py-2 text-right"><GoalNum>{number(openJobs)}</GoalNum></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : <p className="mt-1">No job locations resolved to a country.</p>}
      </div>
    </div>
  );
}
