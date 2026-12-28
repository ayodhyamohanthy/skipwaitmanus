// Goal /settings > Account panels: device sessions and the self-serve account
// deletion (D-2023). The typed confirmation sits in front of the destructive
// request, which runs the existing audited erasure workflow.
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { SELF_SERVE_DELETE_CONFIRMATION } from "@shared/privacyErasure";
import { GoalButton, GoalErrorState, GoalTextInput } from "@/components/goal";
import { PRIVACY_REQUESTS_ERROR, SELF_SERVE_DELETION_ERROR, SESSIONS_ERROR, deleteOwnAccount, fetchPrivacyRequests, fetchSessions, revokeOtherSessions, revokeSessionById, settingsKeys, type TokenSource } from "@/components/settings/settingsApi";
import { clearPrivateReferralBrowserData } from "@/lib/logoutPrivacy";
import { DoneNote, InlineError } from "./settingsParts";

const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

export function SessionsPanel({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: settingsKeys.sessions, retry: false, queryFn: () => fetchSessions(getToken) });
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: settingsKeys.sessions }); };
  const revokeOne = useMutation({ mutationFn: (id: string) => revokeSessionById(id, getToken), onSettled: refresh });
  const revokeOthers = useMutation({ mutationFn: () => revokeOtherSessions(getToken), onSettled: refresh });
  const rows = sessions.data?.sessions ?? [];
  const others = rows.filter(row => !row.current);
  const actionError = revokeOne.error ?? revokeOthers.error;

  return (
    <section className="mt-8">
      <h3 className="text-g-heading text-g-ink">Where you're signed in</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">Devices that can keep you signed in. A device you sign out may stay signed in for up to 30 minutes.</p>
      {sessions.data && rows.length > 0 && !sessions.data.currentKnown ? <p className="mt-2 text-g-meta text-g-ink-3">Sign in again to sign out individual devices. We can't tell which one you are using yet.</p> : null}
      {sessions.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading your sessions…</p>
        : sessions.isError ? <GoalErrorState className="mt-3 px-0" title="We could not load your sessions." body="Nothing was changed. Check your connection and try again." retry={{ label: "Try again", onClick: () => { void sessions.refetch(); } }} />
        : rows.length === 0 ? <p className="mt-3 text-g-meta text-g-ink-2">You are signed in on this device. We can only list devices that sign in through our hosted sign-in.</p>
        : <ul className="mt-3">
          {rows.map(row => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-g-hairline py-3 last:border-0">
              <span className="text-g-label text-g-ink"><strong className="block">{row.device}{row.current ? " · This device" : ""}</strong>{row.lastActive ? <small className="block text-g-meta text-g-ink-3">Last active {new Date(row.lastActive).toLocaleString()}</small> : null}</span>
              {row.current || !sessions.data?.currentKnown ? null : <GoalButton variant="outline" size="sm" busy={revokeOne.isPending && revokeOne.variables === row.id} busyLabel="Signing out…" disabledReason={!online ? "Reconnect to sign out a device." : undefined} onClick={() => revokeOne.mutate(row.id)}>Sign out</GoalButton>}
            </li>
          ))}
        </ul>}
      {actionError ? <InlineError>{messageOf(actionError, SESSIONS_ERROR)}</InlineError> : null}
      {others.length > 0 && sessions.data?.currentKnown ? <GoalButton className="mt-4" variant="outline" busy={revokeOthers.isPending} busyLabel="Signing out…" disabledReason={!online ? "Reconnect to sign out your other devices." : undefined} onClick={() => revokeOthers.mutate()}>Sign out everywhere else</GoalButton> : null}
    </section>
  );
}

