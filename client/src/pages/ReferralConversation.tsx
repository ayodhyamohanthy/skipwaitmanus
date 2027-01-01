import { useCallback, useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { useAuth, useUser } from "@/_core/auth";
import { GoalAppShell, GoalEmptyState, GoalErrorState } from "@/components/goal";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { ConversationSignInGate, SeekerConversation } from "./conversation/SeekerConversation";
import { ReferrerConversation } from "./conversation/ReferrerConversation";
import { useLiveMessages } from "./conversation/useLiveMessages";
import { ShareWinCard } from "@/components/thread/ShareWinCard";
import { canMessage, companyName, isAccepted } from "@/components/thread/threadModel";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { acceptReview, authedFetch, decideReview, confirmReferredBySeeker, extendReferredDeadline, loadConversation, loadThread, recordProgress, sendConversationMessage, stepBackFromReferral, ThreadCodeRequiredError, withdrawThreadRequest, claimReferralRequest, type ThreadMessage, type ThreadRequest, type ThreadRole } from "@/lib/threadApi";
import { trpc } from "@/lib/trpc";

const errorText = (reason: unknown, fallback: string) => (reason instanceof Error ? reason.message : fallback);
/** Sent messages never change, so the same ids in the same order is the same list. */
const sameMessages = (current: readonly ThreadMessage[], next: readonly ThreadMessage[]) => current.length === next.length && current.every((message, index) => message.id === next[index]?.id);

export default function ReferralConversation(_props: { framed?: boolean } = {}) {
  const [, params] = useRoute("/conversation/:requestId");
  const { isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const requestId = Number(params?.requestId);
  const validId = Number.isInteger(requestId) && requestId > 0;
  const fetchToken = usePersistFn(getToken);

  const [role, setRole] = useState<ThreadRole | null>(null);
  // D-853: a referrer returns to the queue when a link (review emails, Find candidates) carries no from=inbox;
  // an Inbox-opened conversation returns to the Inbox for both roles, and a seeker keeps My referrals.
  const returnPath = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("from") === "inbox"
    ? "/inbox"
    : role === "referrer-pending" || role === "referrer-claimed" ? "/queue" : "/requests";
  const [request, setRequest] = useState<ThreadRequest | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // REFER-conversation-stepup (D-057/D-245): the thread read was refused until this session confirms
  // the work email; the page shows the in-session step-up and then opens the same thread in place.
  const [codeRequired, setCodeRequired] = useState(false);
  const access = useReferrerAccess();
  // REFER-conversation-unverified-gate (D-1407): carry this conversation path (and ?from=inbox)
  // through /verify so the person returns to the same thread after confirming their work email.
  const verifyHref = typeof window !== "undefined"
    ? `/verify?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`
    : "/verify";
  const [passed, setPassed] = useState(false);
  // D-9998 (REFER-rules-decline-closed-copy): a rules decline closes the request; a plain pass reopens it.
  const [passedClosed, setPassedClosed] = useState(false);
  // #2078: a step back ends this referrer's access, so the page closes in place instead of reloading a refused request.
  const [steppedBack, setSteppedBack] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [messageError, setMessageError] = useState("");
  const sendingRef = useRef(false);
  // FIRSTVISIT-chat-live: bumped around every send, so a refresh that was in flight across it is dropped.
  const sendGeneration = useRef(0);
  // True while the alert on screen is "could not load these messages": a later successful refresh clears only that.
  const messagesLoadFailed = useRef(false);

  trpc.profile.mine.useQuery(undefined, { enabled: Boolean(isSignedIn) && role === "seeker", retry: false, staleTime: 60_000 });
  // The signed-in account, the same auth.me the auth layer already holds: the
  // referrer goal page offers a decision on a pending ask only when the ask is
  // unassigned or assigned to this account (#831 F1).
  // A partial tRPC client (the share-win harness) has no auth router; the
  // client is fixed for the module's lifetime, so the hook order never changes.
  const authMe = (trpc as { auth?: typeof trpc.auth }).auth?.me;
  const me = authMe?.useQuery(undefined, { enabled: Boolean(isSignedIn) && role !== null && role !== "seeker", retry: false, staleTime: 60_000 });
  const meId = (me?.data as { id?: unknown } | null | undefined)?.id;
  const viewerId: number | null | undefined = typeof meId === "number" ? meId : me?.data === null ? null : undefined;

  const reload = useCallback(async () => {
    if (!isSignedIn || !validId) return;
    setLoading(true); setError("");
    try {
      const thread = await loadThread(requestId, fetchToken);
      setCodeRequired(false);
      setRole(thread.role); setRequest(thread.request);
      if (!canMessage(thread.role, thread.request)) { setMessages([]); return; }
      try {
        const conversation = await loadConversation(requestId, fetchToken);
        setMessages(conversation.messages); setReferenceId(conversation.referenceId);
        messagesLoadFailed.current = false;
        setMessageError("");
      } catch (reason) { messagesLoadFailed.current = true; setMessageError(errorText(reason, "We could not load these private messages")); }
    } catch (reason) {
      if (reason instanceof ThreadCodeRequiredError) { setCodeRequired(true); setError(""); }
      else { setCodeRequired(false); setError(errorText(reason, "We could not open this private thread")); }
    }
    finally { setLoading(false); }
  }, [fetchToken, isSignedIn, requestId, validId]);

  useEffect(() => { void reload(); }, [reload]);

  // After GoalWorkEmailStepUp confirms the code, useReferrerAccess re-checks and flips to verified:
  // reload the same thread in place so the person never has to reopen the link.
  const lastAccessStatus = useRef(access.status);
  useEffect(() => {
    const previous = lastAccessStatus.current;
    lastAccessStatus.current = access.status;
    if (codeRequired && previous !== "verified" && access.status === "verified") void reload();
  }, [access.status, codeRequired, reload]);

  // REFER-conversation-action-stepup (D-1361): a referrer action refused for this session's missing work-email
  // proof switches the loaded thread to the same in-session step-up the first-load refusal shows; the same
  // thread reopens in place once the code confirms (the access.status === "verified" reload above).
  const stepUpOnCodeRequired = useCallback(async (action: () => Promise<void>) => {
    try { await action(); }
    catch (reason) {
      if (reason instanceof ThreadCodeRequiredError) { setCodeRequired(true); setError(""); setMessageError(""); }
      throw reason;
    }
  }, []);

  // REFER-clarify-claim-event (D-4600): claim a deciding pending ask when its conversation opens, so the
  // released pre-accept question panel reads can_ask; a session work-email refusal flips to the same step-up.
  // REFER-claim-deadline-refresh (D-200000000000000000000): the claim starts the 48-hour decision clock
  // (D-038-A), so re-read the preview once it resolves and update the loaded request with the server's
  // own decisionDueAt. A failed or empty re-read invents no deadline and never blocks deciding.
  const claimForReview = useCallback(async (id: number) => {
    await stepUpOnCodeRequired(async () => {
      await claimReferralRequest(id, fetchToken);
      try {
        const preview = await authedFetch(`/api/company-referrals/${id}/preview`, fetchToken);
        const requestPayload = typeof preview === "object" && preview !== null ? (preview as { request?: unknown }).request : undefined;
        const due = typeof requestPayload === "object" && requestPayload !== null ? (requestPayload as { decisionDueAt?: unknown }).decisionDueAt : undefined;
        if (typeof due === "string" && due.trim() !== "") setRequest(current => (current && current.id === id ? { ...current, decisionDueAt: due } : current));
      } catch {
        /* the claim stands; without a re-read no deadline is shown */
      }
    });
  }, [fetchToken, stepUpOnCodeRequired]);

  // FIRSTVISIT-chat-live (packet §2.23): while this thread is open and messaging is available, ask for new messages
  // every few seconds (visible and online only) so a reply appears without a reload. An answer that raced a send,
  // or that changes nothing, is dropped, so the list never flickers and the scroll position is left alone.
  useLiveMessages({
    enabled: Boolean(isSignedIn) && validId && !loading && !error && !passed && !steppedBack && request !== null && role !== null && canMessage(role, request),
    poll: async () => {
      const generation = sendGeneration.current;
      const conversation = await loadConversation(requestId, fetchToken, { poll: true });
      return generation === sendGeneration.current && !sendingRef.current ? conversation : null;
    },
    onResult: conversation => {
      if (!conversation) return;
      setMessages(current => (sameMessages(current, conversation.messages) ? current : conversation.messages));
      setReferenceId(conversation.referenceId);
      if (messagesLoadFailed.current) { messagesLoadFailed.current = false; setMessageError(""); }
    },
  });

  if (!isSignedIn) return <ConversationSignInGate returnPath={returnPath} />;

  // REFER-conversation-stepup (D-057/D-245): a referrer whose session needs the in-session work-email
  // step-up confirms the work email here; the same thread opens in place once the verdict is verified.
  // Never the standalone code sign-in, and no request detail is shown before the code.
  if (codeRequired) {
    return (
      <GoalAppShell active={returnPath === "/inbox" ? "inbox" : "queue"} pageTitle="Conversation" referrerSurface>
        {access.status === "code_required" ? <GoalWorkEmailStepUp access={access.access} /> : null}
        {access.status === "error" ? (
          <div data-skipwait-screen="referral-conversation-step-up" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
            <GoalErrorState className="px-0" title="We couldn’t check your verification." body={`${access.error.message || "Check your connection and try again."} Nothing changed on your account. Try again in a moment.`} retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} />
          </div>
        ) : null}
        {access.status === "unverified" ? (
          <div data-skipwait-screen="referral-conversation-step-up" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
            <GoalEmptyState title="Verify your work email." body="A one-time code confirms your company before you can open this conversation." action={{ label: "Add work email", href: verifyHref }} />
          </div>
        ) : null}
        {access.status === "checking" || access.status === "verified" || access.status === "signed-out" ? (
          <p role="status" className="mx-auto max-w-[520px] px-4 py-8 text-g-body text-g-ink-2">{loading ? "Opening this private thread…" : "Checking your verification…"}</p>
        ) : null}
      </GoalAppShell>
    );
  }

  // REFER-conversation-unverified-gate (D-1407): a signed-in account without a verified work email is
  // answered 404 by the preview and detail reads (never work_email_code_required), so codeRequired stays
  // false and the seeker error card would offer a Try again that can never pass. Show the verify gate
  // instead, carrying this conversation path through /verify; keep a seeker's own request as the seeker.
  if (validId && !loading && error !== "" && role !== "seeker" && access.status === "unverified") {
    return (
      <GoalAppShell active={returnPath === "/inbox" ? "inbox" : "queue"} pageTitle="Conversation" referrerSurface>
        <div data-skipwait-screen="referral-conversation-unverified" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
          <GoalEmptyState title="Verify your work email." body="A one-time code confirms your company before you can open this conversation." action={{ label: "Add work email", href: verifyHref }} />
        </div>
      </GoalAppShell>
    );
  }

  const send = async () => {
    const body = draft.trim();
    if (!body || sendingRef.current || !request) return;
    sendingRef.current = true; sendGeneration.current += 1; setSending(true); messagesLoadFailed.current = false; setMessageError("");
    try {
      await stepUpOnCodeRequired(async () => {
        await sendConversationMessage(request.id, body, fetchToken);
        setDraft("");
        setMessages((await loadConversation(request.id, fetchToken)).messages);
      });
    } catch (reason) {
      if (!(reason instanceof ThreadCodeRequiredError)) setMessageError(errorText(reason, "We could not send this private message"));
    }
    finally { sendingRef.current = false; sendGeneration.current += 1; setSending(false); }
  };

  const failure = validId ? error : "This private thread link is invalid.";
  // Names are revealed only after the referrer accepts: the referrer sees their own name, the seeker the name the server returns (never before accept).
  const seekerSeesReferrer = request && role === "seeker" && isAccepted(request) && request.referrerName && !request.referrerName.includes("@") ? (request.referrerTitle ? `${request.referrerName} · ${request.referrerTitle}` : request.referrerName) : null;
  // Both sides use the released goal pages. Preserve the seeker loading frame
  // until the server response identifies which side owns this thread.
  if (role === null || role === "seeker") {
    return (
      <SeekerConversation
        request={request}
        failure={failure}
        loading={loading}
        onReload={() => { void reload(); }}
        returnPath={returnPath}
        referrerLabel={seekerSeesReferrer ?? "Referrer"}
        referrerName={seekerSeesReferrer}
        messages={messages}
        messageError={messageError}
        referenceId={referenceId}
        canMessage={Boolean(request) && canMessage("seeker", request!)}
        draft={draft}
        setDraft={setDraft}
        sending={sending}
        onSend={() => { void send(); }}
        onWithdraw={async () => { await withdrawThreadRequest(request!.id, fetchToken); await reload(); }}
        onProgress={async status => { await recordProgress(request!.id, status, fetchToken); await reload(); }}
        onConfirmReferredEmail={async () => { await confirmReferredBySeeker(request!.id, fetchToken); await reload(); }}
        extra={request && isAccepted(request) ? <div className="mt-6"><ShareWinCard roleTitle={request.title} companyName={companyName(request)} status={request.status} requestId={request.id} /></div> : null}
      />
    );
  }

  return (
      <ReferrerConversation
        request={request}
        role={role}
        viewerId={viewerId}
        failure={failure}
        loading={loading}
        onReload={() => { void reload(); }}
        returnPath={returnPath}
        passed={passed}
        passedClosed={passedClosed}
        steppedBack={steppedBack}
        ownName={request && isAccepted(request) && !steppedBack ? user?.fullName ?? null : null}
        messages={messages}
        messageError={messageError}
        referenceId={referenceId}
        canMessage={!steppedBack && Boolean(request) && canMessage(role, request!)}
        draft={draft}
        setDraft={setDraft}
        sending={sending}
        onSend={() => { void send(); }}
        onAccept={async vouchBasis => { await stepUpOnCodeRequired(async () => { await acceptReview(request!.id, vouchBasis, fetchToken); await reload(); }); }}
        onPass={async (reason, passReason) => { await stepUpOnCodeRequired(async () => { const result = await decideReview(request!.id, "declined", reason, fetchToken, passReason); setPassedClosed((result as { status?: string } | null)?.status === "declined"); setPassed(true); }); }}
        onDeclineRule={async index => { await stepUpOnCodeRequired(async () => { const result = await decideReview(request!.id, "declined", "role_not_a_fit", fetchToken, undefined, undefined, index); setPassedClosed((result as { status?: string } | null)?.status === "declined"); setPassed(true); }); }}
        onMarkReferred={async reference => { await stepUpOnCodeRequired(async () => { await recordProgress(request!.id, "intro_made", fetchToken, reference); await reload(); }); }}
        onExtendReferredDeadline={async () => { await stepUpOnCodeRequired(async () => { await extendReferredDeadline(request!.id, fetchToken); await reload(); }); }}
        onStepBack={async () => { await stepUpOnCodeRequired(async () => { await stepBackFromReferral(request!.id, fetchToken); setMessages([]); setSteppedBack(true); }); }}
        onClaim={claimForReview}
      />
  );
}
