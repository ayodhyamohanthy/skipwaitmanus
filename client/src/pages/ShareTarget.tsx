// /share-target (MOBILE-device-native, D-435 (3)): the Android share target. When the
// installed app is picked in another app's share sheet, Android opens
// /share-target?title=&text=&url=. (/share is the seeker share hub.) A job link in the share goes to the request
// composer as its link (the same tab-scoped prefill a company door uses), and
// the seeker reviews, adds a resume and sends there; nothing is sent from here.
// With MOBILE_DEVICE_NATIVE off this route is the ordinary not-found page.
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { isValidTargetRoleUrl } from "@shared/referralUrl";
import { GoalButton, GoalNextStep } from "@/components/goal";
import { saveAskPrefill } from "@/lib/askPrefill";
import { deviceNativeEnabled, extractSharedJobLink } from "@/lib/deviceNative";
import GoalNotFound from "./goal/system/GoalNotFound";

export const GOAL_PAGE = { goalLine: "That share didn't include a job link." } as const;

export default function ShareTarget() {
  if (!deviceNativeEnabled()) return <GoalNotFound />;
  return <ShareTargetHandoff />;
}

function ShareTargetHandoff() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const link = useMemo(() => {
    const candidate = extractSharedJobLink(new URLSearchParams(search));
    return candidate && isValidTargetRoleUrl(candidate) ? candidate : null;
  }, [search]);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (!link) return;
    if (saveAskPrefill({ companySlug: null, targetRoleUrl: link, note: "" })) navigate("/ask", { replace: true });
    else setSaveFailed(true);
  }, [link, navigate]);

  if (link && !saveFailed) {
    return <main data-skipwait-screen="share-target" className="g-scope min-h-dvh bg-g-canvas px-5 py-10 font-g-sans text-g-ink"><p role="status" className="text-g-meta text-g-ink-2">Opening the request form…</p></main>;
  }

  return (
    <main data-skipwait-screen="share-target" data-goal-page="share-target" className="g-scope mx-auto flex min-h-dvh w-full max-w-[720px] flex-col justify-center bg-g-canvas px-5 py-10 font-g-sans text-g-ink">
      <h1 className="text-balance text-g-display text-g-ink">{saveFailed ? "Paste this link in the request form." : GOAL_PAGE.goalLine}</h1>
      {saveFailed && link ? (
        <p className="mt-3 break-all text-g-body text-g-ink-2">This browser blocked carrying it over. Your link: <span className="text-g-ink">{link}</span></p>
      ) : (
        <p className="mt-3 max-w-md text-pretty text-g-body text-g-ink-2">Share a job posting from LinkedIn, a careers site or your browser, or paste its link here.</p>
      )}
      <div className="mt-8 w-full max-w-sm">
        <GoalNextStep reason="Ask a verified employee at that company for a referral.">
          <div className="mt-3 grid gap-2">
            <GoalButton variant="primary" touch="large" asChild><Link href="/ask">Paste a job link</Link></GoalButton>
            <GoalButton variant="ghost" touch="large" asChild><Link href="/explore">Find a company</Link></GoalButton>
          </div>
        </GoalNextStep>
      </div>
    </main>
  );
}
