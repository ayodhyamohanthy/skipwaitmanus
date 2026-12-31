// D-048-p3-discovery + WALL-front (D-568 (3)(d), D-569): the goal /wall, "Referrals offered".
// Verified employees' live posts and live referral drives for their own company, filtered by
// company, role and location. The commit is "Request a referral" on the chosen opening; the
// anonymity line stays; a paid placement stays labelled "Featured listing · paid placement" and
// partner tips stay labelled (D-040). Same endpoints and hand-off as before, plus public JSON
// (/api/opportunities, /api/drives) and matching ItemList JSON-LD; the goal UI shows no pay row.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ExternalLink } from "lucide-react";
import { useAuth } from "@/_core/auth";
import { GOAL_NAV, GoalButton, GoalEmptyState, GoalErrorState, GoalListRow, GoalNextStep, GoalSkeletonRows, GoalVerifiedMark } from "@/components/goal";
import { postRulesCountLabel } from "@/components/opportunities/PostRulesGate";
import { WallDrivesSection, type WallDrivesViewState } from "@/components/wall-front/WallDrivesSection";
import { WallFilterBar } from "@/components/wall-front/WallFilterBar";
import {
  EMPTY_WALL_FILTERS, fetchWallDrives, filterWallDrives, filterWallOpportunities, parseWallFilters,
  wallFilterSearch, wallFiltersActive, wallItemListJsonLd, wallOpportunitiesResponseSchema,
  type WallFilters, type WallOpportunity,
} from "@/components/wall-front/wallFront";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import { applySeo } from "@/lib/seo";
import { publicRoute } from "@shared/publicRoutes";
import type { PublicReferralDrive } from "@shared/referralDrives";
import { DiscoveryFrame } from "./DiscoveryFrame";
import { GoalShareActions, GoalZeroActivityShare } from "./GoalShareActions";

export const GOAL_PAGE = { goalLine: "Referrals offered by verified employees." } as const;

// The /api/partners row (same shape as the kit PartnerModuleCard reads; declared here so the page imports nothing from a kit file).
type PartnerModuleRow = { id: number; partnerName: string; headline: string; description: string | null; ctaLabel: string; ctaUrl: string };
type DirectoryCompany = { slug: string; name: string; domains: string[] };
type WallItem = { kind: "opportunity"; opportunity: WallOpportunity } | { kind: "partner"; module: PartnerModuleRow };

const WALL_ROUTE = publicRoute("/wall");
const SEO_TITLE = WALL_ROUTE?.title ?? "Referrals offered by verified employees";
const SEO_DESCRIPTION = WALL_ROUTE?.description ?? "Roles and referral drives verified employees offer to refer for. Filter by company, role or location.";
const LOAD_ERROR = "Referrals offered are temporarily unavailable. Please try again.";
const FEATURED_LABEL = "Featured listing · paid placement";
const ORGANIC_LABEL = "Employee-shared opening";

function formatReassuranceBody(errorMessage: string, reassurance: string): string {
  const trimmed = errorMessage.trim();
  if (!trimmed) return reassurance;
  const punctuated = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  return `${punctuated} ${reassurance}`;
}

