import { useEffect, useReducer } from "react";
import type { ReactNode } from "react";
import { useRoute } from "wouter";
import { COMPANY_SEO_ENABLED, companySeoLookupSchema } from "@shared/companySeo";
import { DISCOVERED_REQUEST_ENABLED } from "@shared/companies";
import { MONEY_SENTENCE } from "@shared/moneyCopy";
import { noReferrerYetExplainer, referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { readCompanySeoBootstrap } from "@/lib/companySeo";
import { formatDay } from "@/lib/displayPrefs";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GoalNum } from "@/components/goal/GoalNum";

const LINK = "inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline underline-offset-[3px]";

/** Synchronous route-code fallback. Reading never consumes the edge's current bootstrap. */
export function CompanySeoRouteLoading({ fallback }: { fallback: ReactNode }) {
  const [, directory] = useRoute("/explore/:slug");
  const [, worldwide] = useRoute("/companies/:domain");
  const [, wake] = useReducer((value: number) => value + 1, 0);
  const lookup = companySeoLookupSchema.safeParse(directory ? { version: 1, kind: "directory", slug: directory.slug } : { version: 1, kind: "worldwide", domain: worldwide?.domain ?? "" });
  const bootstrap = COMPANY_SEO_ENABLED && lookup.success ? readCompanySeoBootstrap(lookup.data) : undefined;
  useEffect(() => {
    if (!bootstrap) return;
    const timer = window.setTimeout(wake, Math.max(1, Date.parse(bootstrap.validUntil) - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [bootstrap?.validUntil]);
  if (!bootstrap || bootstrap.state === "not_found") return <>{fallback}</>;
  const company = bootstrap;
  const requestHref = company.identity.kind === "directory" ? `${company.canonicalPath}?open=1` : `/explore?${new URLSearchParams({ q: company.identity.domain })}`;
  const requestAvailable = company.identity.kind === "directory" || DISCOVERED_REQUEST_ENABLED;
  return <main data-skipwait-screen="company-seo-code-loading" className="g-scope mx-auto w-full max-w-[760px] bg-g-canvas px-8 pt-10 pb-8 font-g-sans text-g-ink max-gdesk:px-4 max-gdesk:pt-6">
    <a href="/explore" className={LINK}>All companies</a>
    <h1 className="mt-6 break-words text-balance text-g-display">Get referred at {company.name}</h1>
    <section aria-labelledby="company-loading-next-step" className="mt-6 border border-g-hairline p-4">
      <h2 id="company-loading-next-step" className="text-g-heading">Your next step</h2>
      <p className="mt-2 text-g-meta text-g-ink-2">{company.identity.kind === "directory" ? "Choose a role or start a referral request. You review it before sending." : requestAvailable ? "Browse the jobs below. Search for this company to start a request while this page finishes loading." : "Referral requests for this company aren’t available here right now. Browse its careers sources or search for another company."}</p>
      {company.identity.kind === "directory" ? <a href={requestHref} data-g-primary className="mt-3 inline-flex min-h-11 items-center rounded-g-control bg-g-primary px-4 text-g-label text-g-on-primary">Request a referral</a> : <a href={requestHref} className={LINK}>Search for {company.name}</a>}
      {requestAvailable ? <p className="mt-3 text-g-meta text-g-ink-2">{MONEY_SENTENCE}</p> : null}
      <p className="mt-2 text-g-meta text-g-ink-3">Your name and résumé stay private until a referrer accepts.</p>
      <a href={company.officialWebsite} target="_blank" rel="noopener noreferrer" className={LINK}>Visit {company.name}’s website<span className="sr-only"> (opens in a new tab)</span></a>
    </section>
    <section aria-labelledby="company-loading-jobs" className="mt-6 border-t border-g-hairline pt-5">
      <h2 id="company-loading-jobs" className="text-g-heading">Jobs at {company.name}</h2>
      {company.presence === "present" || (requestAvailable && company.presence === "none") ? <p className="mt-2 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel(company.presence, company.name)}</p> : null}
      {requestAvailable && company.presence === "none" ? <p className="mt-1 text-g-meta text-g-ink-3">{noReferrerYetExplainer(company.name)}</p> : null}
      {company.state === "ready" ? <>
        <p className="mt-3 text-g-meta text-g-ink-3"><GoalNum>{company.jobs.length}</GoalNum> of <GoalNum>{company.total}</GoalNum> jobs loaded.{company.truncated ? " Use the careers sources below for the full lists." : ""}</p>
        <ul aria-label={`Jobs at ${company.name}`} className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">{company.jobs.map(job => <li key={job.id} className="py-4">
          <h3 className="break-words text-g-label">{job.title}</h3>
          <p className="mt-1 break-words text-g-meta text-g-ink-3">{job.locations.join(" · ") || "Location not stated"}</p>
          <a href={job.applyUrl} target="_blank" rel="noopener noreferrer" aria-label={`Apply on the careers site for ${job.title}`} className={LINK}>Apply on the careers site<span className="sr-only"> (opens in a new tab)</span></a>
        </li>)}</ul>
      </> : <p role="status" className="mt-3 text-g-meta text-g-ink-2">{company.state === "empty" ? "No open jobs we can read right now. The company’s own careers site may list more." : "We couldn’t check the careers sources just now, so we can’t say which jobs are open."}</p>}
      <ul aria-label="Careers sources" className="mt-3 text-g-meta text-g-ink-3">{company.sources.map(source => <li key={source.key}>
        <a href={source.boardUrl} target="_blank" rel="noopener noreferrer" className={LINK}>Open {company.name}’s {source.provider} careers source<span className="sr-only"> (opens in a new tab)</span></a>{" · Checked "}<GoalNum>{formatDay(source.checkedAt)}</GoalNum>
      </li>)}</ul>
    </section>
    <p className="mt-6 border-t border-g-hairline pt-4 text-g-meta text-g-ink-2">Work at {company.name}? <a href={referrerSignInHref(company.canonicalPath)} className={LINK}>Verify your work email to give referrals</a>. You decide each request.</p>
  </main>;
}
