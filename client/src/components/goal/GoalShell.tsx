// GoalShell (D-048 §4.1, amended by D-477): 240px labeled desktop sidebar + top bar,
// top bar + bottom bar on phones. Nothing here fetches: credits, verification, menu and
// optional feature slots (Offer, Feedback, Warm Paths, Agents) arrive as props.
import { ArrowLeft } from "lucide-react";
import { DeferredMount } from "@/components/DeferredMount";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { applyShellTitle, seoTitleVersion } from "@/lib/pageTitle";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { BetaBadge } from "@/components/BetaNotice";
import { GOAL_NAV, GOAL_SIDEBAR_EXTRAS, goalNavFor, type GoalNavId } from "./nav";
import { AlertsTabBadge } from "./AlertsTabBadge";
import { GoalNum } from "./GoalNum";
import { GoalButton } from "./GoalButton";
import { SignedInAs, type SignedInIdentity } from "./SignedInAs";
import { useMobileAppShell } from "./mobileAppShell";

// PERF-phone-budget-2500-next: the More menu (feedback modal, install sheet, radix dialog) is not needed for
// the first paint; loading it on demand keeps it and its dialog chunk out of every page's route graph.
const GoalMoreMenu = lazy(() => import("./GoalMoreMenu").then(module => ({ default: module.GoalMoreMenu })));

export type GoalShellCredits =
  | { state: "ready"; count: number }
  | { state: "loading" }
  | { state: "error"; onRetry(): void }
  | null;

export type GoalShellProps = {
  active: GoalNavId;
  verifiedReferrer: boolean;
  pageTitle: string;
  credits: GoalShellCredits;
  /** D-467: false marks a referrer surface and hides the seeker allowance. */
  referralCountLinked?: boolean;
  /** D-493: optional identity line beside the desktop sidebar avatar; phone keeps the avatar alone. */
  account: { initials: string; menu?: ReactNode; identity?: SignedInIdentity | null };
  /** D-493: one-time first-landing welcome line, mounted at the top of the content column. */
  welcome?: ReactNode;
  languagePicker?: ReactNode;
  alertsHref: string;
  /** Designer review (W0): signed-out visitors get no bell — /alerts is a dead end without sign-in. */
  giveReferralHref?: string;
  hideBottomBar?: boolean;
  drawer?: ReactNode;
  /** Optional current pathname for highlighting sidebar items such as /ask or /referrer-home (D-477). */
  currentPath?: string;
  /** Reserved bottom-left sidebar slot for Claim offer pill (OFFER-claim-button-shell). */
  claimOfferSlot?: ReactNode;
  /** Compact mobile top-bar slot for Claim offer pill when enabled (OFFER-claim-button-shell). */
  phoneClaimOfferSlot?: ReactNode;
  /** Reserved bottom-left sidebar slot for Give Feedback trigger (FEEDBACK-ui). */
  feedbackSlot?: ReactNode;
  /** Flagged sidebar routes shown only when explicitly enabled (`D-153` zero dead ends). */
  warmPathsHref?: string | null;
  radarHref?: string | null;
  agentsHref?: string | null;
  children: ReactNode;
};

function CreditsPill({ credits, compact, linked }: { credits: GoalShellCredits; compact?: boolean; linked: boolean }) {
  if (credits === null) return null;
  if (credits.state === "loading") {
    return (
      <span data-testid="goal-credits-pill" aria-busy="true" className={cn("inline-flex items-center rounded-g-control border border-g-control-edge px-3", compact ? "h-9" : "h-8")}>
        <span className="h-3 w-16 rounded-g-control bg-g-surface-selected" />
      </span>
    );
  }
  if (credits.state === "error") {
    // Never show 0 when the balance failed to load.
    return (
      <span data-testid="goal-credits-pill" className={cn("inline-flex text-g-meta text-g-ink-2", compact ? "max-w-24 flex-col items-start gap-0" : "items-center gap-2 whitespace-nowrap")}>
        Balance didn't load
        <GoalButton size="xs" variant="ghost" onClick={credits.onRetry}>Retry</GoalButton>
      </span>
    );
  }
  // Comp: the numeral is mono, the unit is sans (button.credits.hit = 44px target via g-hit).
  // The count is referrals left, never "credits" (D-173, D-180, D-222, D-344); the
  // phone pill drops "left" but keeps the unit, so it is never a bare number.
  const unit = credits.count === 1 ? "referral" : "referrals";
  const count = <><GoalNum>{credits.count}</GoalNum><span>{" "}{compact ? unit : `${unit} left`}</span></>;
  const className = cn("inline-flex items-center gap-1.5 rounded-g-control border border-g-control-edge px-3 text-g-meta text-g-ink whitespace-nowrap", compact ? "h-9" : "h-8");
  if (!linked) {
    return (
      <span data-testid="goal-credits-pill" className={className}>
        {count}{compact ? <span className="sr-only"> left</span> : null}
      </span>
    );
  }
  return (
    <a
      href="/plans"
      data-testid="goal-credits-pill"
      aria-label={`${credits.count} ${unit} left. Open plan details`}
      className={cn(className, "g-hit transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover")}
    >
      {count}
    </a>
  );
}

