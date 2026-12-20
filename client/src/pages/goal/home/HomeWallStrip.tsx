// WALL-front (D-568 (3)(d), D-569): the homepage strip shows the newest real
// employee-shared posts only when at least one exists, and nothing at all when
// none does (D-086/D-087). The prerendered landing carries no strip and no
// fetch: the read starts after first paint (idle callback, or the next tick),
// so the landing's first paint stays fetch-free (D-088/D-508). A failed or
// malformed answer shows nothing and never blocks the landing.
import { useEffect, useState } from "react";
import { fetchWallOpportunitiesForHome, type WallOpportunity } from "@/components/wall-front/wallFront";

const MAX_STRIP_POSTS = 3;

export function HomeWallStrip() {
  const [posts, setPosts] = useState<WallOpportunity[]>([]);
  useEffect(() => {
    let alive = true;
    let idleId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      void fetchWallOpportunitiesForHome().then(rows => {
        if (alive && rows.length > 0) setPosts(rows.slice(0, MAX_STRIP_POSTS));
      });
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof w.requestIdleCallback === "function" && typeof w.cancelIdleCallback === "function") {
      idleId = w.requestIdleCallback(run, { timeout: 1500 });
    } else {
      timer = setTimeout(run, 0);
    }
    return () => {
      alive = false;
      if (idleId !== undefined) w.cancelIdleCallback?.(idleId);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);
  if (typeof window === "undefined" || posts.length === 0) return null;
  return (
    <section aria-labelledby="home-wall-heading" data-testid="home-wall-strip" className="border-b border-g-hairline bg-white">
      <div className="mx-auto max-w-[1120px] px-5 py-10 gdesk:px-8 gdesk:py-14">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="max-w-[620px]">
            <h2 id="home-wall-heading" className="text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] text-g-ink gdesk:text-[36px]">Referrals offered by verified employees</h2>
            <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">A verified employee at these companies offers to refer for these roles. Open one to see its rules and request a referral.</p>
          </div>
          <a href="/wall" className="inline-flex min-h-11 items-center text-g-label font-semibold text-g-ink underline underline-offset-[4px]">See all referrals offered</a>
        </div>
        <ul aria-label="Newest referrals offered" className="mt-6 grid gap-2 gdesk:grid-cols-3">
          {posts.map(post => (
            <li key={post.id}>
              <a href={`/wall?opening=${post.id}`} className="block h-full rounded-g-tile border border-g-hairline bg-g-surface px-4 py-3 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover">
                <span className="block truncate text-g-label text-g-ink">{post.roleTitle}</span>
                <span className="mt-1 block truncate text-g-meta text-g-ink-3">{post.companyDomain}{post.location ? ` · ${post.location}` : ""}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
