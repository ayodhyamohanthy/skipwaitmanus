import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalField, GoalNum, GoalTextInput, useOnlineStatus } from "@/components/goal";
import { startLogin } from "@/const";
import { readApiJson } from "@/lib/apiResponse";
import { captureClientError } from "@/lib/sentry";
import { trackClarityEvent } from "@/lib/clarity";
import { SUPPLY_REWARD_V2_ENABLED, SUPPLY_REWARD_RULES, supplyRewardSummarySchema } from "@shared/supplyReward";
import { WARM_PATH_FINDER_ENABLED } from "@shared/warmPathFinder";
import { fetchCompanyAccess, fetchPersonalInviteState } from "@/components/referrer-home/referrerData";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

const SUPPLY_SUMMARY_FAILED = "We could not load your referral rewards. Try again.";
const supplyNumberFormat = new Intl.NumberFormat();

function SupplyRewardSummary({ userId }: { userId: string }) {
  const { getToken } = useAuth();
  const online = useOnlineStatus();
  const summary = useQuery({
    queryKey: ["supply-reward-summary", userId],
    enabled: online,
    queryFn: async ({ signal }) => {
      try {
        const token = await getToken();
        const response = await fetch("/api/supply-rewards/me", {
          credentials: "include", cache: "no-store", signal,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const payload = await readApiJson(response, SUPPLY_SUMMARY_FAILED);
        const parsed = supplyRewardSummarySchema.safeParse(payload);
        if (!response.ok || !parsed.success) throw new Error(SUPPLY_SUMMARY_FAILED);
        return parsed.data;
      } catch {
        if (!signal.aborted) captureClientError(new Error("supply_reward_summary_load_failed"), { source: "supply-reward-summary" });
        throw new Error(SUPPLY_SUMMARY_FAILED);
      }
    },
    retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false,
  });
  const data = summary.data;
  useEffect(() => {
    if (summary.isSuccess) trackClarityEvent("journey_supply_rewards_viewed");
  }, [summary.isSuccess]);

  return <section aria-label="People you brought in" aria-busy={online && summary.isFetching || undefined} className="mx-4 mt-6 border-t border-g-hairline pt-4 gdesk:mx-5">
    <h2 className="text-g-heading text-g-ink">People you brought in</h2>
    <div aria-live="polite" className="mt-2 text-g-meta text-g-ink-2">
      {!online ? <p>You’re offline. Reconnect to check your referral rewards.</p>
        : summary.isPending ? <p>Loading your referral rewards…</p>
          : summary.isError ? <>
            <p>{SUPPLY_SUMMARY_FAILED}</p>
            <GoalButton variant="outline" className="mt-3" busy={summary.isFetching} busyLabel="Trying again…" onClick={() => { void summary.refetch(); }}>Retry referral rewards</GoalButton>
          </>
            : data ? <>
              {data.verifiedReferrersBroughtIn === 0 ? <p>No verified employees have joined through your company invitations yet.</p> : null}
              <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2">
                <dt>Verified referrers</dt><dd className="max-w-full break-all text-end text-g-ink"><GoalNum>{supplyNumberFormat.format(data.verifiedReferrersBroughtIn)}</GoalNum></dd>
                <dt>People helped by them</dt><dd className="max-w-full break-all text-end text-g-ink"><GoalNum>{supplyNumberFormat.format(data.peopleHelpedByThem)}</GoalNum></dd>
                <dt>Extra referral requests remaining</dt><dd className="max-w-full break-all text-end text-g-ink"><GoalNum>{supplyNumberFormat.format(data.activeRewardRequestsRemaining)}</GoalNum></dd>
                <dt>Companies unlocked this month (UTC)</dt><dd className="text-end text-g-ink"><GoalNum>{data.monthlyCompaniesUnlocked} / {data.monthlyCompaniesCap}</GoalNum></dd>
              </dl>
              {data.pendingFirstDecisionCount > 0 ? <p className="mt-3"><GoalNum>{supplyNumberFormat.format(data.pendingFirstDecisionCount)}</GoalNum> {data.pendingFirstDecisionCount === 1 ? "employee has" : "employees have"} verified; rewards wait for their first decision.</p> : null}
              {data.nextExpiresAt ? <p className="mt-2">Next reward expiry: <time dateTime={data.nextExpiresAt}><GoalNum>{new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(data.nextExpiresAt))}</GoalNum></time> (UTC).</p> : null}
              <p className="mt-3">Private totals only. No employee names or individual activity are shown.</p>
            </> : null}
    </div>
  </section>;
}

function open(url: string) { window.open(url, "_blank", "noopener,noreferrer"); }

export default function GoalShareHub() {
  useGoalPageTitle("shareHub");
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const [inviteCode, setInviteCode] = useState("");
  const [email, setEmail] = useState("");
  // The link is "ready" only once a real invite code has arrived for this sign-in.
  // `settled` is false until the current load answers, so a fresh mount, a sign-in on
  // the same mount and a retry all read "Creating your link…", never "ready" (D-153).
  const [settled, setSettled] = useState(false);
  const [linkLocked, setLinkLocked] = useState(false);
  const [linkError, setLinkError] = useState("");
  // Verified referrers never pay (D-055), so the paid-invoice lock is a seeker line: they get the referrer invite.
  const [referrerInvite, setReferrerInvite] = useState<{ companyName: string | null; domain: string } | null>(null);
  const [signedInSeen, setSignedInSeen] = useState(isSignedIn);
  if (signedInSeen !== isSignedIn) { setSignedInSeen(isSignedIn); setInviteCode(""); setLinkLocked(false); setSettled(false); setLinkError(""); setReferrerInvite(null); }
  const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;
  const link = useMemo(() => inviteCode ? `${origin}/start?invite=${encodeURIComponent(inviteCode)}` : "", [inviteCode, origin]);
  const message = useMemo(() => link ? `You found an opportunity! Now help your friends do the same.\n\nJoin skipwait.me with my link. We each get 1 extra referral request - yours unlocks when your first referral request goes out, and mine when my next one does.\n\n${link}` : "", [link]);
  const emailInviteHref = useMemo(() => { const recipient = email.trim(); if (!link || !/^\S+@\S+\.\S+$/.test(recipient)) return ""; return `mailto:${recipient}?subject=${encodeURIComponent("You found an opportunity. Help a friend do the same.")}&body=${encodeURIComponent(message)}`; }, [email, link, message]);
  // The referrer's own invitation is the neutral /verify link; a personal code is attached when one exists.
  const referrerLink = useMemo(() => referrerInvite ? `${origin}/verify${inviteCode ? `?invite=${encodeURIComponent(inviteCode)}` : ""}` : "", [inviteCode, origin, referrerInvite]);
  const referrerMessage = useMemo(() => referrerLink ? `Help job seekers at your company get private referrals on skipwait.me. Verify a work email to choose which requests you take.\n\n${referrerLink}` : "", [referrerLink]);
  const referrerEmailHref = useMemo(() => referrerLink ? `mailto:?subject=${encodeURIComponent("Private referrals at your company")}&body=${encodeURIComponent(referrerMessage)}` : "", [referrerLink, referrerMessage]);

  const loadInvite = useCallback(() => {
    if (!isSignedIn) return;
    setSettled(false); setLinkError("");
    const inviteLoad = fetchPersonalInviteState(fetchToken).then(state => { setInviteCode(state.inviteCode ?? ""); setLinkLocked(state.locked && !state.inviteCode); }).catch((reason: Error) => setLinkError(reason.message || "We could not create your personal link. Try again."));
    const accessLoad = fetchCompanyAccess(fetchToken).then(access => setReferrerInvite(access.verified ? { companyName: access.companyName, domain: access.domain } : null)).catch(() => setReferrerInvite(null));
    void Promise.all([inviteLoad, accessLoad]).finally(() => setSettled(true));
  }, [isSignedIn, fetchToken]);
  useEffect(() => { loadInvite(); }, [loadInvite]);
  const copyLink = async (value: string, copied = "Personal link copied.") => { if (!value) return; try { await navigator.clipboard.writeText(value); toast(copied); } catch { toast("Copy is unavailable in this browser."); } };
  const share = (channel: "x" | "facebook" | "linkedin" | "medium" | "telegram") => { if (!link) return; if (channel === "x") return open(`https://x.com/intent/post?text=${encodeURIComponent(message)}`); if (channel === "facebook") return open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`); if (channel === "linkedin") return open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`); if (channel === "telegram") return open(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(message)}`); void navigator.clipboard.writeText(message).then(() => toast("Invite copied. Paste it into a Medium story."), () => toast("Copy the personal link and paste it into Medium.")); open("https://medium.com/new-story"); };

  const creating = !settled && !linkError;
  const linkStatus = linkError ? "We could not create your personal link." : link ? "Your link is ready." : creating ? "Creating your link…" : "Your personal link is unavailable.";

  if (!isSignedIn) {
    return <main data-skipwait-screen="share-hub" data-testid="goal-share-hub" className="g-scope page-content mx-auto w-full max-w-xl pb-10">
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <h1 className="text-g-display text-g-ink">Help a friend find their next role.</h1>
        <p className="mt-2 text-g-meta text-g-ink-2">Sign in to share one personal link.</p>
      </header>
      <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
        <h2 className="text-g-heading text-g-ink">Your next step</h2>
        <p className="mt-2 text-g-label text-g-ink">Create your invite link.</p>
        <div className="mt-4"><GoalButton variant="primary" onClick={() => startLogin()}>Sign in to continue</GoalButton></div>
      </section>
    </main>;
  }

  if (referrerInvite) {
    const companyLabel = referrerInvite.companyName ?? referrerInvite.domain;
    return <main data-skipwait-screen="share-hub" data-testid="goal-share-hub" data-skipwait-share-role="referrer" className="g-scope page-content mx-auto w-full max-w-xl pb-10">
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <h1 className="text-g-display text-g-ink">Invite someone inside.</h1>
        <p className="mt-2 text-g-meta text-g-ink-2">Share a neutral invitation with a colleague{companyLabel ? ` at ${companyLabel}` : ""}. They choose whether to verify and open their door — no pressure, no referral obligation.</p>
      </header>
      <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5" data-skipwait-share-content="true">
        <h2 className="text-g-heading text-g-ink">Your next step</h2>
        <p className="mt-2 text-g-label text-g-ink">Send your invite link.</p>
        {referrerLink ? <code className="mt-3 block truncate rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink">{referrerLink}</code> : null}
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <GoalButton variant="primary" disabledReason={referrerLink ? undefined : "Link unavailable"} onClick={() => { void copyLink(referrerLink, "Invite link copied."); }}>Copy link</GoalButton>
          {referrerEmailHref ? <GoalButton variant="outline" asChild><a href={referrerEmailHref}>Email invite</a></GoalButton> : null}
        </div>
      </section>
      <section aria-label="Other ways to share" className="mx-4 gdesk:mx-5">
        <p className="mt-4"><Link href="/referrer-home" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Back to referrer home</Link></p>
      </section>
    </main>;
  }

  return <main data-skipwait-screen="share-hub" data-testid="goal-share-hub" className="g-scope page-content mx-auto w-full max-w-xl pb-10">
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
      <h1 className="text-g-display text-g-ink">Help a friend find their next role.</h1>
      <p className="mt-2 flex items-center gap-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className={`size-(--g-dot) shrink-0 rounded-full ${linkError ? "bg-g-crimson" : "bg-g-ink"}`} />
        <span>{linkStatus} When a friend joins with it, you each get 1 extra referral request. Yours unlocks when your next private referral request goes out; theirs unlocks when their first one goes out.</span></p>
    </header>

    {SUPPLY_REWARD_V2_ENABLED ? <section aria-label="Company invitation rewards" className="mx-4 mt-4 text-g-meta text-g-ink-2 gdesk:mx-5">
      <h2 className="text-g-label text-g-ink">Bring an employee</h2>
      <p className="mt-2">Bring a verified employee at a company: earn {SUPPLY_REWARD_RULES.requestsPerCompany} extra referral requests once they make their first decision (once per company, up to {SUPPLY_REWARD_RULES.monthlyCompaniesCap} companies a month; valid {SUPPLY_REWARD_RULES.expiryDays} days, non-refundable).</p>
      <p className="mt-2">No cash value; cannot be transferred or converted. Employees choose whether to help and are never paid to refer.</p>
      <p className="mt-2">These rewards apply to company invitations, not the personal friend link below.</p>
      <Link href="/requests" className="inline-flex min-h-11 items-center text-g-ink underline underline-offset-2">Invite an employee from a waiting request</Link>
    </section> : null}

    <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5" data-skipwait-share-content="true">
      <h2 className="text-g-heading text-g-ink">Your next step</h2>
      {linkLocked
        ? <p className="mt-2 text-g-label text-g-ink" data-skipwait-share-locked="true">Referrals unlock after your first paid invoice. Once you've made a payment, come back here to get your referral link.</p>
        : <p className="mt-2 text-g-label text-g-ink">Share your personal link.</p>}
      {link ? <code className="mt-3 block truncate rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink">{link}</code> : null}
      {linkError ? <p role="alert" className="mt-3 text-g-meta text-g-crimson">{linkError}</p> : null}
      {linkLocked ? null : <div className="mt-4 flex flex-wrap items-center gap-4">
        {linkError
          ? <GoalButton variant="primary" onClick={() => loadInvite()}>Try again</GoalButton>
          : <GoalButton variant="primary" disabledReason={link ? undefined : creating ? "Creating your link…" : "Link unavailable"} onClick={() => { void copyLink(link); }}>Copy link</GoalButton>}
      </div>}
    </section>

    <section aria-label="Other ways to share" className="mx-4 gdesk:mx-5">
      {linkLocked ? null : <><h2 className="text-g-label text-g-ink">Other ways to send it</h2>
      <div className="mt-3"><GoalField label="Send by email">
        <div className="flex gap-2">
          <GoalTextInput aria-label="Friend email" type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={email} onChange={event => setEmail(event.target.value)} placeholder="friend@gmail.com" />
          <GoalButton variant="outline" asChild={Boolean(emailInviteHref)} disabledReason={emailInviteHref ? undefined : "Enter one email address"} onClick={emailInviteHref ? undefined : () => toast("Enter one email address.")}>
            {emailInviteHref ? <a href={emailInviteHref}>Invite</a> : <>Invite</>}
          </GoalButton>
        </div>
      </GoalField></div>
      <div className="mt-4 flex flex-wrap gap-2">
        <GoalButton variant="ghost" disabledReason={link ? undefined : "Link unavailable"} onClick={() => share("x")}>X</GoalButton>
        <GoalButton variant="ghost" disabledReason={link ? undefined : "Link unavailable"} onClick={() => share("facebook")}>Facebook</GoalButton>
        <GoalButton variant="ghost" disabledReason={link ? undefined : "Link unavailable"} onClick={() => share("linkedin")}>LinkedIn</GoalButton>
        <GoalButton variant="ghost" disabledReason={link ? undefined : "Link unavailable"} onClick={() => share("telegram")}>Telegram</GoalButton>
        <GoalButton variant="ghost" disabledReason={link ? undefined : "Link unavailable"} onClick={() => share("medium")}>Medium</GoalButton>
      </div></>}
      <p className="mt-4 text-g-meta text-g-ink-3">Rewards apply once per verified new account. Self-invites and duplicate accounts are not eligible.</p>
      {WARM_PATH_FINDER_ENABLED ? <p className="mt-4"><Link href="/warm-paths" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">See who you already know at companies on SkipWait</Link></p> : null}
      <p className="mt-4"><Link href="/requests" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Back to my requests</Link></p>
    </section>
    {SUPPLY_REWARD_V2_ENABLED && userId ? <SupplyRewardSummary key={userId} userId={userId} /> : null}
  </main>;
}