function GiveReferralLink({ href, variant, active }: { href: string; variant: "rail" | "bar"; active?: boolean }) {
  if (variant === "rail") {
    const ReferIcon = GOAL_SIDEBAR_EXTRAS.refer.icon;
    return (
      <a
        data-testid="goal-give-referral"
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-10 w-full items-center gap-3 rounded-g-tile px-3 text-g-small font-medium transition-colors duration-(--g-dur-hover) ease-g-out",
          active ? "bg-g-ink font-semibold text-g-surface" : "text-g-ink-2 hover:bg-g-surface-hover hover:text-g-ink",
        )}
      >
        <ReferIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate">{GOAL_SIDEBAR_EXTRAS.refer.label}</span>
      </a>
    );
  }
  return (
    <a
      data-testid="goal-give-referral"
      href={href}
      className="group inline-flex min-h-11 flex-col justify-center text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink"
    >
      <span className="text-g-meta tracking-normal underline decoration-g-control-edge underline-offset-[3px] group-hover:decoration-g-ink">Give a referral</span>
      <span className="text-g-badge whitespace-nowrap text-g-ink-3 no-underline">Work email only</span>
    </a>
  );
}

function Avatar({ initials }: { initials: string }) {
  // Signed out there is no one to show: an empty grey circle reads as broken.
  if (!initials) return null;
  return (
    <button
      type="button"
      data-testid="goal-avatar"
      aria-label="Account menu"
      className="g-hit inline-flex size-8 items-center justify-center rounded-full bg-g-surface-selected text-[12px]/4 font-semibold tracking-[0.02em] text-g-ink-2 ring-1 ring-inset ring-g-hairline"
    >
      {initials}
    </button>
  );
}

function AccountSlot({ account, variant }: { account: GoalShellProps["account"]; variant?: "sidebar" | "topbar" }) {
  const inner = account.menu ? <>{account.menu}</> : <Avatar initials={account.initials} />;
  if (variant !== "sidebar") return inner;
  if (!account.menu && !account.initials) return null;
  return (
    <div className="flex w-full min-w-0 items-center gap-2 rounded-g-tile border border-g-hairline bg-g-surface px-2.5 py-2">
      {account.identity ? <SignedInAs {...account.identity} /> : null}
      {inner}
    </div>
  );
}

const PHONE_KEYBOARD_QUERY = "(max-width: 640px)";
/** A soft keyboard takes a large share of the layout viewport; browser chrome takes far less. */
const KEYBOARD_MIN_SHRINK_PX = 120;

/**
 * ASK-keyboard-send-clearance (issue 5219): on Android the soft keyboard shrinks the visual viewport
 * while the layout viewport keeps its height, so the sticky bottom bar stays at the layout bottom and
 * covers the composer's Send button. True only on a phone while the visual viewport is much shorter
 * than the layout viewport; an unknown viewport or a closed keyboard keeps the bar.
 */
export function usePhoneKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const phone = typeof window.matchMedia === "function" ? window.matchMedia(PHONE_KEYBOARD_QUERY) : null;
    const update = () => {
      const layoutHeight = document.documentElement.clientHeight || window.innerHeight;
      const shrunk = viewport.height > 0 && layoutHeight - viewport.height > KEYBOARD_MIN_SHRINK_PX;
      setOpen(Boolean(phone?.matches) && shrunk);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    phone?.addEventListener("change", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      phone?.removeEventListener("change", update);
    };
  }, []);
  return open;
}


