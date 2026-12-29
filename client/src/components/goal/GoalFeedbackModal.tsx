import * as Dialog from "@radix-ui/react-dialog";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
import { Paperclip, X } from "lucide-react";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useAuth, useUser } from "@/_core/auth";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { cn } from "@/lib/utils";
import {
  FEEDBACK_TYPES,
  FEEDBACK_TYPE_COPY,
  feedbackDiagnosticsSchema,
  feedbackSessionResultSchema,
  feedbackScreenshotUploadResultSchema,
  feedbackSubmissionResultSchema,
  feedbackSubmissionSchema,
  scrubFeedbackPath,
  validateFeedbackScreenshot,
  type FeedbackType,
} from "@shared/feedback";

export interface GoalFeedbackModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface AttachedScreenshot {
  file: File;
  bytes: Uint8Array;
  sizeLabel: string;
}

function makeClientRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readReleaseSha(): string | null {
  if (typeof window !== "undefined") {
    const candidate = Reflect.get(window, "__SKIPWAIT_RELEASE_SHA__");
    if (typeof candidate === "string" && /^[a-fA-F0-9]{7,40}$/.test(candidate)) return candidate;
  }
  if (typeof document !== "undefined") {
    const meta = document.querySelector('meta[name="skipwait-release"]')?.getAttribute("content");
    if (meta && /^[a-fA-F0-9]{7,40}$/.test(meta)) return meta;
  }
  return null;
}

function buildDiagnostics(online: boolean) {
  const pathname = typeof window !== "undefined" ? scrubFeedbackPath(window.location.pathname) : "/";
  const width = typeof window !== "undefined" ? Math.max(0, Math.min(32768, Math.round(window.innerWidth))) : 1280;
  const height = typeof window !== "undefined" ? Math.max(0, Math.min(32768, Math.round(window.innerHeight))) : 800;
  const parsed = feedbackDiagnosticsSchema.safeParse({
    pathname,
    viewport: { width, height },
    online,
    releaseSha: readReleaseSha(),
    errors: [],
  });
  return parsed.success ? parsed.data : null;
}

const SCREENSHOT_REASON_COPY = {
  empty: "The selected file is empty. Pick another PNG, JPEG, or WebP screenshot.",
  too_large: "Screenshots must be 5 MB or smaller.",
  invalid_magic: "That file could not be verified as a PNG, JPEG, or WebP image.",
  mime_mismatch: "The file extension or type does not match a valid PNG, JPEG, or WebP image.",
} as const;

/**
 * In-place 5-type Give Feedback modal built with Radix Dialog and `--g-*` tokens (D-472).
 * Unsent text stays in component state if closed and reopened before submission.
 */
