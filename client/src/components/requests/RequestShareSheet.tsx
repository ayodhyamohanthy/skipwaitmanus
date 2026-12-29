import * as Dialog from "@radix-ui/react-dialog";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalIconButton } from "@/components/goal/GoalIconButton";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
import {
  REQUEST_SHARING_ENABLED, type RequestShareCreateResponse, type RequestShareOwnerMetadata, type RequestSharePreview,
} from "@shared/requestSharing";
import {
  RequestShareApiError, createRequestShareLink, fetchRequestShareMetadata, fetchRequestSharePreview, revokeRequestShareLink,
} from "./requestSharingApi";

type Created = Extract<RequestShareCreateResponse, { state: "created" }>;
type ErrorCode = "preview_changed" | "weekly_link_cap" | "not_available" | "sign_in_required" | "offline" | "retry" | "clipboard" | "revoke_failed" | "already_created";

function errorOf(reason: unknown): RequestShareApiError {
  return reason instanceof RequestShareApiError ? reason : new RequestShareApiError(0, "temporarily_unavailable");
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function newOperationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "00000000-0000-4000-8000-000000000000".replace(/0/g, () => Math.floor(Math.random() * 16).toString(16));
}

/**
 * SHARE-ui (packet §4): a seeker's preview-before-create share sheet. The server returns only the
 * safe company/role projection; the one-time URL is shown once in the create response and is
 * never recoverable from metadata afterwards. Nothing is posted to any external service.
 */
type RequestShareSheetProps = {
  requestId: number;
  companyName: string;
  getToken?: () => Promise<string | null | undefined>;
  onChanged?: () => void | Promise<unknown>;
};

/** Off means no action, no hook and no request (packet §4). */
export function RequestShareSheet(props: RequestShareSheetProps) {
  if (!REQUEST_SHARING_ENABLED) return null;
  return <EnabledRequestShareSheet {...props} />;
}

