import { GoalAppShell } from "@/components/goal";
import GoalConnectAssistant from "./GoalConnectAssistant";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

/** /connect-assistant is not wrapped in AppShell, so its goal route owns the shell. */
export default function GoalConnectAssistantRoute() {
  useGoalPageTitle("connectAssistant");
  return (
    <GoalAppShell active="find" pageTitle="Connect assistant">
      <GoalConnectAssistant />
    </GoalAppShell>
  );
}