export function GoalFeedbackModal({ open, onOpenChange }: GoalFeedbackModalProps) {
  const { isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const online = useOnlineStatus();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // §7.3: the exact first serialized submission and its upload UUID stay frozen across uncertainty
  // retries; an explicit edit starts a new request with a fresh clientRequestId.
  const frozenRef = useRef<{ payload: ReturnType<typeof feedbackSubmissionSchema.parse>; uploadId: string | null } | null>(null);
  const sessionAckRef = useRef(false);

  const accountEmail = isSignedIn
    ? user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses?.[0]?.emailAddress ?? null
    : null;

  const [feedbackType, setFeedbackType] = useState<FeedbackType>("bug_report");
  const [description, setDescription] = useState("");
  const [stepsToReproduce, setStepsToReproduce] = useState("");
  const [screenshot, setScreenshot] = useState<AttachedScreenshot | null>(null);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [sendAsUser, setSendAsUser] = useState(true);
  const [includeVisitorEmail, setIncludeVisitorEmail] = useState(false);
  const [visitorEmail, setVisitorEmail] = useState("");
  const [clientRequestId, setClientRequestId] = useState(() => makeClientRequestId());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  const activeCopy = FEEDBACK_TYPE_COPY[feedbackType];
  const hasSignedInEmail = Boolean(isSignedIn && accountEmail);
  const effectiveSendAsUser = hasSignedInEmail && sendAsUser;

  /** An explicit edit is a new feedback request, not a conflicting replay of the previous one. */
  const startNewRequestOnEdit = () => {
    frozenRef.current = null;
    setClientRequestId(makeClientRequestId());
  };

  const resetFormState = () => {
    setFeedbackType("bug_report");
    setDescription("");
    setStepsToReproduce("");
    setScreenshot(null);
    setIncludeDiagnostics(true);
    setSendAsUser(true);
    setIncludeVisitorEmail(false);
    setVisitorEmail("");
    setClientRequestId(makeClientRequestId());
    frozenRef.current = null;
    sessionAckRef.current = false;
    setError("");
    setSubmittedRef(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen && submittedRef) {
      resetFormState();
    }
    onOpenChange(nextOpen);
  };
  useSheetBackClose(open, () => handleClose(false));

  const handlePickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = validateFeedbackScreenshot(bytes, file.type);
    if (!check.ok) {
      setError(SCREENSHOT_REASON_COPY[check.reason]);
      event.target.value = "";
      return;
    }
    startNewRequestOnEdit();
    setScreenshot({
      file,
      bytes,
      sizeLabel: formatByteSize(check.metadata.byteSize),
    });
  };

  const clearScreenshot = () => {
    startNewRequestOnEdit();
    setScreenshot(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !online) return;
    setError("");

    try {
      const token = getToken ? await getToken() : null;
      const authHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

      // §7.3: acknowledge the HttpOnly retry nonce before any mutation. The session cookie rides credentials: include.
      if (!sessionAckRef.current) {
        const ack = await fetch("/api/feedback/session", { method: "GET", credentials: "include", headers: authHeader, cache: "no-store" });
        const ackParsed = feedbackSessionResultSchema.safeParse(await ack.json().catch(() => null));
        if (!ack.ok || !ackParsed.success) {
          setError("We couldn't confirm whether your feedback was received. Check your connection and try again.");
          return;
        }
        sessionAckRef.current = true;
      }

      // A retry of an uncertain request reuses the exact original serialized payload and upload UUID.
      let frozen = frozenRef.current;
      if (!frozen) {
        const trimmedDescription = description.trim();
        const trimmedSteps = stepsToReproduce.trim();
        const visitorContact = !isSignedIn && includeVisitorEmail ? visitorEmail.trim() : null;
        const previewPayload = feedbackSubmissionSchema.safeParse({
          clientRequestId,
          feedbackType,
          description: trimmedDescription,
          stepsToReproduce: feedbackType === "bug_report" ? trimmedSteps : undefined,
          sendAsUser: effectiveSendAsUser,
          contactEmail: visitorContact || null,
          diagnostics: includeDiagnostics ? buildDiagnostics(online) : null,
          screenshotUploadId: null,
        });
        if (!previewPayload.success) {
          setError(previewPayload.error.issues[0]?.message ?? "Check your feedback note and try again.");
          return;
        }
        frozen = { payload: previewPayload.data, uploadId: null };
        frozenRef.current = frozen;
      }

      setSubmitting(true);
      if (screenshot && frozen.uploadId === null) {
        // Raw binary upload bound to this exact request id and identity choice (no multipart/object key from the client).
        const uploadRes = await fetch("/api/feedback/screenshot", {
          method: "POST",
          credentials: "include",
          headers: {
            ...authHeader,
            "Content-Type": screenshot.file.type,
            "X-Feedback-Request-Id": frozen.payload.clientRequestId,
            "X-Feedback-Send-As-User": String(frozen.payload.sendAsUser),
          },
          body: screenshot.file,
        });
        if (uploadRes.status === 503) {
          setError("Screenshot upload is temporarily unavailable. Remove the screenshot to submit now, or try again later.");
          return;
        }
        if (!uploadRes.ok) {
          setError("Could not upload that screenshot. Remove it to submit now, or try again.");
          return;
        }
        const uploadParsed = feedbackScreenshotUploadResultSchema.safeParse(await uploadRes.json().catch(() => null));
        if (!uploadParsed.success) {
          setError("Could not confirm screenshot upload. Remove the screenshot to submit, or try again.");
          return;
        }
        frozenRef.current = frozen = { ...frozen, uploadId: uploadParsed.data.uploadId };
      }

      const body = feedbackSubmissionSchema.parse({ ...frozen.payload, screenshotUploadId: frozen.uploadId });

      const response = await fetch("/api/feedback", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Feedback-Request-Id": body.clientRequestId,
          ...authHeader,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        setError("We couldn't save your feedback right now. Please try again.");
        return;
      }

      const result = feedbackSubmissionResultSchema.safeParse(await response.json().catch(() => null));
      if (!result.success) {
        setError("We couldn't confirm whether your feedback was recorded. Check and try again — retrying reuses the same submission.");
        return;
      }
      frozenRef.current = null;
      setSubmittedRef(result.data.publicRef);
    } catch {
      setError("We couldn't confirm whether your feedback was received. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-g-fade-in fixed inset-0 z-40 bg-g-scrim motion-reduce:animate-none" />
        <Dialog.Content
          data-testid="goal-feedback-modal"
          className="g-scope animate-g-sheet-in fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-g-popover border border-g-hairline bg-g-surface p-6 text-g-ink shadow-g-popover motion-reduce:animate-none max-gdesk:p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="text-g-heading text-g-ink">Give Feedback</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close Give Feedback"
                className="g-hit inline-flex size-9 shrink-0 items-center justify-center rounded-g-control text-g-ink-3 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover hover:text-g-ink"
              >
                <X aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </button>
            </Dialog.Close>
          </div>

          {submittedRef ? (
            <div className="mt-4 space-y-4">
              <Dialog.Description className="text-g-body text-g-ink">
                Thanks — your feedback is recorded as <span className="font-g-mono font-semibold">{submittedRef}</span>.
              </Dialog.Description>
              <p className="text-g-meta text-g-ink-2">Our team reads every submission directly.</p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => handleClose(false)}
                  data-g-primary="true"
                  className="g-hit h-10 rounded-g-control bg-g-primary px-5 text-g-small font-semibold text-g-on-primary transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-primary-hover max-gdesk:h-11"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-3 space-y-4">
              <Dialog.Description className="sr-only">
                Choose a feedback type and describe what happened or what you would like to see on skipwait.me.
              </Dialog.Description>

              <fieldset className="space-y-2">
                <legend className="font-g-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-g-ink-3">
                  Feedback Type
                </legend>
                <div role="radiogroup" aria-label="Feedback Type" className="grid grid-cols-1 gap-2 gdesk:grid-cols-2">
                  {FEEDBACK_TYPES.map(option => {
                    const checked = feedbackType === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => { if (option !== feedbackType) startNewRequestOnEdit(); setFeedbackType(option); }}
                        className={cn(
                          "g-hit flex min-h-10 items-center gap-2.5 rounded-g-control border px-3 py-2 text-left text-g-small transition-colors duration-(--g-dur-hover) ease-g-out max-gdesk:min-h-11",
                          checked
                            ? "border-2 border-g-ink bg-g-surface-selected font-semibold text-g-ink"
                            : "border-g-hairline bg-g-surface text-g-ink-2 hover:bg-g-surface-hover hover:text-g-ink",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-2.5 shrink-0 rounded-full border",
                            checked ? "border-g-ink bg-g-ink" : "border-g-ink-3 bg-transparent",
                          )}
                        />
                        <span className="truncate">{FEEDBACK_TYPE_COPY[option].label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="space-y-2">
                <p className="text-g-meta leading-relaxed text-g-ink-2">{activeCopy.helper}</p>
                {activeCopy.bullets.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-5 text-g-meta text-g-ink-2">
                    {activeCopy.bullets.map(bullet => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="feedback-description" className="block text-g-label font-semibold text-g-ink">
                  Description
                </label>
                <textarea
                  id="feedback-description"
                  required
                  rows={4}
                  maxLength={4000}
                  value={description}
                  onChange={e => { startNewRequestOnEdit(); setDescription(e.target.value); }}
                  placeholder={activeCopy.descriptionPlaceholder}
                  className="w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-small text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:outline-none"
                />
              </div>

              {feedbackType === "bug_report" ? (
                <div className="space-y-1.5">
                  <label htmlFor="feedback-steps" className="block text-g-label font-semibold text-g-ink">
                    Steps to Reproduce
                  </label>
                  <textarea
                    id="feedback-steps"
                    rows={3}
                    maxLength={4000}
                    value={stepsToReproduce}
                    onChange={e => { startNewRequestOnEdit(); setStepsToReproduce(e.target.value); }}
                    placeholder={FEEDBACK_TYPE_COPY.bug_report.stepsPlaceholder}
                    className="w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-small text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:outline-none"
                  />
                </div>
              ) : null}

              <div className="space-y-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={e => { void handlePickFile(e); }}
                  aria-label="Attach a screenshot (optional)"
                  className="sr-only"
                />
                {screenshot ? (
                  <div className="flex items-center justify-between gap-2 rounded-g-control border border-g-hairline bg-g-surface-sunken px-3 py-2 text-g-meta">
                    <span className="truncate text-g-ink">
                      {screenshot.file.name} ({screenshot.sizeLabel})
                    </span>
                    <button
                      type="button"
                      onClick={clearScreenshot}
                      className="shrink-0 font-medium text-g-ink underline underline-offset-2"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="g-hit inline-flex min-h-10 items-center gap-2 rounded-g-control border border-g-control-edge bg-g-surface px-3 py-1.5 text-g-meta font-medium text-g-ink hover:bg-g-surface-hover max-gdesk:min-h-11"
                  >
                    <Paperclip aria-hidden="true" className="size-4 text-g-ink-3" strokeWidth={1.75} />
                    Attach a screenshot (optional)
                  </button>
                )}
              </div>

              <div className="space-y-2 border-t border-g-hairline pt-3">
                <label className="flex cursor-pointer items-start gap-2.5 text-g-small text-g-ink">
                  <input
                    type="checkbox"
                    checked={includeDiagnostics}
                    onChange={e => { startNewRequestOnEdit(); setIncludeDiagnostics(e.target.checked); }}
                    className="mt-1 size-4 accent-g-ink"
                  />
                  <span>Attach SkipWait page diagnostics</span>
                </label>

                {hasSignedInEmail ? (
                  <label className="flex cursor-pointer items-start gap-2.5 text-g-small text-g-ink">
                    <input
                      type="checkbox"
                      checked={sendAsUser}
                      onChange={e => { startNewRequestOnEdit(); setSendAsUser(e.target.checked); }}
                      className="mt-1 size-4 accent-g-ink"
                    />
                    <span className="min-w-0 break-words">Send feedback as <span className="break-all">{accountEmail}</span></span>
                  </label>
                ) : (
                  <div className="space-y-2">
                    <label className="flex cursor-pointer items-start gap-2.5 text-g-small text-g-ink">
                      <input
                        type="checkbox"
                        checked={includeVisitorEmail}
                        onChange={e => { startNewRequestOnEdit(); setIncludeVisitorEmail(e.target.checked); }}
                        className="mt-1 size-4 accent-g-ink"
                      />
                      <span>Include my email so SkipWait can reply</span>
                    </label>
                    {includeVisitorEmail ? (
                      <input
                        type="email"
                        aria-label="Reply email"
                        value={visitorEmail}
                        onChange={e => { startNewRequestOnEdit(); setVisitorEmail(e.target.value); }}
                        placeholder="you@example.com"
                        className="w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-small text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:outline-none"
                      />
                    ) : null}
                  </div>
                )}
              </div>

              {!online ? (
                <p role="status" className="text-g-meta text-g-ink-2">
                  You’re offline. Connect to the internet to submit feedback.
                </p>
              ) : null}

              {error ? (
                <p role="alert" className="text-g-meta font-medium text-g-danger">
                  {error}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleClose(false)}
                  className="g-hit h-10 rounded-g-control border border-g-control-edge bg-g-surface px-4 text-g-small font-medium text-g-ink hover:bg-g-surface-hover max-gdesk:h-11"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-g-primary="true"
                  disabled={!description.trim() || !online || submitting}
                  aria-busy={submitting || undefined}
                  className="g-hit h-10 rounded-g-control bg-g-primary px-5 text-g-small font-semibold text-g-on-primary transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-primary-hover disabled:cursor-not-allowed disabled:border disabled:border-g-hairline disabled:bg-g-surface-sunken disabled:text-g-ink-3 max-gdesk:h-11"
                >
                  {submitting ? "Submitting…" : "Submit"}
                </button>
              </div>

              <p className="border-t border-g-hairline pt-3 text-g-meta text-g-ink-3">
                Visit{" "}
                <a href="/support" className="font-medium text-g-ink underline underline-offset-2">
                  Support &amp; Legal Help
                </a>{" "}
                to ask for content changes for legal reasons.
              </p>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