/**
 * SHELL-by-state (owner ruling, 27 Dec 2026, relayed by main): the app frame is one component with three
 * parts - the chrome (rail + top bar), the page's one <main>, and the tail (drawer + phone bar) - so the
 * chrome can be a sibling of the main instead of its parent. A sign-in changes which chrome is on screen;
 * it no longer unmounts the page, so focus, scroll and node identity survive the moment a person commits.
 *
 * This hook is the read all three parts share: the route flags, the phone keyboard rule and the credits
 * rule. It fetches nothing beyond the phone-app-shell and keyboard listeners.
 */
export function useGoalShellModel({
  active,
  verifiedReferrer,
  credits,
  referralCountLinked = true,
  currentPath,
  hideBottomBar = false,
}: Pick<GoalShellProps, "active" | "verifiedReferrer" | "credits" | "referralCountLinked" | "currentPath" | "hideBottomBar">) {

  const items = goalNavFor(verifiedReferrer);
  // DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026) put Alerts in the middle of the
  // navigation, for everyone: a signed-out person lands on the sign-in door, never a dead end.
  // It is a navigation item like every other one, so it renders once per layout - the desktop
  // rail and the phone bar - and never again as a second control in the top bar.
  const resolvedPath = currentPath ?? (typeof window !== "undefined" ? window.location.pathname : "");
  const isAskRoute = resolvedPath.startsWith("/ask");
  const isReferrerHome = resolvedPath.startsWith("/referrer") && !resolvedPath.startsWith("/referrer/impact");
  const isRadarRoute = resolvedPath.startsWith("/radar");
  const isWarmRoute = resolvedPath.startsWith("/warm-paths");
  const isAgentsRoute = resolvedPath.startsWith("/agents");
  const isWallRoute = resolvedPath.startsWith("/wall");
  const isFindCurrent = active === "find" && !isAskRoute && !isReferrerHome && !isRadarRoute && !isWarmRoute && !isAgentsRoute && !isWallRoute;
  // D-467: decide by the surface, never by whether this person can also refer.
  const onReferrerSurface = !referralCountLinked || active === "queue";
  const visibleCredits = !onReferrerSurface ? credits : null;
  const balanceError = visibleCredits?.state === "error";
  // MOBILE-app-shell (D-435 (1)): phone-only app behaviour behind MOBILE_APP_SHELL (off).
  const app = useMobileAppShell();
  // ASK-keyboard-send-clearance (issue 5219): the phone bottom bar never covers a keyboard-open action.
  const keyboardOpen = usePhoneKeyboardOpen();
  const bottomBarHidden = hideBottomBar || keyboardOpen;
  const sidebarLinkClass = (isCurrent: boolean) => cn(
    "flex h-10 w-full items-center gap-3 rounded-g-tile px-3 text-g-small font-medium transition-colors duration-(--g-dur-hover) ease-g-out",
    isCurrent ? "bg-g-ink font-semibold text-g-surface" : "text-g-ink-2 hover:bg-g-surface-hover hover:text-g-ink",
  );
  const AskIcon = GOAL_SIDEBAR_EXTRAS.ask.icon;
  const ReferIcon = GOAL_SIDEBAR_EXTRAS.refer.icon;
  const RadarIcon = GOAL_SIDEBAR_EXTRAS.radar.icon;
  const WarmIcon = GOAL_SIDEBAR_EXTRAS.warmPaths.icon;
  const AgentsIcon = GOAL_SIDEBAR_EXTRAS.agents.icon;
  return {
    items,
    resolvedPath,
    isAskRoute,
    isReferrerHome,
    isRadarRoute,
    isWarmRoute,
    isAgentsRoute,
    isWallRoute,
    isFindCurrent,
    onReferrerSurface,
    visibleCredits,
    balanceError,
    app,
    keyboardOpen,
    bottomBarHidden,
    sidebarLinkClass,
    AskIcon,
    ReferIcon,
    RadarIcon,
    WarmIcon,
    AgentsIcon,
  };
}

export type GoalShellModel = ReturnType<typeof useGoalShellModel>;

