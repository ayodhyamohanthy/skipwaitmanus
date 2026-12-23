// WALL-referrer-link (D-568 (3)(c), (4)): the public page `/w/<token>` listing one referrer's open posts.
// Read-only, public JSON from GET /api/wall/referrer-link/public/:token; shows "a verified employee at
// <Company>" unless the referrer chose a first name, never a count, seeker or outcome. A revoked or
// unknown token says so plainly; every ask opens that post's own ask link (D-022/D-517).
import { Link, useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { GoalAppShell, GoalButton, GoalJobTitleLink, GoalSkeletonRows } from "@/components/goal";
import { wallJobAskHref } from "@shared/wallJobMarker";
import { wallReferrerLinkPublicSchema, type WallReferrerLinkPublic } from "@shared/wallReferrerLink";

const UNAVAILABLE = "This link isn't available. The referrer may have revoked it, or the link was mistyped.";

function askHref(post: WallReferrerLinkPublic["posts"][number]): string {
  return post.targetRoleUrl ? wallJobAskHref(post.id, post.targetRoleUrl) : `/ask?post=${post.id}`;
}

export default function GoalWallReferrerLinkPublic() {
  const [, params] = useRoute("/w/:token");
  const token = params?.token ?? "";
  const query = useQuery({
    queryKey: ["wall-referrer-link", "public", token] as const,
    enabled: token.length > 0,
    retry: 1,
    queryFn: async (): Promise<WallReferrerLinkPublic | null> => {
      const response = await fetch(`/api/wall/referrer-link/public/${encodeURIComponent(token)}`, { credentials: "omit" });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(UNAVAILABLE);
      const parsed = wallReferrerLinkPublicSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new Error(UNAVAILABLE);
      return parsed.data;
    },
  });

  let body;
  if (query.isPending) {
    body = <div role="status" aria-label="Loading this referrals page"><GoalSkeletonRows density="queue" count={3} /></div>;
  } else if (query.isError || !query.data) {
    body = <div role="alert" className="mt-6 text-g-body text-g-ink-2">
      <p>{UNAVAILABLE}</p>
      <Link href="/wall" className="mt-2 inline-flex min-h-11 items-center text-g-ink underline underline-offset-[3px]">See referrals offered across companies</Link>
    </div>;
  } else {
    const data = query.data;
    const who = data.poster.kind === "first_name"
      ? <>{data.poster.firstName}, a verified employee at <strong className="text-g-ink">{data.companyName}</strong></>
      : <>a verified employee at <strong className="text-g-ink">{data.companyName}</strong></>;
    body = <>
      <h1 className="mt-1 text-g-display text-g-ink">Referrals offered by {who}</h1>
      <p className="mt-3 text-g-body text-g-ink-2">These roles are open now. Each request goes privately to this employee, who decides each one.</p>
      {data.posts.length === 0
        ? <p role="status" className="mt-6 text-g-body text-g-ink-2">No open roles right now.</p>
        : <ul aria-label="Open roles" className="mt-6 divide-y divide-g-hairline border-t border-g-hairline">
          {data.posts.map(post => <li key={post.id} className="flex flex-col gap-2 py-4 gdesk:flex-row gdesk:items-center gdesk:justify-between">
            <div className="min-w-0">
              <h2 className="break-words text-g-label text-g-ink"><GoalJobTitleLink title={post.roleTitle} companyName={data.companyName} applyUrl={post.targetRoleUrl ?? undefined} /></h2>
              <p className="mt-1 text-g-meta text-g-ink-3">{data.companyName}{post.location ? ` · ${post.location}` : ""}{post.hasRules ? " · answers the poster's rules before sending" : ""}</p>
            </div>
            <Link href={askHref(post)} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-g-control bg-g-ink px-4 text-g-label text-g-surface">Ask for a referral</Link>
          </li>)}
        </ul>}
      <p className="mt-6 text-g-meta text-g-ink-3">This does not bypass the employer’s application process or guarantee a referral. <Link href="/wall" className="min-h-11 items-center text-g-ink-2 underline underline-offset-[3px]">See more referrals</Link></p>
    </>;
  }

  return <GoalAppShell active="find" pageTitle="Referrals offered">
    <div data-skipwait-screen="wall-referrer-link" className="mx-auto max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
      {body}
    </div>
  </GoalAppShell>;
}
