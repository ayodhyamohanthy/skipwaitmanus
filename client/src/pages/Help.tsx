import { lazy, Suspense } from "react";
import { StateShell } from "@/components/nav/StateShell";

const GoalHelp = lazy(() => import("./goal/support/GoalHelp"));

// SHELL-by-state (owner ruling, 27 Dec 2026): a help page is public. Signed out it sits on the one public
// frame, which carries Pricing and Plans; signed in it keeps the app frame.
export default function Help() {
  return (
    <StateShell current="/help" width="reading" pageTitle="Help">
      <Suspense fallback={null}><GoalHelp /></Suspense>
    </StateShell>
  );
}
