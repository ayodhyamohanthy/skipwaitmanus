import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { trackClarityEvent } from "@/lib/clarity";
import { COLLEAGUE_INVITE_ENABLED, COLLEAGUE_INVITE_PATH, colleagueInviteResponseSchema, colleagueInviteUrl } from "@shared/colleagueInvite";
import { getJson } from "./referrerData";

type Props = { companyName: string | null; companyDomain: string; fallback?: ReactNode };
const LOAD_FAILED = "We could not load the colleague invite. Try again.";

export function ColleagueInviteCard(props: Props) {
  const { isSignedIn, userId } = useAuth();
  const domain = colleagueInviteResponseSchema.shape.companyDomain.safeParse(props.companyDomain);
  // Without a signed-in referrer and a valid company domain the personal card cannot show;
  // the caller's fallback keeps the plain invite entry point instead of an empty slot.
  if (!COLLEAGUE_INVITE_ENABLED || !isSignedIn || !userId || !domain.success) return <>{props.fallback ?? null}</>;
  // Changing accounts or employers also resets clipboard feedback and ignores in-flight state from the old card.
  return <CompanyInvite key={`${userId}:${domain.data}`} companyName={props.companyName} companyDomain={domain.data} userId={userId} />;
}

function CompanyInvite({ companyName, companyDomain, userId }: Props & { userId: string }) {
  const { getToken } = useAuth();
  const getAccessToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const headingId = useId();
  const company = companyName?.trim() || companyDomain;
  const url = colleagueInviteUrl(companyDomain);
  const invite = useQuery({
    queryKey: ["colleague-invite", userId, companyDomain],
    queryFn: async () => {
      const data = await getJson(COLLEAGUE_INVITE_PATH, getAccessToken, colleagueInviteResponseSchema, LOAD_FAILED);
      if (data.companyDomain !== companyDomain) throw new Error(LOAD_FAILED);
      return data;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [copyNotice, setCopyNotice] = useState("");
  const [copying, setCopying] = useState(false);
  async function copy() {
    if (copying) return;
    setCopying(true);
    setCopyNotice("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(url);
      setCopyNotice("Link copied. Share it with a colleague you choose.");
      trackClarityEvent("journey_colleague_invite_copied");
    } catch {
      setCopyNotice("We could not copy the link. Copy the link below instead.");
    } finally {
      setCopying(false);
    }
  }

  return (
    <section aria-labelledby={headingId} aria-busy={invite.isFetching || undefined} className="min-w-0 rounded-g-tile border border-g-hairline p-4">
      <h2 id={headingId} className="text-balance text-g-label font-semibold text-g-ink">Bring a colleague at {company}</h2>
      <div className="mt-2 text-g-meta text-g-ink-2" aria-live="polite">
        {!online ? <p>You’re offline. Reconnect to check waiting requests.</p>
          : invite.isPending ? <p>Checking waiting referral requests…</p>
            : invite.isError ? <>
              <p>{LOAD_FAILED}</p>
              <GoalButton variant="ghost" size="sm" busy={invite.isFetching} busyLabel="Trying again…" onClick={() => { void invite.refetch(); }}>Try again</GoalButton>
            </>
              : invite.data.waitingCount > 0 ? <p><GoalNum>{invite.data.waitingCount}</GoalNum> referral {invite.data.waitingCount === 1 ? "request is" : "requests are"} waiting at {company}.</p>
                : <p>Share the review load with colleagues who choose to help.</p>}
      </div>
      <p className="mt-2 text-g-meta text-g-ink-2">Your colleague verifies their own work email and chooses whether to help.</p>
      <GoalButton variant="outline" className="mt-3" busy={copying} busyLabel="Copying…" onClick={() => { void copy(); }}>Copy colleague invite link</GoalButton>
      <p role="status" className="mt-2 text-g-meta text-g-ink">{copyNotice}</p>
      <p className="mt-2 break-all text-g-meta text-g-ink-2">{url}</p>
      <a href={url} className="mt-1 inline-flex min-h-11 items-center text-g-meta font-medium text-g-ink underline underline-offset-2">Open company sign-in</a>
    </section>
  );
}