/** The app frame's chrome: the 240px rail and the top bar. A sibling of the page's main, never its parent. */
export function GoalShellChrome({ p, model }: { p: GoalShellProps; model: GoalShellModel }) {
  const {
    active,
    verifiedReferrer,
    pageTitle,
    account,
    languagePicker,
    alertsHref,
    giveReferralHref = REFER_DOOR_ROUTE,
    claimOfferSlot,
    phoneClaimOfferSlot,
    feedbackSlot,
    warmPathsHref = null,
    radarHref = null,
    agentsHref = null,
  } = p;
  const referralCountLinked = p.referralCountLinked ?? true;
  const {
    resolvedPath,
    isAskRoute,
    isReferrerHome,
    isRadarRoute,
    isWarmRoute,
    isAgentsRoute,
    isWallRoute,
    isFindCurrent,
    onReferrerSurface,
    visibleCredits,
    balanceError,
    app,
    sidebarLinkClass,
    AskIcon,
    ReferIcon,
    RadarIcon,
    WarmIcon,
    AgentsIcon,
  } = model;

  // WCAG 2.4.2 (AUDIT-page-identity): the browser tab names this page. A page
  // that calls applySeo/applyPageTitle sets its own title; when it did not, the
  // shell's page name is the fallback. The version is captured during this
  // render, before children's effects run, so a title written in the same
  // commit wins.
  const versionAtRender = useRef(0);
  versionAtRender.current = seoTitleVersion();
  useEffect(() => {
    applyShellTitle(pageTitle, versionAtRender.current);
  }, [pageTitle]);
  return (
    <>
      {/* Desktop 240px labeled sidebar (D-477) */}
      <nav aria-label="Primary" className="max-gdesk:hidden gdesk:sticky gdesk:top-0 gdesk:h-screen gdesk:self-start gdesk:row-span-2 gdesk:col-start-1 gdesk:row-start-1 flex flex-col border-r border-g-hairline bg-g-surface-sunken px-3 py-4">
        <div className="max-gdesk:hidden flex h-10 items-center justify-between gap-2 px-3">
          <a href="/" className="text-[15px]/5 font-bold tracking-[-0.02em] text-g-ink">skipwait.me</a>
          <BetaBadge tone="goal" />
        </div>
        <div className="mt-3 flex w-full flex-col gap-1">
          <a href={GOAL_NAV.find.href} aria-current={isFindCurrent ? "page" : undefined} className={sidebarLinkClass(isFindCurrent)}>
            <GOAL_NAV.find.icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{GOAL_NAV.find.railLabel}</span>
          </a>
          <a href={GOAL_NAV.wall.href} aria-current={isWallRoute ? "page" : undefined} className={sidebarLinkClass(isWallRoute)}>
            <GOAL_NAV.wall.icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{GOAL_NAV.wall.label}</span>
          </a>
          <a href={GOAL_SIDEBAR_EXTRAS.ask.href} aria-current={isAskRoute ? "page" : undefined} className={sidebarLinkClass(isAskRoute)}>
            <AskIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{GOAL_SIDEBAR_EXTRAS.ask.label}</span>
          </a>
          {verifiedReferrer ? (
            <a href={GOAL_SIDEBAR_EXTRAS.refer.verifiedHref} aria-current={isReferrerHome ? "page" : undefined} className={sidebarLinkClass(isReferrerHome)}>
              <ReferIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{GOAL_SIDEBAR_EXTRAS.refer.label}</span>
            </a>
          ) : (
            <GiveReferralLink href={giveReferralHref} variant="rail" />
          )}
          <a href={GOAL_NAV.asks.href} aria-current={active === "asks" ? "page" : undefined} className={sidebarLinkClass(active === "asks")}>
            <GOAL_NAV.asks.icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate capitalize">{GOAL_NAV.asks.railLabel}</span>
          </a>
          <a href={alertsHref} aria-current={active === "alerts" ? "page" : undefined} className={sidebarLinkClass(active === "alerts")}>
            <GOAL_NAV.alerts.icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{GOAL_NAV.alerts.railLabel}</span>
          </a>
          {verifiedReferrer ? (
            <a href={GOAL_NAV.queue.href} aria-current={active === "queue" ? "page" : undefined} className={sidebarLinkClass(active === "queue")}>
              <GOAL_NAV.queue.icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{GOAL_NAV.queue.railLabel}</span>
            </a>
          ) : null}
          <a href={GOAL_NAV.inbox.href} aria-current={active === "inbox" ? "page" : undefined} className={sidebarLinkClass(active === "inbox")}>
            <GOAL_NAV.inbox.icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{GOAL_NAV.inbox.railLabel}</span>
          </a>
          {radarHref ? (
            <a href={radarHref} aria-current={isRadarRoute ? "page" : undefined} className={sidebarLinkClass(isRadarRoute)}>
              <RadarIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{GOAL_SIDEBAR_EXTRAS.radar.label}</span>
            </a>
          ) : null}
          {warmPathsHref ? (
            <a href={warmPathsHref} aria-current={isWarmRoute ? "page" : undefined} className={sidebarLinkClass(isWarmRoute)}>
              <WarmIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{GOAL_SIDEBAR_EXTRAS.warmPaths.label}</span>
            </a>
          ) : null}
          {agentsHref ? (
            <a href={agentsHref} aria-current={isAgentsRoute ? "page" : undefined} className={sidebarLinkClass(isAgentsRoute)}>
              <AgentsIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{GOAL_SIDEBAR_EXTRAS.agents.label}</span>
            </a>
          ) : null}
        </div>
        <div className="mt-auto flex w-full flex-col gap-1.5 border-t border-g-hairline pt-3">
          {/* SHELL-by-state (owner ruling, 27 Dec 2026): the app frame carries Pricing and Plans too, so a
              signed-in person is never further from the price than a visitor is. They were only inside the
              More menu, which is one tap and renders its links on open; this puts them in the rail, where the
              public header has them. On a phone the More menu stays the door (the bar has no room). */}
          <div className="flex items-center gap-3 px-3 pb-1 text-g-meta text-g-ink-2">
            <a href="/pricing" aria-current={resolvedPath === "/pricing" ? "page" : undefined} className="inline-flex min-h-11 items-center hover:text-g-ink aria-[current=page]:font-semibold aria-[current=page]:text-g-ink">Pricing</a>
            <a href="/plans" aria-current={resolvedPath === "/plans" ? "page" : undefined} className="inline-flex min-h-11 items-center hover:text-g-ink aria-[current=page]:font-semibold aria-[current=page]:text-g-ink">Plans</a>
          </div>
          {!onReferrerSurface ? claimOfferSlot : null}
          {feedbackSlot}
          <DeferredMount ms={1200}><GoalMoreMenu variant="rail" radarHref={radarHref} /></DeferredMount>
          <AccountSlot account={account} variant="sidebar" />
        </div>
      </nav>

      {/* Top bar. data-goal-topbar scopes index.css scroll-padding-top so focus and scrollIntoView stop
          below the sticky bar; data-goal-topbar-tall exposes the 88px phone balance-error height (D-599). */}
      <header data-goal-topbar="" data-goal-topbar-tall={balanceError ? "" : undefined} className={cn("sticky top-0 z-20 self-start gdesk:col-start-2 gdesk:col-end-[-1] gdesk:row-start-1 flex h-14 items-center gap-2 border-b border-g-hairline bg-g-surface pr-3 pl-6", "max-gdesk:gap-1 max-gdesk:pr-1 max-gdesk:pl-2.5", balanceError && "max-gdesk:h-[88px]")}>
        {/* phone: avatar left, no wordmark (BRIEF.md §149) */}
        <span className="gdesk:hidden mx-0.5 flex items-center gap-2">
          {app.backHref ? (
            <a href={app.backHref} aria-label="Back" onClick={app.onBackClick} className="g-hit -ml-1 inline-flex size-11 items-center justify-center rounded-g-control text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover">
              <ArrowLeft aria-hidden="true" className="size-5" strokeWidth={1.75} />
            </a>
          ) : null}
          {/* The top bar already has its own alerts control; keep one bell on phones. */}
          <span className="[&_[data-skipwait-notification-bell]]:hidden"><AccountSlot account={account} /></span>
          {/* A detail screen's back arrow takes this door's place, so the bar fits a 320 px phone; every tab keeps it. */}
          {!verifiedReferrer && !app.backHref ? <GiveReferralLink href={giveReferralHref} variant="bar" /> : null}
        </span>
        {/* The shell's page name is chrome, never a heading: each page owns its one h1 (AUDIT-page-identity). */}
        <span className="max-gdesk:hidden text-g-meta text-g-ink-3" data-testid="goal-shell-page-title">{pageTitle}</span>
        <span className="ml-auto flex items-center gap-2">
          {!onReferrerSurface && phoneClaimOfferSlot ? <span className="gdesk:hidden">{phoneClaimOfferSlot}</span> : null}
          {languagePicker}
          <span className="max-gdesk:hidden"><CreditsPill credits={visibleCredits} linked={referralCountLinked} /></span>
          <span className="gdesk:hidden"><CreditsPill credits={visibleCredits} compact linked={referralCountLinked} /></span>
        </span>
      </header>
    </>
  );
}

