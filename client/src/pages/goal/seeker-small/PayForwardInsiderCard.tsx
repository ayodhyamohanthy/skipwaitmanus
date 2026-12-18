// PAYFORWARD-ui-release (D-476): the Hired -> Verified Insider Pay-It-Forward
// card on /landed. It reads the signed-in seeker's own durable eligibility
// (GET /api/account/pay-forward-insider) and shows the verification invitation
// plus a milestone the seeker may copy. It performs no write, sends no email,
// promises no outcome and never posts the milestone. Dark until its release
// row flips PAY_FORWARD_INSIDER_ENABLED: off renders nothing and fetches nothing.
import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import {
  PAY_FORWARD_INSIDER_ENABLED, PAY_FORWARD_INSIDER_PATH,
  payForwardInsiderResponseSchema, payForwardMilestoneText,
  type PayForwardInsiderResponse,
} from "@shared/payForwardInsider";

export const PAY_FORWARD_LOAD_ERROR = "We could not load your insider card. Try again.";
const COPY_DONE = "Copied. Paste it wherever you like.";
const COPY_FAILED = "Your browser did not allow copying. Select the milestone text and copy it.";
const STATUS_CLASS = "mt-4 border-t border-g-hairline pt-4";

const validRequestId = (value: number): number | null =>
  Number.isInteger(value) && value > 0 && value <= 2_147_483_647 ? value : null;

const cleanCompany = (value: string | null | undefined): string =>
  (value ?? "").replace(/\s+/g, " ").trim();

export type PayForwardInsiderCardProps = {
  requestId: number;
  companyName?: string | null;
};

function PayForwardInsiderCardInner({ requestId: rawRequestId, companyName }: PayForwardInsiderCardProps) {
  const headingId = useId();
  const { isSignedIn, userId, getToken } = useAuth();
  const online = useOnlineStatus();
  const [copyStatus, setCopyStatus] = useState<"" | "copied" | "failed">("");
  const requestId = validRequestId(rawRequestId);

  const query = useQuery({
    queryKey: ["pay-forward-insider", userId ?? "session", requestId ?? 0],
    enabled: isSignedIn && online && requestId !== null,
    retry: false, staleTime: 5 * 60_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<PayForwardInsiderResponse> => {
      if (requestId === null) return { eligible: false };
      const token = await getToken();
      const response = await fetch(`${PAY_FORWARD_INSIDER_PATH}?requestId=${requestId}`, {
        credentials: "include", cache: "no-store", signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      // Off (404) or signed out (401) is not an error and shows nothing.
      if (response.status === 404 || response.status === 401) return { eligible: false };
      const payload = await readApiJson<Record<string, unknown>>(response, PAY_FORWARD_LOAD_ERROR);
      const parsed = payForwardInsiderResponseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new Error(PAY_FORWARD_LOAD_ERROR);
      return parsed.data;
    },
  });

  if (!isSignedIn || requestId === null) return null;

  const data = query.data;
  if (!online && !data) {
    return <div data-testid="pay-forward-insider-status" className={STATUS_CLASS}>
      <p className="text-g-meta text-g-ink-2">You’re offline. Connect to see your insider card.</p>
    </div>;
  }
  if (online && query.isPending) {
    return <div data-testid="pay-forward-insider-status" role="status" aria-busy="true" className={STATUS_CLASS}>
      <p className="text-g-meta text-g-ink-2">Checking your insider card…</p>
      <GoalSkeletonRows density="company" count={2} className="mt-3 px-0" />
    </div>;
  }
  if (online && query.isError) {
    return <div data-testid="pay-forward-insider-status" className={STATUS_CLASS}>
      <p role="alert" className="text-g-meta text-g-ink">{PAY_FORWARD_LOAD_ERROR}</p>
      <GoalButton variant="outline" size="sm" className="mt-3" onClick={() => { void query.refetch(); }}>Try again</GoalButton>
    </div>;
  }
  if (!data?.eligible) return null;

  const company = cleanCompany(companyName);
  const milestone = payForwardMilestoneText(company);
  const title = company ? `Become a Verified Insider at ${company}` : "Become a Verified Insider at Your New Company";

  async function copyMilestone() {
    setCopyStatus("");
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") { setCopyStatus("failed"); return; }
    try {
      await clipboard.writeText(milestone);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  return <section data-testid="pay-forward-insider-card" aria-labelledby={headingId} className={STATUS_CLASS}>
    {!online ? <p className="mb-2 text-g-meta text-g-ink-2">You’re offline. Showing the insider card you last loaded.</p> : null}
    <h3 id={headingId} className="text-g-heading text-g-ink">{title}</h3>
    <p className="mt-2 text-g-meta text-g-ink-2">
      Verify your new work email with a one-time code. Once verified, people who want a referral{company ? ` at ${company}` : ""} can
      send you a referral request — and you decide each one yourself. Passing is always private and okay.
    </p>
    <p className="mt-1 text-g-meta text-g-ink-3">
      A work-email code confirms control of an email address at your company. It does not promise a referral or an outcome.
    </p>
    <div className="mt-4 rounded-g-tile border border-g-hairline p-4">
      <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Your milestone</p>
      <p className="mt-2 text-g-label text-g-ink">{milestone}</p>
      <p className="mt-2 text-g-meta text-g-ink-3">Copy it only if you want to share it. SkipWait never posts it for you.</p>
      <div className="mt-3">
        <GoalButton variant="outline" size="sm" onClick={() => { void copyMilestone(); }}>Copy milestone</GoalButton>
      </div>
      <p role="status" className="mt-2 text-g-meta text-g-ink-2">
        {copyStatus === "copied" ? COPY_DONE : copyStatus === "failed" ? COPY_FAILED : ""}
      </p>
    </div>
  </section>;
}

export default function PayForwardInsiderCard(props: PayForwardInsiderCardProps) {
  return PAY_FORWARD_INSIDER_ENABLED ? <PayForwardInsiderCardInner {...props} /> : null;
}
