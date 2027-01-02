import { Gift, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { z } from "zod";
import { readCookieConsent } from "@/lib/cookieConsent";
import { readApiJson } from "@/lib/apiResponse";
import { takePrefetchedCredits } from "@/lib/creditsPrefetch";
import { earlyOrRequest } from "@/lib/requestsPrefetch";
import { cn } from "@/lib/utils";
import {
  CLAIM_OFFER_HREF,
  EARLY_BIRD_OFFER_ENABLED,
  shouldShowClaimOffer,
} from "@shared/earlyBirdOffer";
import { bandedOfferResponseSchema } from "@shared/subscriptionManagement";

const BANDED_OFFER_ENDPOINT = "/api/chargebee/banded/offer";

const summaryPaidCheckSchema = z.object({
  summary: z.object({
    plan: z.string(),
    subscriptionStatus: z.string().nullish(),
  }),
});

export type ClaimOfferButtonVariant = "sidebar" | "compact" | "floating" | "landing";

export interface GoalClaimOfferButtonProps {
  /** Override switch for deterministic tests; production defaults to shared EARLY_BIRD_OFFER_ENABLED. */
  enabled?: boolean;
  /** Suppress on referrer surfaces (D-055). */
  onReferrerSurface?: boolean;
  /** Suppress on /plans routes where the offer cards are already in view. */
  onPlansRoute?: boolean;
  /** Suppress when an active paid plan is held or subscription status is still unresolved. */
  hasActivePaidPlan?: boolean;
  variant?: ClaimOfferButtonVariant;
  dismissible?: boolean;
  className?: string;
}

const VARIANT_CLASSES: Readonly<Record<ClaimOfferButtonVariant, string>> = {
  sidebar:
    "g-hit flex min-h-10 w-full items-center justify-between gap-2 rounded-full border border-g-ink bg-g-surface px-3.5 py-2 text-g-small font-semibold text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover",
  compact:
    "g-hit inline-flex min-h-10 max-gdesk:min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-g-ink bg-g-surface px-3 py-1.5 text-g-badge font-semibold text-g-ink whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover",
  floating:
    "g-hit inline-flex min-h-10 items-center gap-2 rounded-full border border-g-ink bg-g-surface px-4 py-2 text-g-small font-semibold text-g-ink shadow-g-popover transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover",
  // Phone landing: a labelled pill in the content column, not a bare icon mid-page.
  landing:
    "g-hit inline-flex min-h-11 items-center gap-2 rounded-full border border-g-ink bg-g-surface px-4 py-2 text-g-small font-semibold text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover",
};

/**
 * Resolves whether a signed-in seeker already holds a paid plan, failing closed while
 * loading or when subscription state cannot be verified. Makes zero requests when
 * disabled, on a referrer surface, on /plans, or when signed out.
 */
// PERF-claim-offer-one-read (owner, 28 Dec 2026): the shell mounts two slots of this button - desktop and mobile - so
// two instances ask the same paid-plan question in the same millisecond, and the page pays for both reads of
// /api/credits/summary and /api/chargebee/banded/offer. They now share one in-flight read: the second slot joins the
// first's request instead of making its own. Sharing is in-flight only, so a later mount still asks afresh and nothing
// outlives the answer it needed. The fetch cannot move up to the slot owner without pulling this module - and the plan
// and subscription schemas it carries - into every route, which is the split ShellClaimOffer.tsx exists to keep.
const paidPlanReads = new Map<string, Promise<boolean>>();
function readPaidPlanBlockedOnce(token: string | null, read: () => Promise<boolean>): Promise<boolean> {
  const key = token ?? "anonymous";
  const existing = paidPlanReads.get(key);
  if (existing) return existing;
  const promise = read().finally(() => { if (paidPlanReads.get(key) === promise) paidPlanReads.delete(key); });
  paidPlanReads.set(key, promise);
  return promise;
}

/** The paid-plan question itself: true when the offer must not be shown. Shared by every slot that asks it. */
async function readPaidPlanBlocked(token: string | null): Promise<boolean> {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  // PERF-phone-budget-2500-next: a cookie-only session may take the early credit summary sw-prefetch.js started.
  const earlySummary = token ? null : takePrefetchedCredits();
  const [summaryRes, offerRes] = await Promise.all([
    earlyOrRequest(earlySummary, () => fetch("/api/credits/summary?role=job_seeker", { credentials: "include", headers })),
    // Both calls go through earlyOrRequest so a synchronous fetch throw rejects inside Promise.all, never
    // leaving the other promise unhandled.
    earlyOrRequest(null, () => fetch(BANDED_OFFER_ENDPOINT, { credentials: "include", headers })),
  ]);
  if (!summaryRes.ok) return true;
  const summaryJson = await readApiJson<Record<string, unknown>>(summaryRes, "Could not verify plan");
  const parsedSummary = summaryPaidCheckSchema.safeParse(summaryJson);
  if (!parsedSummary.success) return true;
  const { plan, subscriptionStatus } = parsedSummary.data.summary;
  const status = (subscriptionStatus ?? "").toLowerCase();
  if (plan !== "free" && (status === "active" || status === "non_renewing")) return true;
  if (!offerRes.ok) return true;
  const offerParsed = bandedOfferResponseSchema.safeParse(await offerRes.json());
  if (!offerParsed.success || !offerParsed.data.onSale) return true;
  return offerParsed.data.memberPlan !== null;
}

export function useClaimOfferPaidPlanBlocked({
  enabled = EARLY_BIRD_OFFER_ENABLED,
  isLoaded,
  isSignedIn,
  getToken,
  onReferrerSurface,
  currentPath,
}: {
  enabled?: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  getToken?: () => Promise<string | null>;
  onReferrerSurface: boolean;
  currentPath: string;
}): boolean {
  const onPlansRoute = /^\/plans(?:\/|\?|$)/.test(currentPath);
  const shouldCheckSignedIn =
    enabled === true &&
    !onReferrerSurface &&
    !onPlansRoute &&
    isLoaded &&
    isSignedIn;

  const [signedInBlocked, setSignedInBlocked] = useState(true);

  useEffect(() => {
    if (!shouldCheckSignedIn) {
      setSignedInBlocked(true);
      return;
    }
    let cancelled = false;
    setSignedInBlocked(true);

    const resolvePaidPlan = async () => {
      try {
        const token = getToken ? await getToken() : null;
        // Two slots ask this at once; the second joins the first's read instead of paying for it twice.
        const blocked = await readPaidPlanBlockedOnce(token, () => readPaidPlanBlocked(token));
        if (!cancelled) setSignedInBlocked(blocked);
      } catch {
        if (!cancelled) setSignedInBlocked(true);
      }
    };

    void resolvePaidPlan();
    return () => {
      cancelled = true;
    };
  }, [shouldCheckSignedIn, getToken]);

  if (!enabled || onReferrerSurface || onPlansRoute) return true;
  if (!isLoaded) return true;
  if (!isSignedIn) return false;
  return signedInBlocked;
}

/**
 * I18N-claim-offer-own-language: the words here stay English on purpose, and the element says so.
 * The signed-in app is English, so a Spanish label would promise a Spanish experience and then hand
 * the visitor English screens - worse than announcing English honestly. Same rule as the crawler-only
 * site nav in scripts/prerender-public-pages.tsx: an element whose text is in a language other than
 * its document's carries its own lang, so a screen reader reads "Claim offer" in an English voice on
 * /es and /pt-br instead of with Spanish phonetics. Translating the signed-in shell is its own row.
 *
 * Rounded outline "Claim offer" pill linking seekers/visitors to `/plans?offer=early-bird`.
 * Never marks `data-g-primary`, preserving each screen's single black primary commit.
 */
export function GoalClaimOfferButton({
  enabled = EARLY_BIRD_OFFER_ENABLED,
  onReferrerSurface = false,
  onPlansRoute = false,
  hasActivePaidPlan = false,
  variant = "sidebar",
  dismissible = false,
  className,
}: GoalClaimOfferButtonProps) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;
  const visible = shouldShowClaimOffer({
    enabled,
    onReferrerSurface,
    onPlansRoute,
    hasActivePaidPlan,
  });
  if (!visible) return null;

  const badge = (
    <span className="rounded bg-g-surface-sunken px-1.5 py-0.5 font-g-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-g-ink-2">
      BETA
    </span>
  );

  if (variant === "floating" && dismissible) {
    return (
      <div
        data-testid="goal-claim-offer-floating"
        className={cn("inline-flex items-center gap-1.5", className)}
      >
        <a href={CLAIM_OFFER_HREF} data-testid="goal-claim-offer-button" className={VARIANT_CLASSES.floating} lang="en">
          <Gift aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          <span>Claim offer</span>
          {badge}
        </a>
        <button
          type="button"
          aria-label="Dismiss early bird offer"
          lang="en"
          onClick={() => setDismissed(true)}
          className="g-hit inline-flex size-10 items-center justify-center rounded-full border border-g-hairline bg-g-surface text-g-ink-3 shadow-g-popover transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover hover:text-g-ink"
        >
          <X aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </button>
      </div>
    );
  }

  if (variant === "compact") {
    // Phone top bar: the gift-icon outline pill keeps the bar inside 390 px; the
    // accessible name still says what it is (BUG-3090).
    return (
      <a
        href={CLAIM_OFFER_HREF}
        data-testid="goal-claim-offer-button"
        aria-label="Claim offer"
        lang="en"
        className={cn(VARIANT_CLASSES.compact, "min-w-11 justify-center px-2.5", className)}
      >
        <Gift aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
      </a>
    );
  }

  if (variant === "landing") {
    return (
      <a
        href={CLAIM_OFFER_HREF}
        data-testid="goal-claim-offer-button"
        lang="en"
        className={cn(VARIANT_CLASSES.landing, className)}
      >
        <Gift aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        <span>Claim offer</span>
        {badge}
      </a>
    );
  }

  return (
    <a
      href={CLAIM_OFFER_HREF}
      data-testid="goal-claim-offer-button"
      lang="en"
      className={cn(VARIANT_CLASSES[variant], className)}
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        <Gift aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate">Claim offer</span>
      </span>
      {badge}
    </a>
  );
}