/** The drawer is the frame's third grid column: chrome, never part of the page. */
export function GoalShellDrawer({ drawer }: { drawer?: ReactNode }) {
  return <>{drawer ? <div className="max-gdesk:hidden max-[1023px]:hidden gdesk:col-start-3 gdesk:row-start-2">{drawer}</div> : null}</>;
}

/** The phone bottom bar. Its own classes place it, so it can sit before or after the main. */
export function GoalShellBottomBar({ active, radarHref = null, model }: { active: GoalNavId; radarHref?: string | null; model: GoalShellModel }) {
  const { items, bottomBarHidden, app } = model;
  return (
    <>

      {!bottomBarHidden ? (
        <nav data-goal-bottom-bar="" aria-label="Primary" className="gdesk:hidden max-gdesk:sticky max-gdesk:bottom-0 max-gdesk:z-20 max-gdesk:col-start-1 max-gdesk:row-start-2 max-gdesk:row-end-[-1] max-gdesk:self-end flex h-14 items-stretch border-t border-g-hairline bg-g-surface">
          {items.map(item => (
            <a
              key={item.id}
              href={item.href}
              onClick={app.enabled ? event => app.onTabClick(event, item.href) : undefined}
              aria-current={item.id === active ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-g-badge leading-[1.15] text-g-ink-3",
                item.id === active && "font-semibold text-g-ink",
              )}
            >
              <item.icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
              <span className="flex items-center gap-1">{item.railLabel}{item.id === "alerts" ? <DeferredMount ms={800}><AlertsTabBadge /></DeferredMount> : null}</span>
            </a>
          ))}
          {/* MOBILE-tab-bar-cls (issue 5412): hold the fifth equal column from first paint, so the four tabs never narrow when the lazy More chunk arrives. */}
          <DeferredMount ms={800} fallback={<span aria-hidden="true" className="flex flex-1" />}><GoalMoreMenu variant="bar" radarHref={radarHref} /></DeferredMount>
        </nav>
      ) : null}
    </>
  );
}

