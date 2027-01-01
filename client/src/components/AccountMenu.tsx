// Account menu (D-048-F-shell-parts): the shell's menu on the goal system.
// Behaviour is unchanged - the same entries and destinations, the same
// server-verdict gate on the referrer links, and the same guarded sign-out -
// and it is the same Radix menu the kit wrapper used, imported directly as
// GoalDrawer and GoalSheet import their own primitives, so no kit base class
// survives on a moved surface. The trigger is the shell's own avatar slot: the
// circle GoalShell draws for a signed-out visitor (GoalShell.tsx Avatar), with
// the profile image inside it. The sign-out failure alert is plain ink: the
// status hues are audited away outside the goal primitive tree (R3).
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import { ArrowLeftRight, BadgeCheck, BarChart3, Bell, Bookmark, BriefcaseBusiness, Building2, CreditCard, FileText, Languages, Link2, LogOut, Megaphone, MessageSquare, MessageSquarePlus, Settings, Share2, ShieldCheck, Sparkles, UserRound, Users, type LucideIcon } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth, useUser } from "@/_core/auth";
import { NotificationBell } from "@/components/NotificationBell";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { accountEmailOf, displayNameOf, roleSwitchFor, signedInRoleOf } from "@/components/goal/SignedInAs";
import { clearPrivateReferralBrowserData } from "@/lib/logoutPrivacy";
import { useSkippyAvailable } from "@/lib/skippyAccess";
import { GoalLanguagePicker } from "@/components/goal/GoalLanguagePicker";
import { selectableLanguages } from "@/lib/i18nStore";
import { GIVE_FEEDBACK_ENABLED } from "@shared/feedbackFlags";
import { REFERRAL_CIRCLES_ENABLED } from "@shared/referralCircles";
// PERF-phone-budget-2500-next: the feedback modal opens only on a tap; loading it on demand keeps its chunk
// and copy deck off the first paint of every signed-in route.
const GoalFeedbackModal = lazy(() => import("@/components/goal/GoalFeedbackModal").then(module => ({ default: module.GoalFeedbackModal })));

/** One menu row: the goal label type in ink-2, tinted on hover and on keyboard highlight. */
function MenuItem({ icon: Icon, label, disabled = false, onSelect, className = "" }: { icon: LucideIcon; label: string; disabled?: boolean; onSelect: (event: Event) => void; className?: string }) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className={`flex cursor-pointer items-center gap-2 rounded-g-control px-3 py-2 text-g-label text-g-ink-2 outline-none select-none transition-colors duration-(--g-dur-hover) ease-g-out data-[disabled]:pointer-events-none data-[disabled]:text-g-ink-3 data-[highlighted]:bg-g-surface-hover data-[highlighted]:text-g-ink ${className}`}
    >
      <Icon aria-hidden="true" className="size-4 text-g-ink-3" strokeWidth={1.75} />
      {label}
    </DropdownMenu.Item>
  );
}

/**
 * D-493: who is signed in and in which role, inside the open menu only (desktop and phone).
 * Role comes from the server verdict only; the email is the account's available address, never
 * labelled as the exact credential used to sign in (canonical aliases cannot prove that).
 */
function MenuIdentityHeader() {
  const { user } = useUser();
  const [path] = useLocation();
  const access = useReferrerAccess();
  const name = displayNameOf(user);
  const email = accountEmailOf(user);
  const role = signedInRoleOf(access);
  const switchLink = roleSwitchFor(Boolean(role?.twoRoles), path);
  if (!name && !email && !role) return null;
  return (
    <div data-testid="account-menu-identity" className="border-b border-g-hairline px-3 pt-1 pb-2.5">
      {name ? <p className="truncate text-g-label text-g-ink" title={name}>{name}</p> : null}
      {email ? <p className="truncate text-g-meta text-g-ink-2" title={email}>{email}</p> : null}
      {role ? <p className="truncate text-g-meta text-g-ink-3">{role.line}</p> : null}
      {switchLink ? (
        <a
          href={switchLink.href}
          data-testid="account-menu-role-switch"
          className="mt-1.5 inline-flex items-center gap-1.5 text-g-label font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink"
        >
          <ArrowLeftRight aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          {switchLink.label}
        </a>
      ) : null}
    </div>
  );
}

