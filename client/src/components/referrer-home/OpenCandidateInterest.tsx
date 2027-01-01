// OPEN-referrer-cards (D-425, D-471, D-531): the referrer's role-tied "Interested" step. It is
// only rendered from OpenCandidates while OPEN_TO_REFERRALS_ENABLED is on. It shows the viewer's
// own company open roles, lets them pick one, and sends one idempotent interest for the anonymous
// card. A lost response keeps the same idempotency key so an explicit retry replays the one
// receipt; changing the role starts a new key. No cost, no name, no resume and no chat.
import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalErrorState } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import {
  OPEN_REFERRAL_INTEREST_PATH, OPEN_REFERRAL_ROLES_PATH, openReferralInterestReceiptSchema,
  openReferralReferrerRolesSchema, type OpenReferralInterestReceipt, type OpenReferralReferrerRoles,
} from "@shared/openReferralReferrer";
import { openReferralInterestInputSchema, type OpenReferralCard } from "@shared/openToReferrals";
import { getJson, sendJson, type TokenSource } from "./referrerData";

export const OPEN_REFERRAL_ROLES_FAILED = "We could not load open roles. Try again.";
export const OPEN_REFERRAL_INTEREST_FAILED = "We could not send your interest. Try again.";

export async function fetchOpenReferralRoles(
  getToken: TokenSource, input: { readonly q?: string; readonly page?: number },
): Promise<OpenReferralReferrerRoles> {
  const params = new URLSearchParams();
  if (input.q?.trim()) params.set("q", input.q.trim());
  if (input.page !== undefined && input.page > 0) params.set("page", String(input.page));
  const query = params.toString();
  const suffix = query ? `?${query}` : "";
  return getJson(`${OPEN_REFERRAL_ROLES_PATH}${suffix}`, getToken, openReferralReferrerRolesSchema, OPEN_REFERRAL_ROLES_FAILED);
}

export async function sendOpenReferralInterest(
  getToken: TokenSource, input: { readonly cardRef: string; readonly catalogJobId: number; readonly idempotencyKey: string },
): Promise<OpenReferralInterestReceipt> {
  const body = openReferralInterestInputSchema.parse(input);
  return sendJson(OPEN_REFERRAL_INTEREST_PATH, "POST", body, getToken, openReferralInterestReceiptSchema, OPEN_REFERRAL_INTEREST_FAILED);
}

function newIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  throw new Error("A secure random generator is unavailable");
}

type Props = {
  card: OpenReferralCard;
  companyName: string;
  onSent: (receipt: OpenReferralInterestReceipt) => void;
  onCancel: () => void;
};

