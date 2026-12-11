import { lazy, Suspense } from "react";

const GoalAdminCatalogSync = lazy(() => import("./goal/admin-money/GoalAdminCatalogSync"));

export default function AdminCatalogSync() {
  return <Suspense fallback={null}><GoalAdminCatalogSync /></Suspense>;
}
