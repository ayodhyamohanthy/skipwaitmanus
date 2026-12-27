// SHELL-by-state (owner ruling, 27 Dec 2026): /plans is a public page. Signed out it draws the one public
// frame with Pricing and Plans in its header; signed in it draws the app frame, so a member managing a plan
// keeps their navigation. Before this it was always the app frame, so a signed-out visitor priced a plan
// from inside an app they had not signed in to.
import { PLAN_FAMILY_V2_CLIENT } from "@/lib/planFamilyFlag";
import { StateShell } from "@/components/nav/StateShell";
import Plans from "./Plans";
import PlansV2 from "./PlansV2Connected";

export default function PlansRoute() {
  return (
    <StateShell current="/plans" width="wide" pageTitle="Plans">
      {PLAN_FAMILY_V2_CLIENT ? <PlansV2 /> : <Plans />}
    </StateShell>
  );
}
