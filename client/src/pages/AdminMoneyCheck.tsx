import { lazy, Suspense } from "react";

const GoalAdminMoneyCheck = lazy(() => import("./goal/admin-money/GoalAdminMoneyCheck"));

export default function AdminMoneyCheck() {
  return <Suspense fallback={null}><GoalAdminMoneyCheck /></Suspense>;
}
