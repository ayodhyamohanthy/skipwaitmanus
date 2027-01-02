// Company door, redesigned to the doctrine (D-048-p3-live-review-find;
// contract "Get referred at {Company}." in docs/plans/GOAL_UI_MIGRATION.md):
// one goal line in the seeker's words, one "Your next step" block whose
// single black commit ("Ask for a referral") opens the W1 ask drawer in
// place, with the cost stated before the ask from the shared money copy and
// the full money sentence beside it. Availability only routes the sent
// request (D-176), so the door shows every company the same pre-send state.
// Then the honest facts - responsiveness from the shared companySignalCopy
// (never an invented figure), open roles as rows with mono dates, the three
// ask-quality points, the privacy preview and the "Company dashboard" link
// while VITE_COMPANY_CLAIM is on. Every number from /api/companies/:slug,
// /api/companies/:slug/opportunities and the live send.
import { ArrowLeft, ArrowRight, CalendarDays, LockKeyhole } from "lucide-react";
import { Fragment, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useRoute } from "wouter";
import {
  GoalAppShell,
  GoalButton,
  GoalEmptyState,
  GoalNextStep,
  GoalNum,
} from "@/components/goal";
import { CompanyDemandLine, DemandHelpLine } from "@/components/demand/CompanyDemandLine";
import { CompanyNotFoundError, isOpeningOnlyCompany, useCompany, type PublicCompany } from "@/lib/companyDirectory";
import { useCompanyOpportunities, type PublicOpportunityPost } from "@/lib/companyOpportunities";
import { useCompanyResponseSignal } from "@/lib/companyResponseSignal";
import { formatDay, formatDayTime } from "@/lib/displayPrefs";
import { applySeo } from "@/lib/seo";
import type { CompanyResponseSignal } from "@shared/companyResponseSignal";
import { ASK_COST_SENTENCE, MONEY_SENTENCE } from "@shared/moneyCopy";

/**
 * COMPANY-seo-stale-listings (owner, 2 Jan 2027): a copy served past its validity says when its listings were last
 * checked, in the visitor's terms. The date is absolute rather than a relative "13 hours ago" because a relative age is
 * only true at the moment it renders - this page can be prerendered and cached, so the age would itself go stale and
 * state something false. A date stays true whenever it is read.
 */
function listingsStaleLine(document: DirectorySeoDocument): string {
  const checked = Date.parse(document.checkedAt ?? document.generatedAt);
  const when = Number.isFinite(checked) ? formatDay(new Date(checked)) : null;
  return when
    ? `These listings were last checked on ${when}. The company’s careers site could not be reached just now, so a role may have closed since.`
    : "These listings could not be checked against the company’s careers site just now, so a role may have closed since.";
}
import { oneRequestSentence, requestWaitsNote } from "@shared/referrerPresenceCopy";
// ASK_COST_SENTENCE stays for the SEO description below; the block states the
// cost once, through MONEY_SENTENCE.
import { COMPANY_SIGNAL_COPY } from "@shared/companySignalCopy";
import { COMPANY_JOBS_ENABLED } from "./explore/companyJobsApi";
import { useInViewOnce } from "@/lib/useInViewOnce";
import { CareersPageLink } from "./explore/CareersPageLink";
import { CompanyBonusLine } from "./explore/CompanyBonusLine";
import { CompanyReplySignal } from "./explore/CompanyReplySignal";
import { CompanyOutcomesLine } from "@/components/outcomes/CompanyOutcomesLine";
import { COMPANY_SEO_ENABLED, companySeoDemandLine, companySeoMetadata, type CompanySeoJob } from "@shared/companySeo";
import { ReferrerVerifyLink } from "@/components/refer/ReferrerVerifyLink";
import { CompanySeoDirectory, CompanySeoSourceState, type DirectorySeoDocument } from "./explore/CompanySeoDirectory";
import { CompanyPageSkeleton } from "./explore/CompanyPageSkeleton";
import { lazyWithReload as lazy } from "@/lib/lazyWithReload";
import { useAuth } from "@/_core/auth";
import { BONUS_PAGES, COMPANY_RESPONSE_SIGNAL } from "@/lib/flags";
import type { CompanyAskRequest, CompanyAskRequestInput } from "./explore/CompanyAskDrawer";