/**
 * Signed-out desktop landing floating bottom-left offer pill; stays hidden while the cookie
 * consent banner is undecided so two fixed overlays never collide.
 */
export function LandingClaimOfferPill({ enabled = EARLY_BIRD_OFFER_ENABLED }: { enabled?: boolean }) {
  const [cookieOpen, setCookieOpen] = useState(() => readCookieConsent() === null);

  useEffect(() => {
    if (!enabled || !cookieOpen) return;
    const syncCookieBanner = () => {
      setCookieOpen(readCookieConsent() === null);
    };
    window.addEventListener("storage", syncCookieBanner);
    document.addEventListener("click", syncCookieBanner);
    return () => {
      window.removeEventListener("storage", syncCookieBanner);
      document.removeEventListener("click", syncCookieBanner);
    };
  }, [enabled, cookieOpen]);

  if (!enabled || cookieOpen) return null;

  return (
    <div className="max-gdesk:hidden fixed bottom-5 left-5 z-30">
      <GoalClaimOfferButton enabled={enabled} variant="floating" dismissible />
    </div>
  );
}

/** The lazily loaded half of the shell slot: runs the paid-plan check and renders the matching button. */
export function ShellClaimOfferButton({
  enabled = EARLY_BIRD_OFFER_ENABLED,
  isLoaded,
  isSignedIn,
  getToken,
  onReferrerSurface,
  variant,
}: {
  enabled?: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  getToken?: () => Promise<string | null>;
  onReferrerSurface: boolean;
  variant: "sidebar" | "compact";
}) {
  const [currentPath] = useLocation();
  const blockedByPlan = useClaimOfferPaidPlanBlocked({ enabled, isLoaded, isSignedIn, getToken, onReferrerSurface, currentPath });
  if (!enabled || onReferrerSurface || blockedByPlan) return null;
  return (
    <GoalClaimOfferButton
      enabled={enabled}
      onReferrerSurface={onReferrerSurface}
      onPlansRoute={/^\/plans(?:\/|\?|$)/.test(currentPath)}
      hasActivePaidPlan={false}
      variant={variant}
    />
  );
}