function EnabledRequestShareSheet({ requestId, companyName, getToken, onChanged }: RequestShareSheetProps) {
  const { userId, getToken: authGetToken } = useAuth();
  const readToken = getToken ?? authGetToken;
  const [open, setOpen] = useState(false);
  useSheetBackClose(open, () => setOpen(false));
  const [loading, setLoading] = useState(false);
  const [metadata, setMetadata] = useState<RequestShareOwnerMetadata | null>(null);
  const [preview, setPreview] = useState<RequestSharePreview | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [notice, setNotice] = useState<ErrorCode | "">("");
  const [error, setError] = useState<ErrorCode | "">("");
  const [capNextSlot, setCapNextSlot] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<"" | "create" | "revoke">("");
  const [copied, setCopied] = useState<"" | "text" | "link">("");
  const operationRef = useRef<{ digest: string; id: string } | null>(null);

  const reset = () => {
    setMetadata(null); setPreview(null); setCreated(null); setNotice(""); setError(""); setCapNextSlot(undefined); setCopied(""); setBusy("");
    operationRef.current = null;
  };
  useEffect(() => { setOpen(false); reset(); }, [userId]);

  const load = async () => {
    setLoading(true); setError("");
    try {
      const owner = await fetchRequestShareMetadata(requestId, readToken);
      setMetadata(owner);
      if (owner.state === "active") { setPreview(null); return; }
      try {
        setPreview(await fetchRequestSharePreview(requestId, readToken));
      } catch (reason) {
        const api = errorOf(reason);
        if (api.code === "weekly_link_cap" || api.code === "not_available" || api.code === "sign_in_required") setError("not_available");
        else setError("retry");
        setPreview(null);
      }
    } catch (reason) {
      const api = errorOf(reason);
      setError(api.code === "not_available" || api.code === "sign_in_required" ? "not_available" : "retry");
    } finally { setLoading(false); }
  };

  const openSheet = () => {
    reset(); setOpen(true);
    void load();
  };

  const create = async () => {
    if (!preview || busy) return;
    setBusy("create"); setError(""); setCopied("");
    if (!operationRef.current || operationRef.current.digest !== preview.publicationDigest) operationRef.current = { digest: preview.publicationDigest, id: newOperationId() };
    try {
      const response = await createRequestShareLink(requestId, { operationId: operationRef.current.id, publicationDigest: preview.publicationDigest }, readToken);
      if (response.state === "created") {
        setCreated(response); setNotice(""); setMetadata(null);
        await onChanged?.();
      } else {
        setNotice("already_created");
        await load();
      }
    } catch (reason) {
      const api = errorOf(reason);
      if (api.code === "weekly_link_cap") { setError("weekly_link_cap"); setCapNextSlot(api.nextSlotAt); }
      else if (api.code === "preview_changed") { operationRef.current = null; setError("preview_changed"); void load(); }
      else if (api.code === "not_available" || api.code === "sign_in_required") setError("not_available");
      else if (api.code === "offline") setError("offline");
      else setError("retry");
    } finally { setBusy(""); }
  };

  const revoke = async () => {
    if (busy) return;
    setBusy("revoke"); setError(""); setCopied("");
    try {
      await revokeRequestShareLink(requestId, readToken);
      setCreated(null); setNotice(""); operationRef.current = null;
      await load();
      await onChanged?.();
    } catch { setError("revoke_failed"); } finally { setBusy(""); }
  };

  const copy = async (value: string, kind: "text" | "link") => {
    setError(""); setCopied("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(value);
      setCopied(kind);
    } catch { setError("clipboard"); }
  };

  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const shareNative = async () => {
    if (!created || !canNativeShare) return;
    try {
      await navigator.share({ title: `Request a referral at ${created.companyName}`, text: created.text, url: created.url });
    } catch { /* the seeker cancelled or the sheet closed: nothing changed */ }
  };

  const active = metadata?.state === "active";
  const canCreate = Boolean(preview) && (metadata?.canCreate ?? false);
  const errorCopy = error === "weekly_link_cap"
    ? `You’ve reached the weekly limit of five share links.${capNextSlot ? ` You can create another after ${formatDate(capNextSlot)}.` : " Try again after an older link leaves the seven-day window."}`
    : error === "preview_changed" ? "This request changed since the preview. Check the updated details, then try again."
      : error === "not_available" ? "Sharing isn’t available for this request right now."
        : error === "sign_in_required" ? "Sign in again to share this request. Your request is unchanged."
          : error === "offline" ? "You seem to be offline. Check your connection and try again. Nothing was created."
            : error === "clipboard" ? "Copy isn’t available here. Select the text in the box to copy it."
              : error === "revoke_failed" ? "We couldn’t revoke the link. It may still be active; try again."
                : error === "retry" ? "We couldn’t reach SkipWait. Your request is unchanged; try again."
                  : error === "already_created" ? "A link was created, but for your privacy its address is shown only once and isn’t saved here. Revoke it and create a new link if you need to share it."
                    : "";

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-1 pb-1">
        <GoalButton size="sm" variant="ghost" aria-haspopup="dialog" aria-expanded={open} onClick={openSheet}>Share this request</GoalButton>
      </div>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="animate-g-fade-in fixed inset-0 z-40 bg-g-scrim data-[state=closed]:animate-g-fade-out motion-reduce:animate-none" />
          <Dialog.Content className="g-scope animate-g-sheet-in fixed bottom-0 left-1/2 z-50 flex max-h-[min(88dvh,760px)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-t-[12px] bg-g-surface shadow-g-drawer data-[state=closed]:animate-g-sheet-out motion-reduce:animate-none max-gdesk:inset-x-0 max-gdesk:top-2 max-gdesk:bottom-0 max-gdesk:left-0 max-gdesk:w-full max-gdesk:max-h-none max-gdesk:translate-x-0">
            <header className="flex items-start gap-3 border-b border-g-hairline px-5 py-4">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-g-heading text-g-ink">Share this request</Dialog.Title>
                <Dialog.Description className="mt-1 text-g-meta text-g-ink-2">Only your company and role are public on a share link at {companyName}.</Dialog.Description>
              </div>
              <Dialog.Close asChild><GoalIconButton icon={X} aria-label="Close share sheet" /></Dialog.Close>
            </header>
            <div className="grid flex-1 content-start gap-4 overflow-y-auto px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              <ul className="grid gap-2 text-g-meta text-g-ink-2">
                <li>Only the company and role are public.</li>
                <li>Your name, resume, note and files stay private until a verified employee accepts your request.</li>
                <li>Deleting the link cannot erase posts people already copied.</li>
              </ul>
              {errorCopy ? <p role="alert" className="rounded-g-tile border border-g-hairline px-3 py-2 text-g-meta text-g-ink">{errorCopy}</p> : null}
              {notice === "already_created" && !errorCopy ? <p role="status" className="rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2">A link was created, but for your privacy its address is shown only once and isn’t saved here. Revoke it and create a new link if you need to share it.</p> : null}

              {loading ? <p role="status" aria-busy="true" className="text-g-meta text-g-ink-2">Checking this request…</p> : null}

              {created ? (
                <div className="grid gap-2 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
                  <label htmlFor={`request-share-text-${requestId}`} className="text-g-label text-g-ink">Share text</label>
                  <textarea id={`request-share-text-${requestId}`} aria-label="Share text" readOnly rows={3} value={created.text} onFocus={event => event.currentTarget.select()} className="w-full rounded-g-control border border-g-control-edge bg-g-surface p-2 text-g-meta text-g-ink" />
                  <label htmlFor={`request-share-url-${requestId}`} className="text-g-label text-g-ink">Share link</label>
                  <input id={`request-share-url-${requestId}`} aria-label="Share link" readOnly value={created.url} onFocus={event => event.currentTarget.select()} className="min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-meta text-g-ink" />
                  <p className="text-g-meta text-g-ink-2">Save or copy this link now. For your privacy, the link address is shown only once and won’t appear again after you leave. It expires {formatDate(created.expiresAt)}.</p>
                  <div className="flex flex-wrap gap-2">
                    <GoalButton variant="primary" onClick={() => { void copy(created.text, "text"); }}>{copied === "text" ? "Text copied" : "Copy text"}</GoalButton>
                    <GoalButton variant="outline" onClick={() => { void copy(created.url, "link"); }}>{copied === "link" ? "Link copied" : "Copy link"}</GoalButton>
                    {canNativeShare ? <GoalButton variant="ghost" onClick={() => { void shareNative(); }}>Share…</GoalButton> : null}
                  </div>
                </div>
              ) : null}

              {!created && !loading && active ? (
                <div className="grid gap-3">
                  <p role="status" className="rounded-g-tile bg-g-surface-sunken px-3 py-3 text-g-meta text-g-ink-2">
                    Your share link is active until {metadata?.expiresAt ? formatDate(metadata.expiresAt) : "it expires"} (seven days). The link address is shown only once when you create it and isn’t saved in this browser, so revoke it and create a new link if you need to copy it again.
                  </p>
                  {metadata && "publicationCurrent" in metadata && metadata.publicationCurrent === false ? <p role="alert" className="text-g-meta text-g-ink">This request changed after the link was created. Revoke it and create a new link to share the current details.</p> : null}
                  <div><GoalButton variant="ghost" busy={busy === "revoke"} busyLabel="Revoking…" onClick={() => { void revoke(); }}>Revoke link</GoalButton></div>
                </div>
              ) : null}

              {!created && !loading && !active && preview ? (
                <div className="grid gap-2">
                  <h2 className="text-g-label text-g-ink">Public preview</h2>
                  <p className="text-g-body text-g-ink">{preview.companyName} · {preview.roleTitle}</p>
                  <p className="rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2">{preview.text}</p>
                  {canCreate ? (
                    <div>
                      <GoalButton variant="primary" busy={busy === "create"} busyLabel="Creating link…" onClick={() => { void create(); }}>Create share link</GoalButton>
                    </div>
                  ) : <p role="status" className="text-g-meta text-g-ink-2">You can’t create a new share link for this request right now.</p>}
                </div>
              ) : null}

              {!created && !loading && !active && !preview && metadata && !errorCopy ? (
                <p role="status" className="text-g-meta text-g-ink-2">{metadata.canCreate ? "Preview is unavailable right now. Try again in a moment." : "You’ve reached the weekly limit of five share links. Try again after an older link leaves the seven-day window."}</p>
              ) : null}
              {!loading && (error === "retry" || error === "not_available") && !metadata && !preview ? <div><GoalButton variant="ghost" onClick={() => { void load(); }}>Try again</GoalButton></div> : null}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