const loadCompanyAskDrawer = () => import("./explore/CompanyAskDrawer");
const CompanyAskDrawer = lazy(loadCompanyAskDrawer);
// Refs #5796 (network-public /explore/wipro slow-4G LCP): the jobs catalogue and its warm-path/meanwhile
// modules load after the door's first paint (and not at all on an empty careers-source state). The hero's
// LCP and Ask stay first; the built company shell drops from 72 to 58 modulepreloads.
const CompanyJobs = lazy(() => import("./explore/CompanyJobs").then(module => ({ default: module.CompanyJobs })));

// EXPLORE-company-drawer-back (D-19000): an in-page drawer open adds one history entry, marked in
// history.state. Back closes the drawer and keeps the company page; dismissing clears `open`/`post`
// in that entry (reused on the next open), while a direct ?open/?post link is cleared in place.
const DRAWER_ENTRY_FLAG = "companyAskDrawer";
const historyStateRecord = (): Record<string, unknown> | null => {
  const state: unknown = typeof window !== "undefined" ? window.history.state : null;
  return state && typeof state === "object" ? state as Record<string, unknown> : null;
};
const onPushedDrawerEntry = () => historyStateRecord()?.[DRAWER_ENTRY_FLAG] === true;
const pushedDrawerState = () => ({ ...(historyStateRecord() ?? {}), [DRAWER_ENTRY_FLAG]: true });
const hasDrawerParams = (search: string) => {
  const params = new URLSearchParams(search);
  return params.has("open") || params.has("post");
};
/** The company door URL with only its drawer params changed; every other query value is kept. */
const companyDoorDrawerHref = (pathname: string, search: string, open: { postId?: number } | null): string => {
  const params = new URLSearchParams(search);
  if (open) {
    params.set("open", "1");
    if (open.postId !== undefined && open.postId > 0) params.set("post", String(open.postId));
    else params.delete("post");
  } else {
    params.delete("open");
    params.delete("post");
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
};

const EYEBROW = "text-[11px] font-semibold uppercase tracking-[0.14em] text-g-ink-3";

function BackLink() {
  return (
    <Link href="/explore" className="inline-flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2 hover:text-g-ink">
      <ArrowLeft aria-hidden="true" className="size-4" />All companies
    </Link>
  );
}

export default function ExploreCompany() {
  const [, params] = useRoute("/explore/:slug");
  const slug = params?.slug ?? "";
  return COMPANY_SEO_ENABLED
    ? <CompanySeoDirectory slug={slug} renderPage={(company, document, retry) => <CompanyPage key={slug} company={company} seoDocument={document} retrySeo={retry} />} />
    : <LegacyCompanyDoor key={slug} />;
}

function LegacyCompanyDoor() {
  const [, params] = useRoute("/explore/:slug");
  const [, go] = useLocation();
  const slug = params?.slug ?? "";
  const company = useCompany(slug);
  // An unknown or hidden slug is the app's 404 (keep).
  // An unknown or hidden slug is the app's 404 (keep), rendered inside the
  // goal frame so the seeker keeps their bearings (packet item 4).
  if (company.error instanceof CompanyNotFoundError) {
    return (
      <GoalAppShell active="find" pageTitle="Find a referral">
        <div data-skipwait-screen="explore-company-not-found" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
          <GoalEmptyState
            className="px-0"
            title="This door doesn’t lead anywhere."
            body="The company may have moved, or the link was mistyped."
            action={{ label: "All companies", onClick: () => go("/explore") }}
          />
        </div>
      </GoalAppShell>
    );
  }
  if (company.data) return <CompanyPage company={company.data} />;
  if (company.isError) {
    return (
      <GoalAppShell active="find" pageTitle="Find a referral">
        <div data-skipwait-screen="explore-company-error" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
          <BackLink />
          <div data-testid="goal-error-state" role="alert" className="mt-6">
            <p className="text-g-label text-g-ink">We couldn’t load this company.</p>
            <p className="mt-1 text-g-meta text-g-ink-2">Check your connection and try again.</p>
            <GoalButton className="mt-3" flush size="sm" variant="ghost" onClick={() => { void company.refetch(); }}>Try again</GoalButton>
          </div>
        </div>
      </GoalAppShell>
    );
  }
  return (
    <GoalAppShell active="find" pageTitle="Find a referral">
      <CompanyPageSkeleton />
    </GoalAppShell>
  );
}

// Loaded only when the employer-bonus surface is on, so the company door needs no auth read for its first paint.
function CompanyBonusSlot({ company }: { company: PublicCompany }) {
  const { isSignedIn } = useAuth();
  return <CompanyBonusLine company={company} signedIn={Boolean(isSignedIn)} />;
}

function CompanyPage({ company, seoDocument, retrySeo }: { company: PublicCompany; seoDocument?: DirectorySeoDocument; retrySeo?: () => void }) {
  const initialDrawerOpen = () => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.has("open") || params.has("post");
  };
  const [drawerOpen, setDrawerOpen] = useState(initialDrawerOpen);
  const [drawerMounted, setDrawerMounted] = useState(initialDrawerOpen);
  const [drawerRequest, setDrawerRequest] = useState<CompanyAskRequest | null>(null);
  const requestId = useRef(0);
  // EXPLORE-company-drawer-back (D-19000): the control that opened the drawer gets focus back when it closes.
  const drawerOpener = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<number | null>(null);
  const clearCloseTimer = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const restoreDrawerFocus = () => {
    const opener = drawerOpener.current;
    drawerOpener.current = null;
    if (opener && typeof opener.focus === "function" && document.contains(opener)) opener.focus({ preventScroll: true });
  };
  // Refs #2879: warm the drawer chunk after the page has settled, never on the critical first paint.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const warm = () => { void loadCompanyAskDrawer().catch(() => undefined); };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }).requestIdleCallback;
    if (typeof idle === "function") {
      const handle = idle(warm, { timeout: 2500 });
      return () => (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(warm, 1200);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!seoDocument) applySeo({ title: `Referrals at ${company.name}`, description: `Request a private introduction to someone at ${company.name}. ${ASK_COST_SENTENCE}`, path: `/explore/${company.slug}` });
  }, [company.name, company.slug, seoDocument]);

  // EXPLORE-company-drawer-back (D-19000): dismissing clears only `open`/`post` in the current entry, in
  // place (the entry an in-page open added is reused, never popped, so repeated cycles stay bounded and
  // a direct ?open=1 link never calls Back on history this page does not know).
  const leaveDrawerEntry = () => {
    if (typeof window === "undefined") return;
    const href = companyDoorDrawerHref(window.location.pathname, window.location.search, null);
    if (onPushedDrawerEntry()) window.history.replaceState(pushedDrawerState(), "", href);
    else if (window.location.search) window.history.replaceState(window.history.state, "", href);
  };
  const closeDrawerAfterTransition = () => {
    setDrawerOpen(false);
    clearCloseTimer();
    // Radix keeps the closing content mounted for its 200 ms exit; focus returns to the opener after it.
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      restoreDrawerFocus();
    }, 200);
  };
  const handleOpenChange = (open: boolean) => {
    if (open) {
      setDrawerOpen(true);
      return;
    }
    leaveDrawerEntry();
    closeDrawerAfterTransition();
  };

  const requestDrawer = (request: CompanyAskRequestInput) => {
    clearCloseTimer();
    if (!drawerOpen && typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) drawerOpener.current = document.activeElement;
    requestId.current += 1;
    setDrawerRequest({ ...request, id: requestId.current });
    setDrawerMounted(true);
    setDrawerOpen(true);
    if (typeof window === "undefined") return;
    const postId = request.kind === "post" ? request.post.id : undefined;
    const href = companyDoorDrawerHref(window.location.pathname, window.location.search, { postId });
    const pushed = onPushedDrawerEntry();
    // From the page: one new history entry, so Back closes the drawer and keeps the company page.
    // Already on a drawer entry (ours, or a direct link): keep one entry and our marker.
    if (!pushed && !hasDrawerParams(window.location.search)) window.history.pushState(pushedDrawerState(), "", href);
    else window.history.replaceState(pushed ? pushedDrawerState() : window.history.state, "", href);
  };

  const openHeroAsk = () => {
    requestDrawer({ kind: "hero" });
  };

  // EXPLORE-company-drawer-back (D-19000): Back closes the open drawer with no further navigation, and
  // Forward reopens the entry the address names (`open`/`post` in its URL).
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => {
      if (hasDrawerParams(window.location.search)) {
        clearCloseTimer();
        setDrawerMounted(true);
        setDrawerOpen(true);
        return;
      }
      closeDrawerAfterTransition();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => () => { if (closeTimer.current !== null) window.clearTimeout(closeTimer.current); }, []);

  const pickPublicJob = (job: CompanySeoJob, post?: PublicOpportunityPost) => {
    // WALL-job-marker (D-568): a live post for this job routes the ask through that post; otherwise the
    // public snapshot's opaque id keeps the existing composer and exact role URL.
    if (post) { requestDrawer({ kind: "post", post }); return; }
    requestDrawer({ kind: "url", url: job.applyUrl });
  };
  const demand = seoDocument ? companySeoDemandLine(seoDocument) : null;
  // D-536: an opening-only page (unlisted verified domain) shows only factual values and
  // live openings; directory sections that would claim company facts stay off.
  const openingOnly = !seoDocument && isOpeningOnlyCompany(company);
  // FIRSTVISIT-company-before-you-ask-cls: this page's guidance block sits below the jobs list, whose height is thousands
  // of pixels and arrives after the first paint. Painting the block first put it at ~737 and then relocated it to ~9,648
  // when the list landed - 0.17-0.23 CLS on the three measured company pages that render it, which was the whole
  // distance from passing the 0.1 bar to 2.6-3.2x over it. It waits for the jobs area to settle (a list, an empty answer
  // or a failed read all count), so it inserts where it will stay instead of moving across the page.
  const [jobsSettled, setJobsSettled] = useState(false);
  const settleJobs = useCallback(() => setJobsSettled(true), []);
  // A read that never answers - offline, a stalled request, a dead network - is exactly the reader this block is written
  // for, so it must never be absent for good. The bound is the fallback that renders it anyway; it sits above the
  // 3.8-5.2 s the jobs list took to land in the shift measurements, because a bound under that would put the block back
  // above a list that is still coming - the shift this row exists to remove.
  const JOBS_SETTLE_BOUND_MS = 6000;
  useEffect(() => {
    if (jobsSettled) return undefined;
    const timer = setTimeout(() => setJobsSettled(true), JOBS_SETTLE_BOUND_MS);
    return () => clearTimeout(timer);
  }, [jobsSettled]);
  // No jobs area at all (switch off, or an opening-only page) means nothing can move the block: it renders at once.
  const jobsReady = jobsSettled || !COMPANY_JOBS_ENABLED || openingOnly;

  return (
    <GoalAppShell
      active="find"
      pageTitle={company.name}
      drawer={drawerMounted ? (
        <Suspense fallback={null}>
          <CompanyAskDrawer company={company} open={drawerOpen} request={drawerRequest} onOpenChange={handleOpenChange} />
        </Suspense>
      ) : null}
    >
      {/* EXPLORE-company-hero-consent-band (D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
          on a first-visit phone the pinned consent card covers the hero's one black commit ("Ask for a referral")
          at 320x568, so the phone top spacing collapses by the published band (--sw-consent-height) like /explore
          (D-10002) and the next-step block pays the band as its scroll margin and bottom padding; a stored choice
          (0px band) leaves today's spacing exactly. */}
      <div data-skipwait-screen="explore-company" className="max-w-[960px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:pb-6">
        <BackLink />
        <header className="mt-4 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="inline-flex size-12 shrink-0 items-center justify-center rounded-g-tile bg-g-surface-selected text-[16px] font-semibold tracking-[0.02em] text-g-ink-2">
              {company.initials}
            </span>
            <div className="min-w-0">
              {/* The row is always present at the meta line height so the title and page below do not move when directory details arrive. */}
              <p data-testid="company-functions" className="min-h-5 truncate text-g-meta text-g-ink-3">{company.functions.join(" · ")}</p>
              <h1 className="text-balance text-g-display text-g-ink">{seoDocument ? companySeoMetadata(seoDocument).h1 : `Get referred at ${company.name}.`}</h1>
            </div>
          </div>
          {openingOnly || !BONUS_PAGES ? null : <CompanyBonusSlot company={company} />}
        </header>

        <div className="mt-6 max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:pb-[var(--sw-consent-height,0px)] max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>p:first-of-type]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]">
          {/* P0 (owner, 22 Dec 2026): a company with no verified referrer is never told it has one. The ask
              stays, and the reason says where the request actually goes and that nothing is spent until
              somebody can see it - the same words the rest of the product uses (D-439, D-034/D-047). */}
          <GoalNextStep reason={company.referrerPresence === "none" ? requestWaitsNote() : oneRequestSentence(company.name)}>
            <GoalButton variant="primary" touch="large" className="gdesk:min-w-[280px] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" onClick={openHeroAsk}>Ask for a referral</GoalButton>
            <p className="mt-3 text-g-meta text-g-ink-3">{MONEY_SENTENCE}</p>
          </GoalNextStep>
        </div>
        {!openingOnly && import.meta.env.VITE_COMPANY_CLAIM === "true" ? <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink-3"><span><Link href="/company/claim" className="underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center">Company dashboard</Link>.</span><span aria-hidden="true" className="max-gdesk:hidden">·</span><ReferrerVerifyLink companyDomain={company.domains[0]} className="underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center">{`Work at ${company.name}? Verify your work email`}</ReferrerVerifyLink></div> : null}

        {/* D-086.mount: below the hero and outside the next-step block; renders nothing while the switch is off.
            EXPLORE-seo-demand-help (D-81000): the SEO document branch keeps the demand line's employee help link
            (DemandHelpLine, same copy/link/event as CompanyDemandLine) and adds no second demand read. */}
        {openingOnly ? null : seoDocument ? demand ? <div className="mt-6 space-y-2 text-g-meta text-g-ink-2"><p>{demand}</p><DemandHelpLine companyName={company.name} companyDomain={company.domains[0]} /></div> : null : <CompanyDemandLine slug={company.slug} companyName={company.name} companyDomain={company.domains[0]} />}
        {openingOnly ? null : <CompanyOutcomesLine slug={company.slug} companyName={company.name} />}

        {/* COMPANY-reply-signal (D-556): banded, dated, shown only at 3 or more decisions. */}
        {openingOnly ? null : <CompanyReplySignal slug={company.slug} />}

        {openingOnly ? null : <Responsiveness slug={company.slug} />}
        <CompanyOpenings
          slug={company.slug}
          companyName={company.name}
          onAsk={post => {
            // D-174: pick a job, then ask - in place on the door. The pick
            // replaces the whole composer selection: the role's verified link
            // prefills when the post has one, and a linkless post clears any
            // stale link from an earlier pick. The post id travels with the
            // send so the poster sees the ask first (D-022).
            requestDrawer({ kind: "post", post });
          }}
        />
        {openingOnly ? null : (
          <>
            {seoDocument && seoDocument.state !== "ready" && retrySeo ? <>
              <CompanySeoSourceState document={seoDocument} retry={retrySeo} showPresence={seoDocument.state !== "unavailable"} />
              {/* COMPANY-seo-catalogue-fallback (owner, 26 Dec 2026): an unavailable careers-source check used to end the
                  page. /explore/salesforce said the sources could not be checked and offered only a Retry that failed, while
                  /api/companies/salesforce/jobs answered 200 with 50 jobs and the board coverage published 1,160. The
                  sources line stays honest about what it could not check; the catalogue read is what the visitor came for,
                  so it renders below it. Only for unavailable: an empty check found nothing, and a not_found has no page. */}
              {COMPANY_JOBS_ENABLED && seoDocument.state === "unavailable"
                ? <Suspense fallback={null}><CompanyJobs company={company} onSettled={settleJobs} onPickPublicJob={pickPublicJob} onPasteJobLink={openHeroAsk} onPickJob={(job, post) => post ? requestDrawer({ kind: "post", post }) : requestDrawer({ kind: "job", job })} /></Suspense>
                : null}
            </>
              : COMPANY_JOBS_ENABLED ? <>
                {/* COMPANY-seo-stale-listings (owner, 2 Jan 2027): the marker sits above the jobs, not below them, and it
                    shows whenever the document is a marked stale copy - which until now was never: the service has set
                    listingsStale since 27 Dec 2026 and nothing rendered it, so an expired copy showed old listings that
                    looked current. */}
                {seoDocument?.listingsStale ? <p role="status" className="mt-4 text-g-meta text-g-ink-2">{listingsStaleLine(seoDocument)}</p> : null}
                <Suspense fallback={null}><CompanyJobs company={company} bootstrap={seoDocument} onSettled={settleJobs} onPickPublicJob={pickPublicJob} onPasteJobLink={openHeroAsk} onPickJob={(job, post) => post ? requestDrawer({ kind: "post", post }) : requestDrawer({ kind: "job", job })} /></Suspense>
              </> : null}
            {/* D-432 (1): the company's official careers page, once found, with or without jobs we can read. */}
            {company.domains[0] ? <CareersPageLink company={{ name: company.name, domain: company.domains[0] }} className="mt-4" /> : null}
          </>
        )}
        <div className="mt-4 text-g-meta text-g-ink-3">{seoDocument
          ? <ReferrerVerifyLink companyDomain={company.domains[0]} className="inline-flex min-h-11 items-center text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">{`Work at ${company.name}? Verify your work email`}</ReferrerVerifyLink>
          : <Link href="/post-opportunity" className="inline-flex min-h-11 items-center text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">{`Work at ${company.name}? Share a role`}</Link>}</div>

        {jobsReady ? <section className="mt-10" aria-label="Before you ask">
          <h2 className={EYEBROW}>Before you ask</h2>
          <p className="mt-3 text-balance text-g-heading text-g-ink">Bring the role.<br />We’ll guide the request.</p>
          <p className="mt-2 text-pretty text-g-body text-g-ink-2">Find a role on the company’s own careers site, copy its link, and explain why your experience fits. A focused request is easier to review.</p>
          <ol className="mt-4 divide-y divide-g-hairline border-t border-g-hairline">
            {[
              ["Use the exact job link", "This keeps the request specific and current."],
              ["Make your fit easy to see", "Share the most relevant experience, not a generic pitch."],
              ["Respect the decision", "People choose what they can support. A pass stays private."],
            ].map(([title, body], index) => (
              <li key={title} className="flex gap-4 py-4">
                <span aria-hidden="true" className="font-g-mono text-g-meta text-g-ink-3">{`0${index + 1}`}</span>
                <div className="min-w-0">
                  <p className="text-g-label text-g-ink">{title}</p>
                  <p className="mt-0.5 text-g-meta text-g-ink-3">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section> : null}

        {jobsReady ? <section className="mt-10 flex flex-wrap items-center gap-4 rounded-g-tile border border-g-hairline p-5" aria-label="Privacy preview">
          <LockKeyhole aria-hidden="true" className="size-5 shrink-0 text-g-ink-2" />
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-g-label text-g-ink">What is shared, and when?</p>
            <p className="mt-1 text-g-meta text-g-ink-2">Your job link and note are shared with an available referrer. Personal contact details and documents remain private until a request is accepted.</p>
          </div>
          <Link href="/safety" className="inline-flex min-h-11 items-center gap-1 text-g-label text-g-ink">Read safety guide <ArrowRight aria-hidden="true" className="size-4" /></Link>
        </section> : null}
      </div>
    </GoalAppShell>
  );
}

// Company responsiveness (D-104, packet item 4): the shared companySignalCopy
// (content.json-synced) supplies every word, including its disclaimer. Nothing
// renders while the flag is off or the read fails. With too little data, the
// honest line; never an invented figure. Shown numbers are mono, averages only.
//
// CLS-explore-responsiveness (28 Dec 2026): this section sits above the jobs list, and it used to render
// nothing until its read answered. On a phone the 213px section then arrived and pushed the jobs list
// down 253px - measured on /explore/wipro at 390x844: jobs section top 570 -> 823, document height
// 1832 -> 2085, the jobs section itself 345px both times. It now holds its own box from the first
// paint: the intro and the disclaimer are static copy and render for real, and only the one line the
// read supplies is a bar. What this reserves is the `insufficient` shape, which is what every company
// returns today; the `shown` shape is taller, so the first company with real averages grows the
// section rather than shifting it, and that growth is not covered by this reservation.
function Responsiveness({ slug }: { slug: string }) {
  // PERF-below-fold-reads (owner, 28 Dec 2026): the box above is reserved from the first paint, so what waits for the
  // reader to approach is the read, not the element. This section sits above the jobs list and costs nothing on the
  // critical path now, and it still cannot move the list when the answer lands.
  const [section, inView] = useInViewOnce<HTMLElement>();
  const { data, isPending } = useCompanyResponseSignal(slug, inView);
  if (!COMPANY_RESPONSE_SIGNAL) return null;
  const waiting = !data && isPending;
  if (!data && !waiting) return null;
  return (
    <section ref={section} className="mt-10 border-t border-g-hairline pt-6" data-testid="company-response-signal" aria-label="Company responsiveness" aria-busy={waiting || undefined}>
      <h2 className={EYEBROW}>{COMPANY_SIGNAL_COPY.intro}</h2>
      {!data ? (
        <>
          <p className="mt-3 flex items-center"><span aria-hidden="true" className="block h-5 w-40 rounded bg-g-surface-hover" /><span className="sr-only">Loading company averages</span></p>
          <p className="mt-1 text-g-meta text-g-ink-3">{COMPANY_SIGNAL_COPY.disclaimer}</p>
        </>
      ) : data.state === "shown" ? (
        <>
          <ShownSignal data={data} />
          <p className="mt-3 text-g-meta text-g-ink-3">{COMPANY_SIGNAL_COPY.disclaimer}</p>
        </>
      ) : (
        <>
          <p className="mt-3 text-g-meta text-g-ink-2">{COMPANY_SIGNAL_COPY.insufficient}</p>
          <p className="mt-1 text-g-meta text-g-ink-3">{COMPANY_SIGNAL_COPY.disclaimer}</p>
        </>
      )}
    </section>
  );
}

function ShownSignal({ data }: { data: CompanyResponseSignal }) {
  if (data.state !== "shown") return null;
  const rows: [string, number, string][] = [
    [COMPANY_SIGNAL_COPY.usualFirstReply, data.usualFirstReplyDays, data.usualFirstReplyDays === 1 ? COMPANY_SIGNAL_COPY.day : COMPANY_SIGNAL_COPY.days],
    [COMPANY_SIGNAL_COPY.answeredThisMonth, data.answeredThisMonth, ""],
    [COMPANY_SIGNAL_COPY.referrersInside, data.referrersInside, ""],
  ];
  return (
    <dl className="mt-3 grid gap-2">
      {rows.map(([label, value, unit]) => (
        <div key={label} className="flex items-baseline gap-2">
          <dt className="text-g-meta text-g-ink-3">{label}</dt>
          <dd className="text-g-meta text-g-ink"><GoalNum>{value}</GoalNum>{unit ? ` ${unit}` : ""}</dd>
        </div>
      ))}
    </dl>
  );
}

// Employee-posted roles retain first-look routing. Empty reads add no section
// above the careers jobs; the employee share link lives below the jobs.
function CompanyOpenings({ slug, companyName, onAsk }: { slug: string; companyName: string; onAsk: (post: PublicOpportunityPost) => void }) {
  const openings = useCompanyOpportunities(slug);
  const [filter, setFilter] = useState("");
  const posts = openings.data ?? [];
  // D-174: the seeker filters the company's roles (location/seniority words
  // live in the title/location text today - no invented seniority field).
  const needle = filter.trim().toLowerCase();
  const shown = needle ? posts.filter(post => post.roleTitle.toLowerCase().includes(needle) || (post.location ?? "").toLowerCase().includes(needle)) : posts;
  // No placeholder section while this optional read is pending: an empty answer must not
  // collapse a reserved block and push the jobs section up (FIRSTVISIT-company-cls).
  if (!openings.data && !openings.isError) return null;
  if (!openings.isError && posts.length === 0) return null;
  let body: ReactNode;
  if (openings.isError) {
    body = (
      <div role="alert" className="mt-3">
        <p className="text-g-label text-g-ink">We couldn’t load open roles.</p>
        <p className="mt-0.5 text-g-meta text-g-ink-3">{openings.error.message}</p>
        <GoalButton className="mt-2" flush size="sm" variant="ghost" onClick={() => { void openings.refetch(); }}>Try again</GoalButton>
      </div>
    );
  } else if (posts.length > 0 && shown.length === 0) {
    body = (
      <p className="mt-3 text-g-meta text-g-ink-3">
        No roles match that filter.{" "}
        <button type="button" className="text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center" onClick={() => setFilter("")}>Clear filter</button>
      </p>
    );
  } else {
    body = <ul className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">{shown.map(post => <OpenRoleRow key={post.id} post={post} onAsk={onAsk} />)}</ul>;
  }
  return (
    <section className="mt-10" aria-label={`Open roles from verified employees at ${companyName}`}>
      <h2 className={EYEBROW}>Open roles from verified employees</h2>
      {posts.length > 1 ? (
        <div className="mt-3">
          <label className="sr-only" htmlFor="goal-role-filter">Filter roles</label>
          <input
            id="goal-role-filter"
            type="search"
            role="searchbox"
            aria-label="Filter roles"
            value={filter}
            onChange={event => setFilter(event.target.value)}
            placeholder="Filter by role or location"
            className="w-full rounded-g-tile border border-g-control-edge bg-transparent px-3 py-2 text-g-meta text-g-ink placeholder:text-g-ink-3 max-gdesk:min-h-11"
          />
        </div>
      ) : null}
      {body}
    </section>
  );
}

// Each segment stays on one line; the wrap happens between segments, so a
// line never ends on a separator. A walk-in's date-time is its own line.
function metaSegments(post: PublicOpportunityPost, posted: string | null): ReactNode[] {
  const segments: ReactNode[] = [];
  if (post.location) segments.push(<span className="whitespace-nowrap">{post.location}</span>);
  if (posted) segments.push(<span className="whitespace-nowrap font-g-mono uppercase tracking-wide">Posted {posted}</span>);
  segments.push(<span className="whitespace-nowrap">{post.poster.kind === "firstName" ? `Posted by ${post.poster.firstName}` : "Posted by a verified employee"}</span>);
  return segments;
}

function OpenRoleRow({ post, onAsk }: { post: PublicOpportunityPost; onAsk: (post: PublicOpportunityPost) => void }) {
  const posted = formatDay(post.postedAt);
  const walkIn = post.kind === "walk_in" && post.walkInAt ? formatDayTime(post.walkInAt) : null;
  return (
    <li className="flex items-center gap-3 py-4 max-gdesk:flex-col max-gdesk:items-stretch">
      <div className="min-w-0 flex-1">
        <p className="text-g-label text-g-ink">{post.roleTitle}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-g-meta text-g-ink-3">
          {metaSegments(post, posted).map((segment, index) => (
            <Fragment key={index}>{index > 0 ? <span aria-hidden="true">·</span> : null}{segment}</Fragment>
          ))}
        </p>
        {walkIn ? (
          <p className="mt-0.5 flex items-center gap-1 font-g-mono uppercase tracking-wide text-g-meta text-g-ink-3"><CalendarDays aria-hidden="true" className="size-3.5" /> Walk-in · {walkIn}</p>
        ) : null}
      </div>
      <GoalButton variant="outline" className="shrink-0 max-gdesk:w-full" aria-label={`Ask for a referral for ${post.roleTitle}`} onClick={() => onAsk(post)}>
        Ask for a referral <ArrowRight aria-hidden="true" className="size-4" />
      </GoalButton>
    </li>
  );
}