/**
 * Referrer links follow the server's verified-referrer verdict (shared predicate), never the session's own
 * emails: a Google sign-in that verified a work email by code is a referrer. Rendered inside the open menu
 * only, so the check runs when the menu opens (cached per account), not on every page that shows the menu.
 */
function ReferrerMenuItems() {
  const [, setLocation] = useLocation();
  const access = useReferrerAccess();
  // D-057 (§0b.8c): a server-verified referrer whose session is code_required keeps
  // their navigation — the referrer surfaces themselves show the in-place step-up.
  // A signed-in person is never sent to the standalone code sign-in from here.
  if (access.status !== "verified" && access.status !== "code_required") return null;
  return <>
    <MenuItem icon={Users} label="Referrer home" onSelect={() => setLocation("/referrer-home")} />
    <MenuItem icon={BriefcaseBusiness} label="My Company Inbox" onSelect={() => setLocation("/inbox")} />
    <MenuItem icon={BarChart3} label="My impact" onSelect={() => setLocation("/referrer/impact")} />
    <MenuItem icon={Megaphone} label="Share a referral drive" onSelect={() => setLocation("/drives/new")} />
    <MenuItem icon={Link2} label="Public referrals link" onSelect={() => setLocation("/referrer/wall-link")} />
  </>;
}

/**
 * SKIPPY-surface (D-540): the seeker assistant entry, shown only when the server says this account
 * can use Skippy (D-153 zero dead links). Rendered inside the open menu only, so the check runs
 * when the menu opens (cached per account), not on every page that shows the menu.
 */
function SkippyMenuItem() {
  const [, setLocation] = useLocation();
  const available = useSkippyAvailable();
  if (!available) return null;
  return <MenuItem icon={Sparkles} label="Skippy" onSelect={() => setLocation("/skippy")} />;
}

/** FIRSTVISIT-inbox-alerts: internal openings are shared by verified employees, so only they see the entry. */
function InternalOpeningsMenuItem() {
  const [, setLocation] = useLocation();
  const access = useReferrerAccess();
  if (access.status !== "verified" && access.status !== "code_required") return null;
  return <MenuItem icon={Bookmark} label="Internal openings" onSelect={() => setLocation("/wall")} />;
}

/** GROUP-buyer-ui (§6.10): the buyer entry exists only while the build-time Group Plan flag is on. */
function GroupsMenuItem() {
  const [, setLocation] = useLocation();
  if (import.meta.env.VITE_GROUP_PLAN !== "true") return null;
  return <MenuItem icon={Users} label="Groups" onSelect={() => setLocation("/groups")} />;
}

/** CIRCLE-release (D-565): the Circles entry follows the shared switch, so a rollback leaves no dead link (D-153). */
function CirclesMenuItem() {
  const [, setLocation] = useLocation();
  if (!REFERRAL_CIRCLES_ENABLED) return null;
  return <MenuItem icon={Users} label="Circles" onSelect={() => setLocation("/circles")} />;
}

/** FIRSTVISIT-inbox-alerts: the employer dashboard entry is shown only to accounts that already have an employer account. */
function EmployerMenuItem() {
  const [, setLocation] = useLocation();
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const query = useQuery({
    queryKey: ["account-menu-employer", userId ?? null],
    enabled: Boolean(isSignedIn),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<boolean> => {
      const token = await fetchToken();
      let response: Response;
      try {
        response = await fetch("/api/employer/account", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : undefined });
      } catch { return false; }
      if (!response.ok) return false;
      try {
        const payload = await readApiJson<{ account?: unknown }>(response, "Could not check your employer account", { report: false });
        const account = payload.account;
        return Boolean(account && typeof account === "object" && typeof (account as { id?: unknown }).id === "number");
      } catch { return false; }
    },
  });
  if (!isSignedIn || query.data !== true) return null;
  return <MenuItem icon={Building2} label="Employer dashboard" onSelect={() => setLocation("/employer")} />;
}

