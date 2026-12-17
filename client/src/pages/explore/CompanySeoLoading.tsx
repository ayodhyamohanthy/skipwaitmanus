import { useEffect, useReducer } from "react";
import type { ReactNode } from "react";
import { useRoute } from "wouter";
import { COMPANY_SEO_ENABLED, companySeoDemandLine, companySeoLookupSchema, companySeoMetadata } from "@shared/companySeo";
import { DISCOVERED_REQUEST_ENABLED } from "@shared/companies";
import { MONEY_SENTENCE } from "@shared/moneyCopy";
import { noReferrerYetExplainer, referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { readCompanySeoBootstrap } from "@/lib/companySeo";
import { formatDay } from "@/lib/displayPrefs";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GoalNum } from "@/components/goal/GoalNum";

const LINK = "inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px]";

/**
 * Synchronous route-code fallback. Reading never consumes the edge's current bootstrap.
 * FIRSTVISIT-company-cls: its container, header row (mark, reserved functions line, title),
 * next-step block, optional demand line and jobs section use the company page's own geometry,
 * so a fallback that paints before the route chunk arrives is replaced without a layout jump.
 */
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
  const metadata = companySeoMetadata(company);
  const demand = company.identity.kind === "directory" ? companySeoDemandLine(company) : null;
  const initials = Array.from(company.name.trim()).slice(0, 2).join("").toUpperCase();
  const requestHref = company.identity.kind === "directory" ? `${company.canonicalPath}?open=1` : `/explore?${new URLSearchParams({ q: company.identity.domain })}`;
  const requestAvailable = company.identity.kind === "directory" || DISCOVERED_REQUEST_ENABLED;
  return <main data-skipwait-screen="company-seo-code-loading" className="g-scope mx-auto w-full max-w-[960px] bg-g-canvas px-8 pt-10 pb-8 font-g-sans text-g-ink max-gdesk:px-4 max-gdesk:pt-4 max-gdesk:pb-6">
    <a href="/explore" className={LINK}>All companies</a>
    <header className="mt-4">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="inline-flex size-12 shrink-0 items-center justify-center rounded-g-tile bg-g-surface-selected text-[16px] font-semibold tracking-[0.02em] text-g-ink-2">{initials}</span>
        <div className="min-w-0">
          <p className="min-h-5 truncate text-g-meta text-g-ink-3" />
          <h1 className="text-balance text-g-display text-g-ink">{metadata.h1}</h1>
        </div>
      </div>
    </header>
    <div className="mt-6">
      <section aria-labelledby="company-loading-next-step" className="border border-g-hairline p-4 gdesk:p-5">
        <h2 id="company-loading-next-step" className="text-g-heading text-g-ink">Your next step</h2>
        <p className="mt-2 text-g-meta text-g-ink-2">{company.identity.kind === "directory" ? "One request to a verified employee of this company." : requestAvailable ? "Browse the jobs below. Search for this company to start a request while this page finishes loading." : "Referral requests for this company aren’t available here right now. Browse its careers sources or search for another company."}</p>
        {company.identity.kind === "directory"
          ? <a href={requestHref} data-g-primary className="mt-4 inline-flex h-12 w-full items-center justify-center rounded-g-control bg-g-primary px-4 text-g-label text-g-on-primary gdesk:h-(--g-control-h) gdesk:w-auto gdesk:min-w-[280px]">Ask for a referral</a>
          : <a href={requestHref} className={`${LINK} mt-3`}>Search for {company.name}</a>}
        {requestAvailable ? <p className="mt-3 text-g-meta text-g-ink-3">{MONEY_SENTENCE}</p> : null}
      </section>
    </div>
    {demand ? <p className="mt-6 text-g-meta text-g-ink-2">{demand}</p> : null}
    <section aria-labelledby="company-loading-jobs" className="mt-6 border-t border-g-hairline pt-4">
      <h2 id="company-loading-jobs" className="text-g-heading text-g-ink">Jobs at {company.name}</h2>
      {company.presence === "present" || (requestAvailable && company.presence === "none") ? <p className="mt-2 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel(company.presence, company.name)}</p> : null}
      {requestAvailable && company.presence === "none" ? <p className="mt-1 text-pretty text-g-meta text-g-ink-3">{noReferrerYetExplainer(company.name)}</p> : null}
      {company.state === "ready" ? <>
        <p className="mt-3 text-g-meta text-g-ink-3"><GoalNum>{company.jobs.length}</GoalNum> of <GoalNum>{company.total}</GoalNum> jobs loaded.{company.truncated ? " Use the careers sources below for the full lists." : ""}</p>
        <ul aria-label={`Jobs at ${company.name}`} className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">{company.jobs.map(job => <li key={job.id} className="min-w-0 py-3">
          <h3 className="break-words text-g-label text-g-ink">{job.title}</h3>
          <p className="mt-1 break-words text-g-meta text-g-ink-3">{job.locations.join(" · ") || "Location not stated"}</p>
          <a href={job.applyUrl} target="_blank" rel="noopener noreferrer" aria-label={`Apply on the careers site for ${job.title}`} className={LINK}>Apply on the careers site<span className="sr-only"> (opens in a new tab)</span></a>
        </li>)}</ul>
      </> : <p role="status" className="mt-3 text-g-meta text-g-ink-2">{company.state === "empty" ? "No open jobs we can read right now. The company’s own careers site may list more." : "We couldn’t check the careers sources just now, so we can’t say which jobs are open."}</p>}
      <ul aria-label="Careers sources" className="mt-3 text-g-meta text-g-ink-3">{company.sources.map(source => <li key={source.key}>
        <a href={source.boardUrl} target="_blank" rel="noopener noreferrer" className={LINK}>Open {company.name}’s {source.provider} careers source<span className="sr-only"> (opens in a new tab)</span></a>{" · Checked "}<GoalNum>{formatDay(source.checkedAt)}</GoalNum>
      </li>)}</ul>
    </section>
    <p className="mt-4 text-g-meta text-g-ink-2">Work at {company.name}? <a href={referrerSignInHref(company.canonicalPath)} className={LINK}>Verify your work email to give referrals</a>. You decide each request.</p>
  </main>;
}
