import { lazy, Suspense } from "react";

const GoalAdminSkippie = lazy(() => import("./goal/admin-ops/GoalAdminSkippie"));

export default function AdminSkippie() {
  return <Suspense fallback={null}><GoalAdminSkippie /></Suspense>;
}
