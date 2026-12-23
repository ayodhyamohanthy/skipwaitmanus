// FEEDBACK-admin-ui (D-472): Goal /admin/feedback inbox. Reads user feedback in
// the private admin surface, filters by type and status, shows scrubbed
// diagnostics, contact badge, signed screenshot and the triage status/note
// write. Hidden while GIVE_FEEDBACK_ENABLED is false; every request goes
// session-ack first and carries a request UUID.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SignInButton, useAuth } from "@/_core/auth";
import { ADMIN_ACCESS_MESSAGE, AdminAccessError, ADMIN_NETWORK_ERROR } from "@/components/admin/adminApi";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalFilterChip } from "@/components/goal/GoalFilterChip";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus, type GoalStatusValue } from "@/components/goal/GoalStatus";
import { GoalVerifiedMark } from "@/components/goal/GoalVerifiedMark";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { cn } from "@/lib/utils";
import { AdminGoalFrame, AdminGoalHeading } from "./AdminGoalFrame";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import {
  FEEDBACK_TYPE_COPY, GIVE_FEEDBACK_ENABLED, feedbackAdminListResultSchema,
  feedbackAdminScreenshotResultSchema, feedbackAdminStatusResultSchema, feedbackSessionResultSchema,
  type FeedbackAdminItem, type FeedbackAdminListResult, type FeedbackAdminStatusResult,
  type FeedbackStatus, type FeedbackType,
} from "@shared/feedback";

export const GOAL_PAGE = { goalLine: "Turn feedback into fixes." } as const;
const BODY = "Read what people reported, check the page they were on and the steps they gave, then set its status and note. Feedback stays private to administrators.";
const LIST_FALLBACK = "We could not load feedback.";
const CARD = "border border-g-hairline bg-g-surface";
const CELL = "px-4 py-3 align-top";

const TYPE_FILTERS: readonly (readonly [FeedbackType | "all", string])[] = [
  ["all", "All"], ["bug_report", "Bug Report"], ["feature_request", "Feature Request"],
  ["auth_and_billing", "Auth and Billing"], ["referral_or_company_issue", "Referral & Company"], ["general_feedback", "General"],
];
const STATUS_FILTERS: readonly (readonly [FeedbackStatus | "all", string])[] = [
  ["all", "All"], ["new", "New"], ["triaged", "Triaged"], ["planned", "Planned"], ["resolved", "Resolved"], ["archived", "Archived"],
];
const STATUS_LABEL: Readonly<Record<FeedbackStatus, string>> = {
  new: "New", triaged: "Triaged", planned: "Planned", resolved: "Resolved", archived: "Archived",
};
const STATUS_TONE: Readonly<Record<FeedbackStatus, GoalStatusValue>> = {
  new: "queue_new", triaged: "under_review", planned: "waiting", resolved: "referred", archived: "withdrawn",
};

function makeRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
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

function stamp(value: string): string {
  return new Date(value).toLocaleString("en-US");
}

function contactText(contact: FeedbackAdminItem["contact"]): string {
  if (contact.kind === "verified_account") return `Verified account · ${contact.email}`;
  if (contact.kind === "unverified_visitor") return `Unverified visitor email · ${contact.email}`;
  return "Anonymous — no contact shared";
}

function typeLabel(type: FeedbackType): string {
  return FEEDBACK_TYPE_COPY[type].label;
}

async function adminGet<T>(
  path: string, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  getToken: () => Promise<string | null | undefined>, fallback: string,
): Promise<T> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: "include", cache: "no-store",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "X-Feedback-Request-Id": makeRequestId() },
    });
  } catch { throw new Error(ADMIN_NETWORK_ERROR); }
  if (response.status === 401 || response.status === 403) throw new AdminAccessError(ADMIN_ACCESS_MESSAGE);
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : fallback);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

async function writeStatus(
  feedbackId: number, clientRequestId: string, status: FeedbackStatus, adminNote: string | null,
  getToken: () => Promise<string | null | undefined>,
): Promise<FeedbackAdminStatusResult> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(`/api/admin/feedback/${feedbackId}/status`, {
      method: "POST", credentials: "include", cache: "no-store",
      headers: {
        "Content-Type": "application/json", "X-Feedback-Request-Id": clientRequestId,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ clientRequestId, status, adminNote }),
    });
  } catch { throw new Error(ADMIN_NETWORK_ERROR); }
  if (response.status === 401 || response.status === 403) throw new AdminAccessError(ADMIN_ACCESS_MESSAGE);
  const payload = await readApiJson<Record<string, unknown>>(response, "We could not save this feedback status.");
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : "We could not save this feedback status.");
  const parsed = feedbackAdminStatusResultSchema.safeParse(payload);
  if (!parsed.success) throw new Error("We could not save this feedback status.");
  return parsed.data;
}

