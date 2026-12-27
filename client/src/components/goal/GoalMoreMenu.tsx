// W0 "More" (designer, Oct 21 2026): the shell's disclosure menu.
// Desktop: bottom of the rail, rail-item style. Phone: last slot of the bottom bar.
// Rows: Help & safety, Terms, Privacy, Support — surface card, ink 44px rows,
// opens upward, no colour/pill/black commit style. AccountMenu stays unchanged.
import { Ellipsis } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { GIVE_FEEDBACK_ENABLED } from "@shared/feedbackFlags";
import { useThemeOptional } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";
import { GoalButton } from "./GoalButton";
import { useInstallMenuItem } from "@/components/install/InstallMenuOffer";
// PERF-phone-budget-2500-next: the feedback modal and install sheet only open on a tap; loading them on
// demand keeps their chunks off the first paint of every signed-in route that shows the More item.
const GoalFeedbackModal = lazy(() => import("./GoalFeedbackModal").then(module => ({ default: module.GoalFeedbackModal })));
const InstallSheet = lazy(() => import("@/components/install/InstallPrompt").then(module => ({ default: module.InstallSheet })));

export const MORE_LINKS = [
  // DAILY-RETURN-alerts-centre (23 Dec 2026): the phone bar is four nav slots plus More, so
  // "Referrals offered" (/wall) lives here rather than clipping in a six-slot bar. It leads the
  // menu because it is a nav destination, not a policy page.
  { label: "Referrals offered", href: "/wall" },
  // SCORECARD-nav-shell (21 Dec 2026): Pricing and Plans were footer-only, so the app shell on a
  // phone (Find, My referrals, Inbox, More) had no route to either. They lead the menu.
  { label: "Pricing", href: "/pricing" },
  { label: "Plans", href: "/plans" },
  { label: "Help & safety", href: "/help" },
  { label: "Terms", href: "/terms" },
  { label: "Privacy", href: "/privacy" },
  { label: "Support", href: "/support" },
] as const;

export function GoalMoreMenu({ variant, feedbackEnabled = GIVE_FEEDBACK_ENABLED, radarHref = null }: { variant: "rail" | "bar"; feedbackEnabled?: boolean; radarHref?: string | null }) {
  const [open, setOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const appearance = useThemeOptional();
  const installItem = useInstallMenuItem(variant === "bar");
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative", variant === "bar" && "flex flex-1 items-stretch")}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className={cn(
          "text-g-ink-3 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink",
          variant === "rail"
            ? "flex h-9 w-full items-center gap-2.5 rounded-g-tile px-3 text-g-small font-medium hover:bg-g-surface-hover"
            : "flex flex-1 flex-col items-center justify-center gap-0.5 text-g-badge",
        )}
      >
        <Ellipsis aria-hidden="true" className={variant === "rail" ? "size-4 shrink-0" : "size-5"} strokeWidth={1.75} />
        More
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="More"
          className={cn(
            "absolute bottom-full z-30 mb-2 min-w-44 overflow-hidden rounded-g-control border border-g-hairline bg-g-surface shadow-g-popover",
            variant === "rail" ? "left-0" : "right-0",
          )}
        >
          {radarHref ? (
            <a
              role="menuitem"
              href={radarHref}
              className="flex h-11 items-center border-b border-g-hairline px-4 text-sm text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover"
            >
              My radar
            </a>
          ) : null}
          {variant === "bar" ? (
            <a
              role="menuitem"
              href="/settings?section=notifications"
              className="flex h-11 items-center border-b border-g-hairline px-4 text-sm text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover"
            >
              Turn on notifications
            </a>
          ) : null}
          {MORE_LINKS.map(link => (
            <a
              key={link.href}
              role="menuitem"
              href={link.href}
              className="flex h-11 items-center px-4 text-sm text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover"
            >
              {link.label}
            </a>
          ))}
          {installItem.available ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                installItem.activate();
              }}
              className="flex h-11 w-full items-center border-t border-g-hairline px-4 text-left text-sm text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover"
            >
              Add to home screen
            </button>
          ) : null}
          {feedbackEnabled ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                setFeedbackOpen(true);
              }}
              className="flex h-11 w-full items-center border-t border-g-hairline px-4 text-left text-sm text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover"
            >
              Give Feedback
            </button>
          ) : null}
          {appearance?.switchable ? (
            <>
              <div role="separator" className="border-t border-g-hairline" />
              <GoalButton
                variant="ghost"
                role="menuitem"
                aria-label={`Appearance: ${appearance.theme === "dark" ? "Dark" : "Light"}`}
                onClick={() => {
                  appearance.toggleTheme?.();
                  setOpen(false);
                }}
                className="h-11 w-full justify-between rounded-none px-4 text-sm font-normal"
              >
                Appearance
                <span className="text-g-ink-3">{appearance.theme === "dark" ? "Dark" : "Light"}</span>
              </GoalButton>
            </>
          ) : null}
        </div>
      ) : null}
      {feedbackOpen ? <Suspense fallback={null}><GoalFeedbackModal open={feedbackOpen} onOpenChange={setFeedbackOpen} /></Suspense> : null}
      {installItem.sheetOpen ? <Suspense fallback={null}><InstallSheet mode="ios" onClose={installItem.closeSheet} /></Suspense> : null}
    </div>
  );
}