export function OpenCandidateInterest({ card, companyName, onSent, onCancel }: Props) {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const headingId = useId();
  const legendId = useId();
  const [q, setQ] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  const [attempt, setAttempt] = useState<{ roleId: number; key: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<OpenReferralInterestReceipt | null>(null);
  const search = q.trim();
  const roles = useInfiniteQuery({
    queryKey: ["open-referral-roles", userId ?? null, search],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchOpenReferralRoles(fetchToken, { q: search || undefined, page: pageParam }),
    getNextPageParam: page => page.hasMore ? page.page + 1 : undefined,
    enabled: Boolean(isSignedIn && userId) && receipt === null,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const rolesShown = Array.from(new Map(
    (roles.data?.pages ?? []).flatMap(page => page.roles).map(role => [role.catalogJobId, role]),
  ).values());

  function chooseRole(roleId: number) {
    setSelectedRoleId(roleId);
    setError("");
    setAttempt(current => current?.roleId === roleId ? current : { roleId, key: newIdempotencyKey() });
  }

  function changeSearch(value: string) {
    setQ(value);
    setSelectedRoleId(null);
    setAttempt(null);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || receipt || selectedRoleId === null) return;
    if (!online) { setError("You’re offline. Nothing was sent. Reconnect, then try again."); return; }
    const current = attempt?.roleId === selectedRoleId ? attempt : { roleId: selectedRoleId, key: newIdempotencyKey() };
    setAttempt(current);
    setSending(true);
    setError("");
    try {
      const sent = await sendOpenReferralInterest(fetchToken, {
        cardRef: card.cardRef, catalogJobId: selectedRoleId, idempotencyKey: current.key,
      });
      setReceipt(sent);
      onSent(sent);
    } catch (failure) {
      const offline = failure instanceof TypeError || !online;
      setError(offline ? "You’re offline. Nothing was sent. Reconnect, then try again."
        : failure instanceof Error && failure.message ? failure.message : OPEN_REFERRAL_INTEREST_FAILED);
    } finally {
      setSending(false);
    }
  }

  if (receipt) {
    return (
      <section aria-labelledby={headingId} data-testid="open-candidate-interest-sent">
        <h3 id={headingId} className="text-g-label font-semibold text-g-ink">Interest sent</h3>
        <p role="status" className="mt-1 text-g-meta text-g-ink-2">
          If they accept, you’ll get a referral request you can review.
        </p>
        <GoalButton className="mt-2" variant="ghost" size="sm" onClick={onCancel}>Done</GoalButton>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} data-testid="open-candidate-interest">
      <h3 id={headingId} className="text-g-label font-semibold text-g-ink">Show interest at {companyName}</h3>
      <p className="mt-1 text-g-meta text-g-ink-2">
        Pick the one role you’d refer for. This stays anonymous; they decide whether to send you a request.
      </p>
      {!online ? <p role="status" className="mt-2 text-g-meta text-g-ink-2">You’re offline. Reconnect to send your interest.</p> : null}
      <form className="mt-3" onSubmit={event => { void submit(event); }}>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="block text-g-meta text-g-ink-2">Search open roles at {companyName}</span>
            <input
              type="search" value={q} onChange={event => changeSearch(event.target.value)} maxLength={100}
              className="mt-1 h-9 w-full rounded-g-control border border-g-hairline bg-g-canvas px-3 text-g-label text-g-ink max-gdesk:h-12"
            />
          </label>
        </div>
        <fieldset className="mt-3 min-w-0" aria-labelledby={legendId}>
          <legend id={legendId} className="text-g-meta text-g-ink-2">Pick one open role</legend>
          {roles.isPending ? (
            <p className="mt-2 text-g-meta text-g-ink-2" aria-busy="true">Loading open roles…</p>
          ) : roles.isError ? (
            <GoalErrorState
              className="px-0" title={OPEN_REFERRAL_ROLES_FAILED} body="Check your connection and try again."
              retry={{ label: roles.isFetching ? "Trying again…" : "Try again", onClick: () => { void roles.refetch(); } }}
            />
          ) : rolesShown.length === 0 ? (
            <p className="mt-2 text-g-meta text-g-ink-2">
              {search ? `No open roles match “${search}”. Try another title.` : `No open roles are listed at ${companyName} right now.`}
            </p>
          ) : (
            <ul className="mt-2 grid max-h-72 gap-1 overflow-y-auto">
              {rolesShown.map(role => (
                <li key={role.catalogJobId}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-g-control px-2 py-1 text-g-label text-g-ink hover:bg-g-surface-hover">
                    <input
                      type="radio" name={`open-referral-role-${card.cardRef}`} value={role.catalogJobId}
                      checked={selectedRoleId === role.catalogJobId} onChange={() => chooseRole(role.catalogJobId)}
                    />
                    <span className="min-w-0 break-words">{role.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {roles.hasNextPage ? (
            <GoalButton
              className="mt-2" variant="ghost" size="sm" busy={roles.isFetchingNextPage} busyLabel="Loading roles…"
              disabledReason={!online ? "Reconnect to load more roles." : undefined}
              onClick={() => { void roles.fetchNextPage(); }}
            >Show more roles</GoalButton>
          ) : null}
        </fieldset>
        {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{error}</p> : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <GoalButton
            type="submit" variant="outline" size="sm" busy={sending} busyLabel="Sending…"
            disabledReason={selectedRoleId === null ? "Pick one open role first." : !online ? "Reconnect to send your interest." : undefined}
          >Send interest</GoalButton>
          <GoalButton variant="ghost" size="sm" onClick={onCancel}>Cancel</GoalButton>
        </div>
        <p className="mt-2 text-g-meta text-g-ink-3">No charge to you. These cards never show names or resumes.</p>
      </form>
    </section>
  );
}