function ackSession(getToken: () => Promise<string | null | undefined>): Promise<{ ok: true }> {
  return adminGet("/api/feedback/session", feedbackSessionResultSchema, getToken, "Feedback is unavailable right now.");
}

async function loadPage(
  cursor: number | undefined, feedbackType: FeedbackType | "all", status: FeedbackStatus | "all",
  getToken: () => Promise<string | null | undefined>,
): Promise<FeedbackAdminListResult> {
  const params = new URLSearchParams({ limit: "50" });
  if (feedbackType !== "all") params.set("feedbackType", feedbackType);
  if (status !== "all") params.set("status", status);
  if (cursor !== undefined) params.set("cursor", String(cursor));
  return adminGet(`/api/admin/feedback?${params.toString()}`, feedbackAdminListResultSchema, getToken, LIST_FALLBACK);
}

function Diagnostics({ item }: { item: FeedbackAdminItem }) {
  if (!item.diagnostics) return <p className="mt-1 text-g-meta text-g-ink-2">No page diagnostics attached.</p>;
  const d = item.diagnostics;
  return (
    <dl className="mt-2 grid gap-x-6 gap-y-2 gdesk:grid-cols-2">
      {([["Path", d.pathname], ["Viewport", `${d.viewport.width} × ${d.viewport.height}`], ["Connection", d.online ? "Online" : "Offline"],
        ["Release", d.releaseSha ?? "Not recorded"], ["Recent errors", d.errors.length ? d.errors.join(", ") : "None"]] as const).map(([term, value]) => (
        <div key={term}>
          <dt className="text-g-meta text-g-ink-3">{term}</dt>
          <dd className="mt-0.5 g-num text-g-body text-g-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Screenshot({ item }: { item: FeedbackAdminItem }) {
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const [state, setState] = useState<{ forId: number; url?: string; loading?: boolean; error?: string } | null>(null);
  const current = state?.forId === item.id ? state : null;
  const open = async () => {
    setState({ forId: item.id, loading: true });
    try {
      const result = await adminGet(`/api/admin/feedback/${item.id}/screenshot`, feedbackAdminScreenshotResultSchema, fetchToken, "We could not open that screenshot.");
      setState({ forId: item.id, url: result.url });
    } catch (error) {
      setState({ forId: item.id, error: error instanceof Error ? error.message : "We could not open that screenshot." });
    }
  };
  if (!item.screenshot) return <p className="mt-2 text-g-meta text-g-ink-2">No screenshot attached.</p>;
  return (
    <div className="mt-2">
      <p className="text-g-meta text-g-ink-2">{`${item.screenshot.mimeType} · ${formatByteSize(item.screenshot.byteSize)}`}</p>
      {current?.url ? (
        <img src={current.url} alt={`Screenshot attached to ${item.publicRef}`} className="mt-3 max-h-[420px] w-auto max-w-full border border-g-hairline" />
      ) : (
        <GoalButton variant="outline" size="sm" className="mt-3" busy={current?.loading} busyLabel="Loading screenshot…" onClick={() => void open()}>View screenshot</GoalButton>
      )}
      {current?.error ? <p role="alert" className="mt-2 text-g-meta text-g-crimson">{current.error}</p> : null}
    </div>
  );
}

function Detail({ item }: { item: FeedbackAdminItem }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <GoalStatus status={STATUS_TONE[item.status]} label={STATUS_LABEL[item.status]} />
        <span className="text-g-meta text-g-ink-3">{`${typeLabel(item.feedbackType)} · received ${stamp(item.createdAt)}`}</span>
      </div>
      <h2 className="mt-2 text-g-heading text-g-ink">{item.publicRef}</h2>
      <h3 className="mt-6 text-g-label text-g-ink-2">Description</h3>
      <p className="mt-1 whitespace-pre-wrap text-g-body text-g-ink">{item.description}</p>
      {item.stepsToReproduce ? (
        <>
          <h3 className="mt-4 text-g-label text-g-ink-2">Steps to Reproduce</h3>
          <p className="mt-1 whitespace-pre-wrap text-g-body text-g-ink">{item.stepsToReproduce}</p>
        </>
      ) : null}
      <h3 className="mt-4 text-g-label text-g-ink-2">Contact</h3>
      <p data-testid="feedback-contact" className="mt-1 text-g-body text-g-ink">
        {item.contact.kind === "verified_account"
          ? <GoalVerifiedMark as="span">{contactText(item.contact)}</GoalVerifiedMark>
          : contactText(item.contact)}
      </p>
      <h3 className="mt-4 text-g-label text-g-ink-2">Page diagnostics</h3>
      <Diagnostics item={item} />
      <h3 className="mt-4 text-g-label text-g-ink-2">Screenshot</h3>
      <Screenshot item={item} />
      {item.reviewedAt ? <p className="mt-4 text-g-meta text-g-ink-3">{`Last reviewed ${stamp(item.reviewedAt)}`}</p> : null}
    </div>
  );
}

export function GoalAdminFeedback({ feedbackEnabled = GIVE_FEEDBACK_ENABLED }: { feedbackEnabled?: boolean } = {}) {
  useGoalPageTitle("adminFeedback");
  const { isSignedIn, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const [typeFilter, setTypeFilter] = useState<FeedbackType | "all">("all");
  const [statusFilter, setStatusFilter] = useState<FeedbackStatus | "all">("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [nextStatus, setNextStatus] = useState<FeedbackStatus>("new");
  const [note, setNote] = useState("");
  const [writeId, setWriteId] = useState(() => makeRequestId());
  const [saved, setSaved] = useState("");
  const live = feedbackEnabled && isSignedIn;

  const session = useQuery({
    queryKey: ["admin", "feedback", "session"], enabled: live, retry: false,
    queryFn: () => ackSession(fetchToken), staleTime: 5 * 60_000,
  });
  const list = useInfiniteQuery({
    queryKey: ["admin", "feedback-list", typeFilter, statusFilter], enabled: live && session.isSuccess, retry: false,
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => loadPage(pageParam, typeFilter, statusFilter, fetchToken),
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap(page => page.items) ?? [];
  const current = items.find(item => item.id === selectedId) ?? items[0] ?? null;

  const save = useMutation({
    mutationFn: (input: { id: number; clientRequestId: string; status: FeedbackStatus; adminNote: string | null }) =>
      writeStatus(input.id, input.clientRequestId, input.status, input.adminNote, fetchToken),
    onSuccess: result => {
      setSaved(`Saved as ${STATUS_LABEL[result.status]}.`);
      void queryClient.invalidateQueries({ queryKey: ["admin", "feedback-list"] });
    },
  });

  const selectItem = (item: FeedbackAdminItem) => {
    setSelectedId(item.id);
    setNextStatus(item.status);
    setNote(item.adminNote ?? "");
    setWriteId(makeRequestId());
    setSaved("");
    save.reset();
  };
  const editNote = (value: string) => {
    setNote(value);
    setWriteId(makeRequestId());
    setSaved("");
    save.reset();
  };
  const editStatus = (value: FeedbackStatus) => {
    setNextStatus(value);
    setWriteId(makeRequestId());
    setSaved("");
    save.reset();
  };

  if (!feedbackEnabled) {
    return (
      <AdminGoalFrame screen="admin-feedback-off" current="/admin/feedback">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={BODY} />
        <GoalEmptyState title="Give Feedback is turned off." body="Feedback is not open yet, so there is nothing to read or triage here." />
      </AdminGoalFrame>
    );
  }

  if (!isSignedIn) {
    return (
      <AdminGoalFrame screen="admin-feedback-sign-in" current="/admin/feedback">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Sign in with an administrator account. Feedback is never shown to other accounts." />
        <GoalNextStep>
          <SignInButton>
            <GoalButton variant="primary" className="mt-3" onClick={() => openSignIn()}>Sign in</GoalButton>
          </SignInButton>
        </GoalNextStep>
      </AdminGoalFrame>
    );
  }

  const accessDenied = session.error instanceof AdminAccessError || list.error instanceof AdminAccessError;
  if (accessDenied) {
    return (
      <AdminGoalFrame screen="admin-feedback-forbidden" current="/admin/feedback">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Feedback stays hidden without administrator access." />
        <section role="alert" className={`${CARD} p-5`}>
          <p className="text-g-label text-g-ink">{ADMIN_ACCESS_MESSAGE}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Sign in with the designated administrator account.</p>
        </section>
      </AdminGoalFrame>
    );
  }

  const loading = session.isPending || (session.isSuccess && list.isPending);
  const error = list.error ?? session.error;
  const noteTrimmed = note.trim();

  const submit = () => {
    if (!current || save.isPending) return;
    save.mutate({ id: current.id, clientRequestId: writeId, status: nextStatus, adminNote: noteTrimmed ? noteTrimmed : null });
  };

  return (
    <AdminGoalFrame screen="admin-feedback" current="/admin/feedback">
      <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={BODY} />
      {loading ? <GoalSkeletonRows density="queue" count={4} className="px-0" /> : null}
      {!loading && error ? (
        <GoalErrorState className={`${CARD} mb-6`} title={error.message} body="Nothing is shown as clear while feedback failed to load." retry={{ label: "Try again", onClick: () => { if (session.isError) void session.refetch(); void list.refetch(); } }} />
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <GoalEmptyState className={CARD} title="No feedback in this filter yet." body="Try another type or status filter." />
      ) : null}
      {current ? (
        <>
          <GoalNextStep reason={`Update ${current.publicRef}: choose its status, add an optional note, then save.`}>
            <div className="mt-3 grid gap-3">
              <label htmlFor="feedback-status" className="block text-g-label text-g-ink">
                Status
                <select id="feedback-status" value={nextStatus} onChange={event => editStatus(event.target.value as FeedbackStatus)} className="mt-2 block h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink">
                  {STATUS_FILTERS.filter(([id]) => id !== "all").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <label htmlFor="feedback-note" className="block text-g-label text-g-ink">
                Triage note (optional)
                <textarea id="feedback-note" value={note} maxLength={1000} onChange={event => editNote(event.target.value)} placeholder="What did you decide about this feedback?" className="mt-2 block min-h-24 w-full rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body text-g-ink" />
              </label>
              {save.error ? <p role="alert" className="text-g-meta text-g-crimson">{save.error.message}</p> : null}
              {saved ? <p role="status" className="text-g-meta text-g-ink-2">{saved}</p> : null}
              <div className="flex flex-wrap items-center gap-3">
                <GoalButton variant="primary" busy={save.isPending} busyLabel="Saving…" disabledReason={note.length > 1000 ? "Keep the note to 1,000 characters." : undefined} onClick={submit}>Save status</GoalButton>
                <span className="text-g-meta text-g-ink-3">{`Current status: ${STATUS_LABEL[current.status]}`}</span>
              </div>
            </div>
          </GoalNextStep>
          <div className="mt-6 grid gap-6 gdesk:grid-cols-[340px_minmax(0,1fr)]">
            <section aria-label="Feedback list" className={`min-w-0 ${CARD}`}>
              <div role="group" aria-label="Feedback type" className="flex flex-wrap gap-3 g-focus-inside border-b border-g-hairline p-3">
                {TYPE_FILTERS.map(([id, label]) => (
                  <GoalFilterChip key={id} label={label} pressed={typeFilter === id} onPressedChange={() => setTypeFilter(id)} />
                ))}
              </div>
              <div role="group" aria-label="Feedback status" className="flex flex-wrap gap-3 g-focus-inside border-b border-g-hairline p-3">
                {STATUS_FILTERS.map(([id, label]) => (
                  <GoalFilterChip key={id} label={label} pressed={statusFilter === id} onPressedChange={() => setStatusFilter(id)} />
                ))}
              </div>
              <ul>
                {items.map(item => (
                  <li key={item.id} className="border-b border-g-hairline last:border-b-0">
                    <button type="button" aria-current={current.id === item.id ? true : undefined} aria-label={`${item.publicRef} · ${typeLabel(item.feedbackType)}`}
                      onClick={() => selectItem(item)} className={cn("block w-full px-4 py-3 text-left", current.id === item.id ? "bg-g-surface-hover" : "hover:bg-g-surface-hover")}>
                      <span className="flex items-center justify-between gap-2">
                        <GoalStatus status={STATUS_TONE[item.status]} label={STATUS_LABEL[item.status]} />
                        <span className="text-g-meta text-g-ink-3">{item.publicRef}</span>
                      </span>
                      <span className="mt-1 block text-g-label text-g-ink">{typeLabel(item.feedbackType)}</span>
                      <span className="block truncate text-g-meta text-g-ink-2">{`${item.description.slice(0, 60).trim()}${item.description.length > 60 ? "…" : ""}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {list.hasNextPage ? (
                <div className="border-t border-g-hairline p-3">
                  <GoalButton variant="outline" size="sm" busy={list.isFetchingNextPage} busyLabel="Loading…" onClick={() => void list.fetchNextPage()}>Load more feedback</GoalButton>
                </div>
              ) : null}
            </section>
            <section aria-live="polite" className={`min-w-0 ${CARD} p-5 gdesk:p-6`}>
              {current ? <Detail key={current.id} item={current} /> : <p className="text-g-meta text-g-ink-2">No feedback selected.</p>}
            </section>
          </div>
        </>
      ) : null}
    </AdminGoalFrame>
  );
}

export default function GoalAdminFeedbackPage() {
  return <GoalAdminFeedback />;
}
