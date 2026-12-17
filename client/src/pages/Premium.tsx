import React, { lazy, Suspense } from "react";
import { useAuth } from "@/_core/auth";
import { AppShell } from "@/components/AppShell";

const GoalPremium = lazy(() => import("./goal/premium/GoalPremium"));

export default function Premium() {
  return <Suspense fallback={null}><GoalPremium /></Suspense>;
}

/** The browser route owns authentication; the public entry remains safe to prerender. */
export function PremiumRoute() {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && isSignedIn ? <AppShell><Premium /></AppShell> : <Premium />;
}
