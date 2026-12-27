// PERF-phone-budget-2500-next: the app already lazy-loads this route; importing GoalInbox statically here
// keeps the Suspense fallback (chunk loading.test pins it) without a second lazy boundary that commits the
// fallback and only then resolves the page chunk, which cost the inbox an extra render round on a slow phone.
import { Suspense } from "react";
import { GoalInboxChunkLoading } from "./goal/inbox/GoalInboxChunkLoading";
import GoalInbox from "./goal/inbox/GoalInbox";

export default function UnifiedInbox() {
  return <Suspense fallback={<GoalInboxChunkLoading />}><GoalInbox /></Suspense>;
}
