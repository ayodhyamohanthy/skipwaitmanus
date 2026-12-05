// GoalShell (spec §4.1): rail + top bar on desktop, top bar + bottom bar on
// phones. The wordmark is a wordmark, not a black block (BRIEF.md §116).
// Nothing here fetches: credits, verification and menu arrive as props.
import { ArrowLeft, Bell } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { BetaBadge } from "@/components/BetaNotice";
import { goalNavFor, type GoalNavId } from "./nav";
import { GoalMoreMenu } from "./GoalMoreMenu";
import { GoalNum } from "./GoalNum";
import { GoalButton } from "./GoalButton";
import { useMobileAppShell } from "./mobileAppShell";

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
  account: { initials: string; menu?: ReactNode };
  languagePicker?: ReactNode;
  alertsHref: string;
  /** Designer review (W0): signed-out visitors get no bell — /alerts is a dead end without sign-in. */
  showAlerts?: boolean;
  giveReferralHref?: string;
  hideBottomBar?: boolean;
  drawer?: ReactNode;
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

function GiveReferralLink({ href, variant }: { href: string; variant: "rail" | "bar" }) {
  return (
    <a
      data-testid="goal-give-referral"
      href={href}
      className={cn(
        "group inline-flex flex-col text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink",
        variant === "rail" ? "items-center rounded-g-control py-1.5" : "min-h-11 justify-center",
      )}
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

function AccountSlot({ account }: { account: GoalShellProps["account"] }) {
  return account.menu ? <>{account.menu}</> : <Avatar initials={account.initials} />;
}

export function GoalShell({ active, verifiedReferrer, pageTitle, credits, referralCountLinked = true, account, languagePicker, alertsHref, showAlerts = true, giveReferralHref = referrerSignInHref(), hideBottomBar = false, drawer, children }: GoalShellProps) {
  const items = goalNavFor(verifiedReferrer);
  // D-467: decide by the surface, never by whether this person can also refer.
  const visibleCredits = referralCountLinked && active !== "queue" ? credits : null;
  const balanceError = visibleCredits?.state === "error";
  // MOBILE-app-shell (D-435 (1)): phone-only app behaviour behind MOBILE_APP_SHELL (off).
  const app = useMobileAppShell();
  return (
    <div
      data-testid="goal-shell"
      data-mobile-app-shell={app.enabled ? "" : undefined}
      className={cn(
        "g-scope grid min-h-screen max-gdesk:grid-cols-[minmax(0,1fr)]",
        drawer ? "gdesk:grid-cols-[var(--g-rail-w)_minmax(0,1fr)_var(--g-drawer-w)]" : "gdesk:grid-cols-[var(--g-rail-w)_minmax(0,1fr)]",
        "gdesk:grid-rows-[var(--g-topbar-h)_minmax(0,1fr)]",
        balanceError
          ? hideBottomBar
            ? "max-gdesk:grid-rows-[88px_minmax(calc(100vh-88px),auto)]"
            : "max-gdesk:grid-rows-[88px_minmax(calc(100vh-88px-56px),auto)_56px]"
          : hideBottomBar
            ? "max-gdesk:grid-rows-[56px_minmax(calc(100vh-56px),auto)]"
            : "max-gdesk:grid-rows-[56px_minmax(calc(100vh-56px-56px),auto)_56px]",
      )}
    >
      {/* Desktop rail */}
      <nav aria-label="Primary" className="max-gdesk:hidden gdesk:sticky gdesk:top-0 gdesk:h-screen gdesk:self-start gdesk:row-span-2 gdesk:col-start-1 gdesk:row-start-1 flex flex-col items-center border-r border-g-hairline bg-g-surface-sunken px-2 pb-5">
        <span className="flex h-14 items-center"><a href="/" className="text-[14px]/5 font-bold tracking-[-0.02em] text-g-ink">skipwait.me</a></span>
        <div className="mt-2 flex w-full flex-col items-center gap-1">
          {items.map(item => (
            <a
              key={item.id}
              href={item.href}
              aria-current={item.id === active ? "page" : undefined}
              className={cn(
                "flex size-[88px] h-14 flex-col items-center justify-center gap-1 rounded-g-tile text-g-badge text-g-ink-3 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink",
                item.id === active && "bg-g-surface-selected font-semibold text-g-ink",
              )}
            >
              <item.icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
              {item.railLabel}
            </a>
          ))}
        </div>
        <div className="mt-auto flex w-full flex-col items-center gap-4">
          <GoalMoreMenu variant="rail" />
          {!verifiedReferrer ? <GiveReferralLink href={giveReferralHref} variant="rail" /> : null}
          <AccountSlot account={account} />
        </div>
      </nav>

      {/* Top bar */}
      <header className={cn("sticky top-0 z-20 self-start gdesk:col-start-2 gdesk:col-end-[-1] gdesk:row-start-1 flex h-14 items-center gap-2 border-b border-g-hairline bg-g-surface pr-3 pl-6", "max-gdesk:gap-1 max-gdesk:pr-1 max-gdesk:pl-2.5", balanceError && "max-gdesk:h-[88px]")}>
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
        <h1 className="max-gdesk:hidden text-g-meta text-g-ink-3">{pageTitle}</h1>
        <span className="ml-auto flex items-center gap-2">
          {languagePicker}
          <span className="inline-flex max-gdesk:hidden"><BetaBadge tone="goal" /></span>
          <span className="max-gdesk:hidden"><CreditsPill credits={visibleCredits} linked={referralCountLinked} /></span>
          <span className="gdesk:hidden"><CreditsPill credits={visibleCredits} compact linked={referralCountLinked} /></span>
          {showAlerts ? (
            <a href={alertsHref} aria-label="Alerts" className="g-hit inline-flex size-9 items-center justify-center rounded-g-control text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover hover:text-g-ink max-gdesk:size-11">
              <Bell aria-hidden="true" className="size-5" strokeWidth={1.75} />
            </a>
          ) : null}
        </span>
      </header>

      {/* Main */}
      {/* Main. Pinned to row 2 on phone: the bottom bar spans rows 2..-1
          (sticky, self-end), so an auto-placed main would skip the occupied
          rows and land in an implicit 4th row below a blank viewport. */}
      <main className="max-gdesk:col-start-1 max-gdesk:row-start-2 gdesk:col-start-2 gdesk:row-start-2 min-w-0">
        {app.pullLabel ? <p role="status" className="gdesk:hidden pointer-events-none fixed inset-x-0 top-16 z-30 mx-auto w-fit rounded-full border border-g-hairline bg-g-surface px-3 py-1 text-g-meta text-g-ink-2">{app.pullLabel}</p> : null}
        {children}
      </main>

      {/* Desktop drawer column */}
      {drawer ? <div className="max-gdesk:hidden gdesk:col-start-3 gdesk:row-start-2">{drawer}</div> : null}

      {/* Phone bottom bar */}
      {!hideBottomBar ? (
        <nav data-goal-bottom-bar="" aria-label="Primary" className="gdesk:hidden max-gdesk:sticky max-gdesk:bottom-0 max-gdesk:z-20 max-gdesk:col-start-1 max-gdesk:row-start-2 max-gdesk:row-end-[-1] max-gdesk:self-end flex h-14 items-stretch border-t border-g-hairline bg-g-surface">
          {items.map(item => (
            <a
              key={item.id}
              href={item.href}
              onClick={app.enabled ? event => app.onTabClick(event, item.href) : undefined}
              aria-current={item.id === active ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-0.5 text-g-badge text-g-ink-3",
                item.id === active && "font-semibold text-g-ink",
              )}
            >
              <item.icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
              {item.railLabel}
            </a>
          ))}
          <GoalMoreMenu variant="bar" />
        </nav>
      ) : null}
    </div>
  );
}
