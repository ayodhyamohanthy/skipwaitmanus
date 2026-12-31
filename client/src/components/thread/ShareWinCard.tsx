import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useAuth } from "@/_core/auth";
import { GoalButton, useOnlineStatus } from "@/components/goal";
import { trackClarityEvent } from "@/lib/clarity";
import { SHARE_WIN_CARD } from "@/lib/shareFlags";
import { authedFetch } from "@/lib/threadApi";
import { SHARE_WIN_COPY as copy, winBadge, winCardLinkedIn, winCardText, winIntro, type WinCardInput } from "@shared/shareWinCard";

const HOMEPAGE = "https://skipwait.me";
const OFFLINE_LINK_COPY = "Reconnect to make a link";
const CHECK_FAILED_COPY = "We could not check your share link";
const LINK_FAILED_COPY = "We could not make your link. Try again in a moment.";
const TURN_OFF_FAILED_COPY = "We could not turn off your link. Try again in a moment.";

const cardStateSchema = z.object({ active: z.boolean(), shareUrl: z.string().nullable() });
const createdLinkSchema = z.object({ shareUrl: z.string().min(1) });
const revokedSchema = z.object({ revoked: z.boolean() });
type CardState = z.infer<typeof cardStateSchema>;

const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

/** Seeker-only, opt-in: copies text to the clipboard. Never posts, never names the referrer. Off with the flag. */
export function ShareWinCard(props: WinCardInput & { requestId: number }) {
  if (!SHARE_WIN_CARD) return null;
  return <ShareWinCardBody {...props} />;
}

