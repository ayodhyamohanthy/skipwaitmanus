// WALL-referrer-link (D-568 (3)(c), (4)): the referrer's control for one opt-in, revocable public link that
// lists their open posts. Off by default; revoking breaks the link at once; nothing is posted for them — the
// LinkedIn line is their own words, editable and copied by them. Work-email-only surface: signed-out visitors
// are sent to the work-email sign-in (D-030); a signed-in account without a verified work email adds one at
// the in-portal /verify enrollment (D-057, D-919) and never sees the account's email here.
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GoalAppShell, GoalButton, GoalErrorState, GoalNextStep, GoalSkeletonRows } from "@/components/goal";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { useAuth } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { referDoorHref } from "@/lib/referrerSignIn";
import { wallReferrerLinkManageSchema, type WallReferrerLinkManage } from "@shared/wallReferrerLink";

const LOAD_ERROR = "We could not load your public link. Check your connection and try again.";
const SAVE_ERROR = "We could not save your public link. Try again in a moment.";
const MANAGE_KEY = ["wall-referrer-link", "me"] as const;

async function readManage(response: Response, fallback: string): Promise<WallReferrerLinkManage> {
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : fallback);
  const parsed = wallReferrerLinkManageSchema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

export default function GoalWallLink() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const access = useReferrerAccess();
  const queryClient = useQueryClient();
  const [shareLine, setShareLine] = useState("");
  const [copied, setCopied] = useState<"link" | "line" | null>(null);
  const [copyError, setCopyError] = useState<"link" | "line" | null>(null);
  const verified = access.status === "verified";
  const query = useQuery({
    queryKey: MANAGE_KEY,
    enabled: isLoaded && isSignedIn && verified,
    retry: 1,
    queryFn: async () => {
      const token = await getToken();
      const response = await fetch("/api/wall/referrer-link/me", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      return readManage(response, LOAD_ERROR);
    },
  });
  useEffect(() => {
    if (query.data) setShareLine(query.data.shareLine);
  }, [query.data]);

  const save = useMutation({
    mutationFn: async (input: { enabled: boolean; showFirstName?: boolean; shareLine?: string }) => {
      const token = await getToken();
      const response = await fetch("/api/wall/referrer-link", {
        method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(input),
      });
      return readManage(response, SAVE_ERROR);
    },
    onSuccess: data => { queryClient.setQueryData(MANAGE_KEY, data); setShareLine(data.shareLine); },
  });
  const revoke = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      const response = await fetch("/api/wall/referrer-link/revoke", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: "{}",
      });
      return readManage(response, SAVE_ERROR);
    },
    onSuccess: data => { queryClient.setQueryData(MANAGE_KEY, data); setShareLine(data.shareLine); },
  });

  const copy = async (kind: "link" | "line", value: string) => {
    setCopyError(null);
    try { await navigator.clipboard.writeText(value); setCopied(kind); } catch { setCopied(null); setCopyError(kind); }
  };
  const busy = save.isPending || revoke.isPending;
  const error = save.isError ? (save.error instanceof Error ? save.error.message : SAVE_ERROR) : revoke.isError ? (revoke.error instanceof Error ? revoke.error.message : SAVE_ERROR) : null;

  let body;
  if (!isLoaded) {
    body = <p role="status" className="text-g-body text-g-ink-2">Checking sign-in — one moment.</p>;
  } else if (!isSignedIn) {
    body = <GoalNextStep reason="Sign in with your work email to create your public referrals link."><Link href={referDoorHref("/referrer/wall-link")} className="inline-flex min-h-11 items-center text-g-body text-g-ink underline underline-offset-[3px]">Sign in with your work email</Link></GoalNextStep>;
  } else if (access.status === "checking") {
    body = <div role="status" aria-label="Checking your work-email verification"><GoalSkeletonRows density="queue" count={3} /></div>;
  } else if (access.status === "error") {
    body = <GoalErrorState title="We could not check your verification." body={access.error.message || "Check your connection and try again."} retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} />;
  } else if (access.status === "code_required") {
    body = <GoalWorkEmailStepUp access={access.access} />;
  } else if (access.status === "unverified") {
    body = <GoalNextStep reason="Verify your work email to manage your public referrals link."><Link href={`/verify?returnTo=${encodeURIComponent("/referrer/wall-link")}`} className="inline-flex min-h-11 items-center text-g-body text-g-ink underline underline-offset-[3px]">Verify your work email</Link></GoalNextStep>;
  } else if (query.isPending) {
    body = <div role="status" aria-label="Loading your public link"><GoalSkeletonRows density="queue" count={3} /></div>;
  } else if (query.isError || !query.data) {
    body = <div role="alert" className="text-g-body text-g-ink-2"><p>{query.error instanceof Error ? query.error.message : LOAD_ERROR}</p><GoalButton variant="outline" className="mt-3" onClick={() => { void query.refetch(); }}>Try again</GoalButton></div>;
  } else {
    const data = query.data;
    body = <>
      {!data.enabled ? <GoalNextStep reason="Turn on one public page that lists your open referral posts. Off until you turn it on, and off again the moment you revoke it.">
        <GoalButton variant="primary" touch="large" busy={busy} busyLabel="Turning on…" onClick={() => save.mutate({ enabled: true, shareLine })}>Turn on my public link</GoalButton>
      </GoalNextStep> : <>
        <section aria-label="Your public link" className="mt-4">
          <h2 className="text-g-label text-g-ink">Your public link</h2>
          <p className="mt-1 break-all text-g-meta text-g-ink-2">{data.url}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <GoalButton variant="outline" onClick={() => { if (data.url) void copy("link", data.url); }}>Copy link</GoalButton>
            {copied === "link" ? <p role="status" className="text-g-meta text-g-ink-2">Link copied.</p> : null}
            {copyError === "link" ? <p role="status" className="text-g-meta text-g-ink-2">Copy is unavailable in this browser. Select the link and copy it.</p> : null}
          </div>
          <p className="mt-2 text-g-meta text-g-ink-3">Shown as {data.showFirstName ? "your first name" : "a verified employee"}{data.companyName ? ` at ${data.companyName}` : ""}. No counts, no requests and no seekers appear on it.</p>
        </section>
        <section aria-label="LinkedIn share line" className="mt-6">
          <label className="block text-g-label text-g-ink" htmlFor="wall-link-share-line">LinkedIn share line</label>
          <p className="mt-1 text-g-meta text-g-ink-3">Your own words to edit and paste. Nothing is posted for you.</p>
          <textarea id="wall-link-share-line" value={shareLine} maxLength={200} rows={2} onChange={event => { setShareLine(event.target.value); }} className="mt-2 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink" />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <GoalButton variant="outline" busy={busy} busyLabel="Saving…" onClick={() => save.mutate({ enabled: true, shareLine })}>Save share line</GoalButton>
            <GoalButton variant="outline" onClick={() => { void copy("line", shareLine); }}>Copy share line</GoalButton>
            {copied === "line" ? <p role="status" className="text-g-meta text-g-ink-2">Line copied.</p> : null}
            {copyError === "line" ? <p role="status" className="text-g-meta text-g-ink-2">Copy is unavailable in this browser. Select the line and copy it.</p> : null}
          </div>
        </section>
        <section aria-label="Name shown on your public link" className="mt-6">
          <label className="flex min-h-11 items-center gap-3 text-g-body text-g-ink">
            <input type="checkbox" checked={data.showFirstName} disabled={busy} onChange={event => save.mutate({ enabled: true, showFirstName: event.target.checked, shareLine })} />
            Show my first name (otherwise it reads “a verified employee”)
          </label>
        </section>
        <section aria-label="Revoke your public link" className="mt-6 border-t border-g-hairline pt-4">
          <GoalButton variant="ghost" className="text-g-ink-2" busy={busy} busyLabel="Revoking…" onClick={() => revoke.mutate()}>Revoke link</GoalButton>
          <p className="mt-1 text-g-meta text-g-ink-3">Revoking breaks the link at once. Turning it on again creates a new link.</p>
        </section>
      </>}
      {error ? <p role="alert" className="mt-3 text-g-meta text-g-ink">{error}</p> : null}
    </>;
  }
  return <GoalAppShell active="queue" pageTitle="Public link">
    <div data-skipwait-screen="wall-link" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
      <h1 className="text-g-display text-g-ink">Your public referrals link</h1>
      <p className="mt-2 text-g-body text-g-ink-2">One link listing the roles you refer for at your company. Off by default, and yours to revoke.</p>
      {body}
    </div>
  </GoalAppShell>;
}
