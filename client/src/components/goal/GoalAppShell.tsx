// The app frame for a page that is only ever reachable signed in (D-048 phase 3). It keeps its name and
// props for every caller, and delegates to GoalFrame, which draws the chrome, the page's one <main> and the
// signed-in slots. The data GoalShell refuses to fetch (account, referrer verdict, credits) lives in
// GoalAppChrome, one level down, so this file stays a name.
import type { ReactNode } from "react";
import { GoalFrame } from "./GoalFrame";
import type { GoalNavId } from "./nav";

export function GoalAppShell({ active, pageTitle, drawer, referrerSurface = active === "queue", children }: { active: GoalNavId; pageTitle: string; drawer?: ReactNode; referrerSurface?: boolean; children: ReactNode }) {
  return (
    <GoalFrame chrome="app" active={active} pageTitle={pageTitle} drawer={drawer} referrerSurface={referrerSurface}>
      {children}
    </GoalFrame>
  );
}