export function DeleteAccountPanel({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleted, setDeleted] = useState(false);
  const requests = useQuery({ queryKey: settingsKeys.privacyRequests, retry: false, enabled: !deleted, queryFn: () => fetchPrivacyRequests(getToken) });
  const titleId = useId();
  const descriptionId = useId();
  const confirmationId = useId();
  const canDelete = confirmation === SELF_SERVE_DELETE_CONFIRMATION;
  const deletion = useMutation({
    mutationFn: () => deleteOwnAccount(getToken),
    onSuccess: async () => {
      setConfirming(false);
      setDeleted(true);
      await clearPrivateReferralBrowserData().catch(() => undefined);
      queryClient.clear();
    },
  });

  if (deleted) {
    return (
      <section className="mt-8 border-t border-g-hairline pt-6">
        <h3 className="text-g-heading text-g-ink">Delete account</h3>
        <DoneNote>Your account and its data have been deleted. You are signed out on this device.</DoneNote>
        <GoalButton className="mt-4" variant="outline" asChild><Link href="/">Go to home</Link></GoalButton>
      </section>
    );
  }

  return (
    <section className="mt-8 border-t border-g-hairline pt-6">
      <h3 className="text-g-heading text-g-ink">Delete account</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">Delete your account and the data attached to it. This happens right away and cannot be undone.</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-g-meta text-g-ink-2">
        <li>Deleted: your account and sign-ins, profile, resumes and documents, alerts, saved roles, connected assistants, and your messages (messages you wrote show as “Deleted message”).</li>
        <li>Open referral requests are withdrawn through the usual rules. If a verified employee is reviewing one of your requests, or you accepted a referral and have not marked it Referred, finish or step back from that first.</li>
        <li>Kept: payment, refund and credit records, without your name or email address, for financial records and fraud prevention, as our Privacy page says.</li>
      </ul>
      <p className="mt-2 text-g-label text-g-ink"><Link href="/account-deletion" className="underline underline-offset-2 hover:no-underline">How account deletion works</Link></p>
      {deletion.isError ? <InlineError>{messageOf(deletion.error, SELF_SERVE_DELETION_ERROR)}</InlineError> : null}
      {confirming ? (
        <div role="alertdialog" aria-modal="false" aria-labelledby={titleId} aria-describedby={descriptionId} className="mt-4 border border-g-control-edge p-4">
          <h4 id={titleId} className="text-g-label text-g-ink">Delete your account?</h4>
          <p id={descriptionId} className="mt-1 text-g-meta text-g-ink-2">This deletes your account and its data right away and cannot be undone.</p>
          <label htmlFor={confirmationId} className="mt-4 block text-g-label text-g-ink">Type {SELF_SERVE_DELETE_CONFIRMATION} to confirm</label>
          <GoalTextInput id={confirmationId} className="mt-2" value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" disabled={deletion.isPending} aria-describedby={descriptionId} />
          <div className="mt-4 flex flex-wrap gap-2">
            <GoalButton variant="ghost" autoFocus disabledReason={deletion.isPending ? "Deleting your account…" : undefined} onClick={() => { setConfirming(false); setConfirmation(""); }}>Keep my account</GoalButton>
            <GoalButton variant="outline" busy={deletion.isPending} busyLabel="Deleting…" disabledReason={!online ? "Reconnect to delete your account." : !canDelete ? `Type ${SELF_SERVE_DELETE_CONFIRMATION} to confirm.` : undefined} onClick={() => deletion.mutate()}>Delete my account</GoalButton>
          </div>
        </div>
      ) : (
        <GoalButton className="mt-4" variant="outline" onClick={() => { setConfirmation(""); setConfirming(true); }}>Delete account</GoalButton>
      )}
      {requests.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">Checking privacy requests…</p>
        : requests.isError ? <p className="mt-3 text-g-meta text-g-ink-2">{messageOf(requests.error, PRIVACY_REQUESTS_ERROR)}.</p>
        : requests.data.length ? <ul className="mt-4" aria-label="Your requests">
          {requests.data.slice(0, 3).map(item => <li key={item.id} className="border-t border-g-hairline py-3 text-g-label text-g-ink">{`Deletion request · ${item.status.replace("_", " ")}${item.resolution ? ` · ${item.resolution}` : ""}`}</li>)}
        </ul> : null}
    </section>
  );
}