function ShareWinCardBody({ roleTitle, companyName, status, requestId }: WinCardInput & { requestId: number }) {
  const input = { roleTitle, companyName, status };
  const { getToken } = useAuth();
  // useOnlineStatus reads navigator.onLine; a stub or environment without it must not read as offline.
  const online = useOnlineStatus() !== false;
  const queryClient = useQueryClient();
  const stateKey = ["referral-share-card", requestId] as const;
  const [linkError, setLinkError] = useState("");
  const [turnedOff, setTurnedOff] = useState(false);

  // D-1250 (2)(b): the card reads whether the seeker's own link is on, private and uncached.
  const stateQuery = useQuery<CardState>({
    queryKey: stateKey,
    enabled: online && requestId > 0,
    retry: false,
    queryFn: async () => {
      const payload = await authedFetch(`/api/referral-share-cards/${requestId}`, getToken);
      const parsed = cardStateSchema.safeParse(payload);
      if (!parsed.success) throw new Error(CHECK_FAILED_COPY);
      return parsed.data;
    },
  });
  const linkOn = stateQuery.data?.active === true && Boolean(stateQuery.data.shareUrl);

  // Copying makes or reuses the link through the same idempotent POST; it never rotates an active token.
  const createLink = useMutation({
    mutationFn: async () => {
      const payload = await authedFetch(`/api/referral-share-cards/${requestId}`, getToken, { method: "POST" });
      const parsed = createdLinkSchema.safeParse(payload);
      if (!parsed.success) throw new Error(LINK_FAILED_COPY);
      return parsed.data.shareUrl;
    },
    onSuccess: shareUrl => {
      queryClient.setQueryData<CardState>(stateKey, { active: true, shareUrl });
      setTurnedOff(false);
    },
  });
  const revokeLink = useMutation({
    mutationFn: async () => {
      const payload = await authedFetch(`/api/referral-share-cards/${requestId}`, getToken, { method: "DELETE" });
      const parsed = revokedSchema.safeParse(payload);
      if (!parsed.success) throw new Error(TURN_OFF_FAILED_COPY);
      return parsed.data;
    },
    onSuccess: () => {
      queryClient.setQueryData<CardState>(stateKey, { active: false, shareUrl: null });
      setTurnedOff(true);
    },
  });

  const copyTo = async (text: string): Promise<boolean> => {
    try { await navigator.clipboard.writeText(text); toast(copy.copied); return true; }
    catch { /* Clipboard blocked: the card text stays visible to select by hand. */ return false; }
  };
  const copyPlain = () => { setLinkError(""); void copyTo(winCardText(input)); };

  const makeLinkAndCopy = async (kind: "linkedin" | "link") => {
    setLinkError("");
    try {
      const shareUrl = await createLink.mutateAsync();
      const text = kind === "linkedin" ? winCardLinkedIn(input, shareUrl) : shareUrl;
      if (await copyTo(text)) trackClarityEvent("journey_share_link_copied");
    } catch (reason) {
      setLinkError(messageOf(reason, LINK_FAILED_COPY));
      // A failed link call still copies what the card copied before: the plain post or the homepage.
      await copyTo(kind === "linkedin" ? winCardLinkedIn(input) : HOMEPAGE);
    }
  };
  const turnOff = async () => {
    setLinkError("");
    try {
      await revokeLink.mutateAsync();
      trackClarityEvent("journey_share_link_turned_off");
    } catch (reason) { setLinkError(messageOf(reason, TURN_OFF_FAILED_COPY)); }
  };

  const checkError = stateQuery.isError ? messageOf(stateQuery.error, CHECK_FAILED_COPY) : "";
  const linkDisabled = online ? undefined : OFFLINE_LINK_COPY;

  return <section className="share-win" data-testid="share-win-card" aria-label={copy.heading}>
    <span className="eyebrow">{copy.heading}</span>
    <p>{winIntro(companyName)}</p>
    <article className="sharecard share-win-card">
      <p className="sharecard__status" data-status={winBadge(status)}><span className="share-win-dot" aria-hidden="true" />{winBadge(status)}</p>
      <strong className="share-win-company">{companyName}</strong>
      {roleTitle ? <span className="share-win-role">{roleTitle}</span> : null}
      <p>{copy.quote}</p>
      <small>{copy.footer}</small>
    </article>
    <div className="mt-3 grid gap-2">
      {!online ? <p role="status" className="text-g-meta text-g-ink-2">{OFFLINE_LINK_COPY}</p> : null}
      {online && checkError ? (
        <div role="alert" className="grid gap-2 text-g-meta text-g-ink-2">
          <p>{checkError}</p>
          <GoalButton variant="outline" className="w-full" onClick={() => { void stateQuery.refetch(); }}>Try again</GoalButton>
        </div>
      ) : null}
      {online && !checkError && linkOn ? <p role="status" className="text-g-meta text-g-ink">{copy.linkOn}</p> : null}
      {online && !checkError && !linkOn ? (
        <>
          {turnedOff ? <p role="status" className="text-g-meta text-g-ink-2">{copy.linkTurnedOff}</p> : null}
          <p className="text-g-meta text-g-ink-2">{copy.linkNote}</p>
        </>
      ) : null}
    </div>
    <div className="share-win-actions">
      <GoalButton variant="primary" className="w-full" onClick={() => { void makeLinkAndCopy("linkedin"); }} disabledReason={linkDisabled} busy={createLink.isPending} busyLabel={copy.copyLinkedIn}>{copy.copyLinkedIn}</GoalButton>
      <GoalButton variant="outline" className="w-full" onClick={() => { void makeLinkAndCopy("link"); }} disabledReason={linkDisabled} busy={createLink.isPending} busyLabel={copy.copyLink}>{copy.copyLink}</GoalButton>
      <GoalButton variant="ghost" className="w-full" onClick={copyPlain}>{copy.copyText}</GoalButton>
      {linkOn ? <GoalButton variant="ghost" className="w-full" onClick={() => { void turnOff(); }} busy={revokeLink.isPending} busyLabel={copy.turnOffLink}>{copy.turnOffLink}</GoalButton> : null}
      {linkError ? <p role="alert" className="text-g-meta text-g-ink-2">{linkError}</p> : null}
    </div>
    <small>{copy.note}</small>
  </section>;
}