function formatWalkIn(opportunity: WallOpportunity) {
  if (!opportunity.walkInAt) return "Walk-in details shared";
  const start = new Date(opportunity.walkInAt);
  const date = start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = start.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (!opportunity.walkInEndsAt) return `${date} · ${time}`;
  const end = new Date(opportunity.walkInEndsAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${date} · ${time}–${end}`;
}

const placementLabel = (opportunity: WallOpportunity) => (opportunity.isSponsored ? FEATURED_LABEL : ORGANIC_LABEL);
const whenLabel = (opportunity: WallOpportunity) => (opportunity.kind === "walk_in" ? `Walk-in · ${formatWalkIn(opportunity)}` : "Hiring now");

function PartnerRow({ module }: { module: PartnerModuleRow }) {
  const trackClick = () => { void fetch(`/api/partners/${module.id}/click`, { method: "POST", credentials: "include" }).catch(() => undefined); };
  return (
    <li data-skipwait-screen="partner-module" className="rounded-g-tile border border-g-hairline px-3 py-3">
      <p className="text-g-meta text-g-ink-3">Partner tip · {module.partnerName}</p>
      <p className="mt-1 text-g-label text-g-ink">{module.headline}</p>
      {module.description ? <p className="mt-1 text-g-meta text-g-ink-2">{module.description}</p> : null}
      <a href={module.ctaUrl} target="_blank" rel="noopener noreferrer" onClick={trackClick} className="mt-2 inline-flex items-center gap-1.5 text-g-label text-g-ink underline underline-offset-[3px]">
        {module.ctaLabel}<ExternalLink aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      </a>
    </li>
  );
}

export default function GoalWall() {
  const [, go] = useLocation();
  const { isSignedIn, openSignIn } = useAuth();
  const referrerAccess = useReferrerAccess();
  const canShareDrive = referrerAccess.status === "verified" || referrerAccess.status === "code_required";
  const [opportunities, setOpportunities] = useState<WallOpportunity[]>([]);
  const [partners, setPartners] = useState<PartnerModuleRow[]>([]);
  const [directory, setDirectory] = useState<DirectoryCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filters, setFilters] = useState<WallFilters>(() => parseWallFilters(typeof window !== "undefined" ? window.location.search : ""));
  const [drives, setDrives] = useState<PublicReferralDrive[]>([]);
  const [drivesView, setDrivesView] = useState<WallDrivesViewState>("loading");
  const [drivesReloadKey, setDrivesReloadKey] = useState(0);
  const retry = () => { setError(""); setLoading(true); setReloadKey(key => key + 1); };
  const retryDrives = () => { setDrivesView("loading"); setDrivesReloadKey(key => key + 1); };

  useEffect(() => {
    let active = true;
    void fetch("/api/opportunities", { credentials: "include" }).then(async response => {
      const payload = await readApiJson<{ opportunities?: unknown[]; error?: string }>(response, LOAD_ERROR);
      if (!response.ok) throw new Error(payload.error || "We could not load referrals offered right now");
      const parsed = wallOpportunitiesResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error(LOAD_ERROR);
      if (active) setOpportunities(parsed.data);
    }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : LOAD_ERROR); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reloadKey]);
  useEffect(() => {
    let active = true;
    void fetchWallDrives().then(result => {
      if (!active) return;
      if (result.status === "ok") { setDrives(result.drives); setDrivesView("ok"); }
      else if (result.status === "off") { setDrives([]); setDrivesView("off"); }
      else setDrivesView("error");
    });
    return () => { active = false; };
  }, [drivesReloadKey]);
  useEffect(() => {
    let active = true;
    void fetch("/api/partners", { credentials: "include" }).then(async response => {
      if (!response.ok) return;
      const payload = await readApiJson<{ modules?: PartnerModuleRow[] }>(response, "Partner recommendations are unavailable");
      if (active) setPartners(payload.modules || []);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  // Company names for the verified line. Best effort: without it the domain shows.
  useEffect(() => {
    let active = true;
    void fetch("/api/companies").then(async response => {
      if (!response.ok) return;
      const payload = await response.json() as { companies?: DirectoryCompany[] };
      if (active && Array.isArray(payload.companies)) setDirectory(payload.companies);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  // /wall?opening=<id> deep links select that opening.
  useEffect(() => {
    const openingId = Number(new URLSearchParams(window.location.search).get("opening"));
    if (opportunities.some(opportunity => opportunity.id === openingId)) setSelectedId(openingId);
  }, [opportunities]);
  useEffect(() => {
    if (selectedId == null) return;
    const timer = setTimeout(() => {
      const isDesktop = typeof window !== "undefined" && (typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 641px)").matches : (window.innerWidth ?? 0) >= 641);
      if (isDesktop) {
        const node = document.getElementById(`opening-${selectedId}`);
        if (node && typeof node.scrollIntoView === "function") node.scrollIntoView({ block: "nearest", behavior: "instant" });
      } else {
        const actionStep = document.getElementById("selected-opening-step");
        if (actionStep && typeof actionStep.scrollIntoView === "function") {
          actionStep.scrollIntoView({ block: "start", behavior: "instant" });
        }
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [opportunities, selectedId]);

  const companyNameOf = useCallback((domain: string): string | undefined => directory.find(company => company.domains.includes(domain))?.name, [directory]);
  const companyOf = (domain: string) => directory.find(company => company.domains.includes(domain));
  const filteredOpportunities = useMemo(() => filterWallOpportunities(opportunities, filters, companyNameOf), [opportunities, filters, companyNameOf]);
  const filteredDrives = useMemo(() => filterWallDrives(drives, filters), [drives, filters]);
  const companyOptions = useMemo(() => {
    const options = new Set<string>();
    for (const row of opportunities) {
      const name = companyNameOf(row.companyDomain);
      if (name) options.add(name);
      options.add(row.companyDomain);
    }
    for (const drive of drives) options.add(drive.companyName ?? drive.companyDomain);
    return Array.from(options).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [opportunities, drives, companyNameOf]);

  // Matching JSON-LD (D-443): the visible filtered posts and drives, never a private field.
  useEffect(() => {
    applySeo({
      title: SEO_TITLE,
      description: SEO_DESCRIPTION,
      path: "/wall",
      jsonLd: wallItemListJsonLd(filteredOpportunities, filteredDrives, companyNameOf, SEO_TITLE),
    });
  }, [filteredOpportunities, filteredDrives, companyNameOf]);

  const applyFilters = (next: WallFilters) => {
    setFilters(next);
    if (typeof window === "undefined") return;
    const rawOpening = Number(new URLSearchParams(window.location.search).get("opening"));
    const openingId = Number.isInteger(rawOpening) && rawOpening > 0 ? rawOpening : null;
    window.history.replaceState(null, "", `/wall${wallFilterSearch(next, openingId)}`);
  };
  const changeFilters = (patch: Partial<WallFilters>) => applyFilters({ ...filters, ...patch });
  const clearFilters = () => applyFilters(EMPTY_WALL_FILTERS);

  // Contextual partner slot, as on the kit page: after every third opening, one labelled partner tip.
  const items = useMemo(() => {
    const out: WallItem[] = [];
    filteredOpportunities.forEach((opportunity, index) => {
      out.push({ kind: "opportunity", opportunity });
      const slot = partners[(Math.floor(index / 3) - 1 + partners.length) % Math.max(1, partners.length)];
      if ((index + 1) % 3 === 0 && slot) out.push({ kind: "partner", module: slot });
    });
    return out;
  }, [filteredOpportunities, partners]);

  const selected = filteredOpportunities.find(opportunity => opportunity.id === selectedId) ?? filteredOpportunities[0];
  const hasListings = opportunities.length + drives.length > 0;
  const hasMatches = filteredOpportunities.length + filteredDrives.length > 0;

  const useOpportunity = (opportunity: WallOpportunity) => {
    if (!opportunity.targetRoleUrl) return;
    const draft = readReferralDraft();
    localStorage.setItem("bridge-target-url", opportunity.targetRoleUrl);
    // The goal UI carries no pay row (D-071; token audit R6), so no pay value rides into the draft.
    localStorage.removeItem("bridge-target-compensation");
    saveReferralDraft({ name: draft?.name || "", targetUrl: opportunity.targetRoleUrl });
    go("/start");
  };

  const intro = (
    <header className="max-w-2xl">
      <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-2 text-g-body text-g-ink-2">Employees who verified a work email offer referrals here for roles at their own company, and can publish a 30-day referral drive. Filter by company, role or location. Each listing shows the company, the role and any rules the poster set — never an employee name, a candidate name or a resume unless the poster chose to show a first name.</p>
    </header>
  );

  const quietLinks = (
    <div className="mt-6 grid gap-1 text-g-meta text-g-ink-2">
      <p>Work here? <a href="/post-opportunity" className="g-hit text-g-ink underline underline-offset-[3px]">Share an opening you can refer for</a></p>
      {canShareDrive ? <p><a href="/drives/new" className="g-hit text-g-ink underline underline-offset-[3px]">Share a referral drive</a></p> : null}
      {canShareDrive ? <p><a href="/referrer/wall-link" className="g-hit text-g-ink underline underline-offset-[3px]">Public referrals link</a></p> : null}
      <p>For employers: <a href="/employer" className="g-hit text-g-ink underline underline-offset-[3px]">sponsor roles</a>, always shown as a labelled featured listing.</p>
    </div>
  );

  const drivesSection = <WallDrivesSection state={drivesView} drives={filteredDrives} companyNameOf={companyNameOf} onRetry={retryDrives} />;
  const filterBar = !loading && !error ? (
    <WallFilterBar
      filters={filters}
      onChange={changeFilters}
      onClear={clearFilters}
      companyOptions={companyOptions}
      shownCount={filteredOpportunities.length + filteredDrives.length}
      totalCount={opportunities.length + drives.length}
    />
  ) : null;

  let body;
  if (loading) {
    body = <GoalSkeletonRows density="ask" count={4} className="mt-6 px-0" />;
  } else if (error) {
    body = <GoalErrorState className="mt-6 px-0 max-gdesk:px-0" title="We couldn’t load referrals offered" body={formatReassuranceBody(error, "Nothing was lost. Your saved roles and requests are unchanged.")} retry={{ label: "Try again", onClick: retry }} />;
  } else if (!selected) {
    const emptyTitle = !hasListings
      ? "No referrals offered yet."
      : !hasMatches
        ? "No referrals match these filters."
        : "No posted roles match these filters.";
    const emptyBody = !hasListings
      ? "Verified employees publish openings and referral drives here for their own company. You can still request a referral with a job link you already have."
      : !hasMatches
        ? "Try a broader company, role or location, or clear the filters to see everything listed."
        : "These referral drives match your filters. Clear the filters to see every posted role.";
    body = (
      <div className="mt-6 max-w-2xl">
        {drivesSection}
        <div className={filteredDrives.length > 0 ? "mt-4" : undefined}>
          <GoalEmptyState className="px-0 max-gdesk:px-0" title={emptyTitle} body={emptyBody} />
        </div>
        {hasListings && wallFiltersActive(filters) ? (
          <div className="mt-4"><GoalButton variant="outline" size="sm" onClick={clearFilters}>Clear filters</GoalButton></div>
        ) : null}
        <div className="mt-4">
          <GoalNextStep reason="Paste the employer’s job link and send one referral request.">
            <div className="mt-4"><GoalButton variant="primary" onClick={() => go("/start")}>Request a referral</GoalButton></div>
          </GoalNextStep>
        </div>
        {!hasListings ? <GoalZeroActivityShare className="mt-6" /> : null}
        {quietLinks}
      </div>
    );
  } else {
    const company = companyOf(selected.companyDomain);
    const position = filteredOpportunities.findIndex(opportunity => opportunity.id === selected.id) + 1;
    body = (
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 gdesk:grid-cols-[minmax(0,1fr)_minmax(0,400px)] gdesk:items-start">
        <div id="selected-opening-step" className="order-first gdesk:order-2 gdesk:sticky gdesk:top-6">
          <GoalNextStep>
            <p className="mt-3 text-g-meta text-g-ink-3">{placementLabel(selected)} · {position} of {filteredOpportunities.length}</p>
            <h3 className="mt-1 text-g-heading text-g-ink">{selected.roleTitle}</h3>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-g-meta text-g-ink-2">
              <GoalVerifiedMark as="span" mutedText>Verified employee at</GoalVerifiedMark>
              {company ? <a href={`/explore/${company.slug}`} className="text-g-ink underline underline-offset-[3px]">{company.name}</a> : <span>{selected.companyDomain}</span>}
            </div>
            <p className="mt-2 text-g-meta text-g-ink-2">{selected.poster?.kind === "firstName" ? `Posted by ${selected.poster.firstName}` : "Identity hidden"}</p>
            <dl className="mt-3 grid gap-1 text-g-meta">
              <div className="flex gap-2"><dt className="text-g-ink-3">When</dt><dd className="text-g-ink">{whenLabel(selected)}</dd></div>
              {selected.location ? <div className="flex gap-2"><dt className="text-g-ink-3">Where</dt><dd className="text-g-ink">{selected.location}</dd></div> : null}
            </dl>
            {selected.rules && selected.rules.length > 0 ? (
              <div data-testid="wall-selected-rules" className="mt-4 grid gap-2 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
                <p className="text-g-label text-g-ink">{postRulesCountLabel(selected.rules.length)}</p>
                <ol className="grid gap-1 text-g-meta text-g-ink-2">
                  {selected.rules.map((rule, index) => <li key={index}>{rule.text}</li>)}
                </ol>
                <a href="/report" className="w-fit text-g-meta text-g-ink-2 underline underline-offset-[3px]">Report rules</a>
              </div>
            ) : null}
            <div className="mt-4">
              <GoalButton variant="primary" onClick={() => useOpportunity(selected)} disabledReason={selected.targetRoleUrl ? undefined : "No role link to send"}>Request a referral</GoalButton>
            </div>
            {selected.targetRoleUrl ? null : <p className="mt-2 text-g-meta text-g-ink-2">This walk-in has no role link yet. You can still attend with the shared details.</p>}
          </GoalNextStep>
          <section aria-label="Share this opening" className="mt-4">
            <p className="mb-2 text-g-meta text-g-ink-3">Share this opening</p>
            <GoalShareActions title={`${selected.roleTitle} at ${selected.companyDomain}`} message={`A verified employee shared a hiring signal for ${selected.roleTitle} at ${selected.companyDomain}. See if this opening is relevant to you:`} link={`${window.location.origin}/wall?opening=${selected.id}`} />
          </section>
          {quietLinks}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 gdesk:order-1">
          {drivesSection}
          <ul aria-label="Referrals offered" className="grid grid-cols-[minmax(0,1fr)] gap-1">
            {items.map(item => item.kind === "partner"
              ? <PartnerRow key={`partner-${item.module.id}-${item.module.headline}`} module={item.module} />
              : <GoalListRow key={`opening-${item.opportunity.id}`} id={`opening-${item.opportunity.id}`} density="ask" selected={item.opportunity.id === selected.id} onSelect={() => setSelectedId(item.opportunity.id)}
                  title={item.opportunity.roleTitle}
                  meta={`${placementLabel(item.opportunity)} · ${companyNameOf(item.opportunity.companyDomain) ?? item.opportunity.companyDomain}${item.opportunity.rules?.length ? ` · ${postRulesCountLabel(item.opportunity.rules.length)}` : ""}`}
                  footer={[item.opportunity.location, whenLabel(item.opportunity)].filter(Boolean).join(" · ")} />)}
          </ul>
        </div>
      </div>
    );
  }

  const account = isSignedIn
    ? <a href={GOAL_NAV.asks.href} className="inline-flex min-h-11 items-center whitespace-nowrap text-g-ink hover:underline max-gdesk:min-w-11 max-gdesk:justify-center">{GOAL_NAV.asks.label}</a>
    : <GoalButton size="sm" variant="ghost" onClick={() => openSignIn()} className="max-gdesk:min-w-11">Sign in</GoalButton>;

  return (
    <DiscoveryFrame screen="opportunity-wall" page="discovery-wall" current="/wall" account={account}>
      {intro}
      {filterBar}
      {body}
    </DiscoveryFrame>
  );
}