export function AccountMenu({ feedbackEnabled = GIVE_FEEDBACK_ENABLED }: { feedbackEnabled?: boolean } = {}) {
  const { isLoaded, isSignedIn, signOut } = useAuth();
  const { user } = useUser();
  const [, setLocation] = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [languageOpen, setLanguageOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  // Closing the dropdown must not steal focus from the language popover.
  const openingLanguage = useRef(false);
  const showLanguage = selectableLanguages().length > 1;
  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError("");
    try { await clearPrivateReferralBrowserData(); await signOut(); }
    catch { setSignOutError("Sign out failed. Try again."); }
    finally { setSigningOut(false); }
  };

  if (!isLoaded || !isSignedIn) return null;

  return (
    <Popover.Root open={languageOpen} onOpenChange={setLanguageOpen}>
      <Popover.Anchor asChild>
        <div className="flex items-center gap-2">
          <NotificationBell />
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                ref={menuTrigger}
                type="button"
                aria-label="Account menu"
                title="Account"
                className="g-hit grid size-8 overflow-hidden place-items-center rounded-full bg-g-surface-selected text-g-ink-2 ring-1 ring-inset ring-g-hairline transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink max-gdesk:size-11"
              >
                {user?.imageUrl
                  ? <img src={user.imageUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                  : <UserRound aria-hidden="true" className="size-4" strokeWidth={1.75} />}
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                onCloseAutoFocus={event => {
                  if (openingLanguage.current) {
                    event.preventDefault();
                    openingLanguage.current = false;
                  }
                }}
                className="g-scope z-50 min-w-52 rounded-g-popover border border-g-hairline bg-g-surface p-1.5 text-g-ink shadow-g-popover data-[state=closed]:animate-g-fade-out data-[state=open]:animate-g-fade-in"
              >
                <MenuIdentityHeader />
                <MenuItem icon={Bell} label="Notifications" onSelect={() => setLocation("/notifications")} />
                <MenuItem icon={MessageSquare} label="Direct messages" onSelect={() => setLocation("/messages")} />
                <MenuItem icon={FileText} label="My requests" onSelect={() => setLocation("/requests")} />
                <MenuItem icon={ShieldCheck} label="Referral proofs" onSelect={() => setLocation("/referral-proof")} />
                <MenuItem icon={BadgeCheck} label="Verified work history" onSelect={() => setLocation("/verified-history")} />
                <CirclesMenuItem />
                <GroupsMenuItem />
                <SkippyMenuItem />
                <InternalOpeningsMenuItem />
                <EmployerMenuItem />
                <MenuItem icon={Share2} label="Share skipwait.me" onSelect={() => setLocation("/share")} />
                <MenuItem icon={Settings} label="Settings" onSelect={() => setLocation("/settings")} />
                <MenuItem icon={CreditCard} label="Billing" className="max-gdesk:min-h-11" onSelect={() => setLocation("/billing")} />
                {showLanguage && <MenuItem icon={Languages} label="Language" className="min-h-11" onSelect={() => { openingLanguage.current = true; setLanguageOpen(true); }} />}
                <ReferrerMenuItems />
                {feedbackEnabled ? <MenuItem icon={MessageSquarePlus} label="Give Feedback" onSelect={() => setFeedbackOpen(true)} /> : null}
                <DropdownMenu.Separator className="my-1 h-px bg-g-hairline" />
                {signOutError && <p role="alert" className="px-3 py-2 text-g-label text-g-ink">{signOutError}</p>}
                <MenuItem
                  icon={LogOut}
                  label={signingOut ? "Signing out..." : "Sign out"}
                  disabled={signingOut}
                  onSelect={event => { event.preventDefault(); void handleSignOut(); }}
                />
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </Popover.Anchor>
      {showLanguage && <Popover.Portal>
        <Popover.Content
          aria-label="Language"
          align="end"
          sideOffset={4}
          collisionPadding={16}
          onCloseAutoFocus={event => { event.preventDefault(); menuTrigger.current?.focus(); }}
          className="g-scope z-50 w-72 max-w-[calc(100vw-2rem)] rounded-g-popover border border-g-hairline bg-g-surface p-4 text-g-ink shadow-g-popover"
        >
          <GoalLanguagePicker variant="settings" />
          <Popover.Close asChild>
            <button type="button" className="mt-3 min-h-11 rounded-g-control border border-g-control-edge px-3 text-g-label text-g-ink">Done</button>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>}
      {feedbackOpen ? <Suspense fallback={null}><GoalFeedbackModal open={feedbackOpen} onOpenChange={setFeedbackOpen} /></Suspense> : null}
    </Popover.Root>
  );
}
