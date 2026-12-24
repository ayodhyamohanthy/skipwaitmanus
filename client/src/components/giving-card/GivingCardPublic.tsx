// GIVING-card (D-557): public/read-only card fetch used on the referrer's own link, the public
// profile and beside the referrer's name for a seeker. A non-opted-in referrer (404) renders nothing
// so they are never shown or compared (D-557); loading is silent and an outage stays retryable.
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { givingCardPublicResponseSchema, type GivingCard as GivingCardData } from "@shared/givingCard";
import { GivingCard } from "./GivingCard";

export type GivingCardPublicSource =
  | { kind: "link"; linkCode: string }
  | { kind: "vanity"; companySlug: string; vanityAlias: string }
  | { kind: "handle"; handle: string }
  | { kind: "request"; requestId: number };

export function givingCardSourcePath(source: GivingCardPublicSource): string {
  if (source.kind === "link") return `/api/giving-card/link/${encodeURIComponent(source.linkCode)}`;
  if (source.kind === "vanity") return `/api/giving-card/vanity/${encodeURIComponent(source.companySlug)}/${encodeURIComponent(source.vanityAlias)}`;
  if (source.kind === "handle") return `/api/giving-card/profile/${encodeURIComponent(source.handle)}`;
  return `/api/giving-card/request/${source.requestId}`;
}

export function GivingCardPublic({ source, authenticated = false, className }: {
  source: GivingCardPublicSource;
  authenticated?: boolean;
  className?: string;
}) {
  const { getToken } = useAuth();
  const [card, setCard] = useState<GivingCardData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "hidden" | "error">("loading");
  const apiPath = givingCardSourcePath(source);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const token = authenticated ? await getToken() : null;
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const response = await fetch(apiPath, { credentials: "include", cache: "no-store", headers });
      if (response.status === 404) { setCard(null); setState("hidden"); return; }
      const payload = await readApiJson<Record<string, unknown>>(response, "The giving record is unavailable.");
      if (!response.ok) throw new Error("The giving record is unavailable.");
      const parsed = givingCardPublicResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error("The giving record is unavailable.");
      setCard(parsed.data.card); setState("ready");
    } catch {
      setCard(null); setState("error");
    }
  }, [apiPath, authenticated, getToken]);

  useEffect(() => { void load(); }, [load]);

  if (state === "hidden" || state === "loading") return null;
  if (state === "error" || !card) {
    return (
      <p role="status" className={className ? className : "mt-1 text-g-meta text-g-ink-3"}>
        The giving record is unavailable. <GoalButton size="xs" flush variant="ghost" onClick={() => { void load(); }}>Try again</GoalButton>
      </p>
    );
  }
  return <GivingCard card={card} showPrivacyLine className={className} />;
}

/** Beside the referrer's name in the seeker's accepted conversation. */
export function GivingCardBesideName({ requestId, className }: { requestId: number; className?: string }) {
  return <GivingCardPublic source={{ kind: "request", requestId }} authenticated className={className ?? "mt-2"} />;
}
