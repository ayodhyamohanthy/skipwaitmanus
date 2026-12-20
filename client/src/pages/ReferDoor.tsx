import { useEffect } from "react";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { GoalBreadcrumbs } from "@/pages/goal/policy/GoalPolicyPage";
import { PolicyCheck } from "@/components/refer/PolicyCheck";
import { ReferDoorBand } from "@/components/refer/ReferDoorBand";
import { RequestArt } from "@/components/refer/RequestArt";
import { applySeo } from "@/lib/seo";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { publicRoute } from "@shared/publicRoutes";
import { REFER_DOOR, REFER_DOOR_ROUTE } from "@shared/referDoorContent";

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
  useEffect(() => {
    const route = publicRoute(REFER_DOOR_ROUTE);
    if (!route) return;
    applySeo({ title: route.title, fullTitle: route.seoTitle, description: route.description, path: route.route });
  }, []);

  return (
    <GoalStaticFrame signInHref={referrerSignInHref()}>
      <div data-skipwait-screen={REFER_DOOR_ROUTE} data-testid="refer-door">
        <GoalBreadcrumbs path={REFER_DOOR_ROUTE} />
        {/* D-553 desk lead is longer than the old goal line; heading size on phones keeps the
            policy question and the commit on the first screen (D-508, mobile-v2 capture). */}
        <h1 className="text-g-heading text-g-ink gdesk:text-g-display">
          {/* Two visual lines; one sentence, so the h1's text is the goal line exactly. */}
          {REFER_DOOR.headingLines.map((line, index) => (
            <span key={line} className="block">
              {index === 0 ? `${line} ` : line}
            </span>
          ))}
        </h1>
        <div className="mt-7 grid gap-8 gdesk:grid-cols-2 gdesk:items-start gdesk:gap-10">
          <PolicyCheck />
          <RequestArt />
        </div>
        <ReferDoorBand />
      </div>
    </GoalStaticFrame>
  );
}

export default ReferDoor;
