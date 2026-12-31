// COMPANY-reply-signal (D-556): the company page's own reply signal, banded and dated.
// Company-level only: never a per-referrer value, name, order or rank (D-176, D-454).
// It renders only a valid shown signal from 3 or more decisions in the last 90 days
// (D-086 floor). Loading, insufficient, malformed, failing and offline reads render
// nothing, and the page's next step never waits on it (D-086, D-087: no filler).
import { useQuery } from "@tanstack/react-query";
import { useInViewOnce } from "@/lib/useInViewOnce";
import { formatDay } from "@/lib/displayPrefs";
import {
  COMPANY_REPLY_SIGNAL_COPY as copy,
  COMPANY_REPLY_SIGNAL_ENABLED,
  companyReplySignalResponseSchema,
  type CompanyReplySignal as ReplySignal,
} from "@shared/companyReplySignal";

export const companyReplySignalPath = (slug: string): string => `/api/companies/${encodeURIComponent(slug)}/reply-signal`;

/** Any refusal, offline error or malformed answer means "render nothing", never an error banner. */
export async function fetchCompanyReplySignal(slug: string, signal?: AbortSignal): Promise<ReplySignal | null> {
  try {
    const response = await fetch(companyReplySignalPath(slug), { credentials: "same-origin", signal });
    if (!response.ok) return null;
    const parsed = companyReplySignalResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.signal : null;
  } catch {
    return null;
  }
}

export function CompanyReplySignal({ slug }: { slug: string }) {
  // PERF-below-fold-reads (owner, 28 Dec 2026): this line sits below the jobs list, so its read waits until the reader
  // is near it. The sentinel is an empty div: it renders nothing, so it cannot move the page either way.
  const [sentinel, inView] = useInViewOnce<HTMLDivElement>();
  const query = useQuery({
    queryKey: ["company-reply-signal", slug] as const,
    queryFn: ({ signal }) => fetchCompanyReplySignal(slug, signal),
    enabled: inView && COMPANY_REPLY_SIGNAL_ENABLED && Boolean(slug),
    staleTime: 60_000,
    retry: false,
  });
  if (!inView) return <div ref={sentinel} aria-hidden="true" />;
  return <CompanyReplySignalView data={query.data} />;
}

/** The banded sentence, the decision count and the UTC date; never a referrer, name or rank. */
export function CompanyReplySignalView({ data }: { data: ReplySignal | null | undefined }) {
  if (!data || data.state !== "shown") return null;
  const asOf = formatDay(`${data.asOf}T00:00:00.000Z`, { year: true }, { dateFormat: "dmy", timeZone: "UTC" }) ?? data.asOf;
  return (
    <section data-testid="company-reply-signal" aria-label="Company reply signal" className="mt-10 border-t border-g-hairline pt-6">
      <p className="text-pretty text-g-label text-g-ink">{data.band === "longer" ? copy.longer : copy.within(data.band)}</p>
      <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{copy.basis(data.decisions)}</p>
      <p className="mt-1 text-pretty font-g-mono text-g-meta text-g-ink-3">{copy.source(asOf)}</p>
    </section>
  );
}