/**
 * The whole app frame in one component: the shape every app page already renders, kept so its own tests
 * and the pages that want the app chrome whatever the sign-in state keep working. GoalFrame renders the
 * same three parts around a main that outlives a sign-in.
 */
export function GoalShell(p: GoalShellProps) {
  const model = useGoalShellModel(p);
  const { app, keyboardOpen, balanceError, bottomBarHidden } = model;
  const { drawer, welcome, children } = p;
  return (

    <div
      data-testid="goal-shell"
      data-mobile-app-shell={app.enabled ? "" : undefined}
      data-goal-keyboard-open={keyboardOpen ? "" : undefined}
      className={cn(
        "g-scope grid min-h-screen max-gdesk:grid-cols-[minmax(0,1fr)]",
        drawer ? "gdesk:grid-cols-[240px_minmax(0,1fr)] min-[1024px]:grid-cols-[240px_minmax(0,1fr)_var(--g-drawer-w)]" : "gdesk:grid-cols-[240px_minmax(0,1fr)]",
        "gdesk:grid-rows-[var(--g-topbar-h)_minmax(0,1fr)]",
        balanceError
          ? bottomBarHidden
            ? "max-gdesk:grid-rows-[88px_minmax(calc(100vh-88px),auto)]"
            : "max-gdesk:grid-rows-[88px_minmax(calc(100vh-88px-56px),auto)_56px]"
          : bottomBarHidden
            ? "max-gdesk:grid-rows-[56px_minmax(calc(100vh-56px),auto)]"
            : "max-gdesk:grid-rows-[56px_minmax(calc(100vh-56px-56px),auto)_56px]",
      )}
    >
      <GoalShellChrome p={p} model={model} />


      <main id="main-content" tabIndex={-1} className="max-gdesk:col-start-1 max-gdesk:row-start-2 gdesk:col-start-2 gdesk:row-start-2 min-w-0 outline-none">
        {app.pullLabel ? <p role="status" className="gdesk:hidden pointer-events-none fixed inset-x-0 top-16 z-30 mx-auto w-fit rounded-full border border-g-hairline bg-g-surface px-3 py-1 text-g-meta text-g-ink-2">{app.pullLabel}</p> : null}
        {welcome}
        {children}
      </main>

      <GoalShellDrawer drawer={drawer} />
      <GoalShellBottomBar active={p.active} radarHref={p.radarHref} model={model} />
    </div>
  );
}

