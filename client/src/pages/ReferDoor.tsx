import { useEffect, useState } from "react";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { GoalBreadcrumbs } from "@/pages/goal/policy/GoalPolicyPage";
import { PolicyCheck } from "@/components/refer/PolicyCheck";
import { ReferDoorBand } from "@/components/refer/ReferDoorBand";
import { RequestArt } from "@/components/refer/RequestArt";
import { ReferralRequestCard } from "@/components/refer/ReferralRequestCard";
import { applySeo } from "@/lib/seo";
import { referDoorSignInReturnTo, referrerSignInHref } from "@/lib/referrerSignIn";
import { publicRoute } from "@shared/publicRoutes";
import { REFER_DOOR, REFER_DOOR_ROUTE, type ReferDoorAnswer } from "@shared/referDoorContent";
import { referDoorArrival } from "@shared/referDoorArrival";

/**
 * The referrer's door (/refer, REFER-door, D-508 (2), D-511).
 *
 * An employee's fears come before their work email does: what reaches me, what
 * am I agreeing to, and does my company allow it? The page answers the first two
 * with a picture to press and asks the third out loud, because some employers do
 * not allow it and theirs is the rule that wins (docs/TRUST.md).
 *
 * Fetch-free by construction: it renders inside GoalStaticFrame, which has no
 * useAuth, no useQuery and no router state, so the door cannot reach a session
 * or an API before the person has chosen anything. Title, description and
 * canonical come from @shared/publicRoutes, so the head, the sitemap and this
 * page cannot disagree, and the whole body is prerendered for people and agents
 * that never run the bundle (D-443).
 */
export const GOAL_PAGE = { goalLine: REFER_DOOR.goalLine } as const;

export function ReferDoor() {
  // REFER-door-arrival (owner, 22 Dec 2026): the email link names the company and the role, so the door can
  // show the shape of the request with no call at all. No company in the link means the page is exactly what
  // it is today, with no request card. The prerender has no window, so a page served to a person who never
  // runs the bundle renders the default door.
  const [arrival] = useState(() => (typeof window === "undefined" ? null : referDoorArrival(window.location.search)));
  // REFER-door-arrival-return (D-1269): the header Sign in carries the same destination as the door's
  // other links; the prerender has no window and keeps the default.
  const [signInHref] = useState(() => referrerSignInHref(typeof window === "undefined" ? "/referrer-setup" : referDoorSignInReturnTo(window.location.search)));
  // REFER-policy-no-signin (D-1131): the door owns the policy answer so the frame can drop its header
  // Sign in link while No is chosen; PolicyCheck keeps the guidance, live announcement and telemetry.
  // REFER-arrival-card-no-signin (D-3500000): the arrival card follows the same answer and drops its
  // Accept and Pass sign-in links while No is chosen.
  const [answer, setAnswer] = useState<ReferDoorAnswer | null>(null);
  useEffect(() => {
    const route = publicRoute(REFER_DOOR_ROUTE);
    if (!route) return;
    applySeo({ title: route.title, fullTitle: route.seoTitle, description: route.description, path: route.route });
  }, []);

  return (
    <GoalStaticFrame signInHref={signInHref} hideSignIn={answer === "no"}>
      <div data-skipwait-screen={REFER_DOOR_ROUTE} data-testid="refer-door">
        <GoalBreadcrumbs path={REFER_DOOR_ROUTE} />
        {/* D-553 desk lead is longer than the old goal line; heading size on phones keeps the
            policy question and the commit on the first screen (D-508, mobile-v2 capture). */}
        <h1 className="text-balance text-g-heading text-g-ink gdesk:text-g-display">
          {arrival ? `A candidate asked for a referral at ${arrival.company}.` : (
            /* Two visual lines; one sentence, so the h1's text is the goal line exactly. */
            REFER_DOOR.headingLines.map((line, index) => (
              <span key={line} className="block">
                {index === 0 ? `${line} ` : line}
              </span>
            ))
          )}
        </h1>
        {arrival ? <p className="mt-4 max-w-[60ch] text-g-lead text-g-ink-2">{REFER_DOOR.arrival.lead}</p> : null}
        <div className="mt-7 max-gdesk:mt-[max(0px,calc(1.75rem-var(--sw-consent-height,0px)))] grid gap-8 gdesk:grid-cols-2 gdesk:items-start gdesk:gap-10">
          <PolicyCheck answer={answer} onAnswer={setAnswer} />
          {arrival ? (
            <div className="max-gdesk:order-first">
              <ReferralRequestCard arrival={arrival} hideActions={answer === "no"} />
              <p className="mt-4 text-g-meta text-g-ink-2">
                {REFER_DOOR.fears.employerSees} {REFER_DOOR.fears.seekersNeverSee}
              </p>
            </div>
          ) : <RequestArt />}
        </div>
        <ReferDoorBand />
      </div>
    </GoalStaticFrame>
  );
}

export default ReferDoor;
