// PERF-phone-budget-2500 (issue 2239): split out of PwaStatus so the installed-app badge reads
// (referrer access, inbox rows) load only when the badge is mounted, not in the entry bundle.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { fetchCompanyAccess } from "@/components/referrer-home/referrerData";
import { fetchAskingRows, fetchReferringRows } from "@/components/inbox/inboxThreads";
import { isInstalledApp } from "./installSupport";
import { inboxUnreadCount, updateAppBadge } from "@/lib/appBadge";

/** Mounted only behind MOBILE_INSTALL_PROMPT; ordinary browser visits make no badge reads. */
export function InstalledAppBadge() {
  const { isSignedIn, userId, getToken } = useAuth();
  const token = usePersistFn(getToken);
  const installed = isInstalledApp();
  const supported = "setAppBadge" in navigator;
  const active = installed && supported && isSignedIn;
  const access = useQuery({ queryKey: ["referrer-access", userId], queryFn: () => fetchCompanyAccess(token), enabled: active, retry: 1 });
  const asking = useQuery({ queryKey: ["inbox", "asking", userId], queryFn: () => fetchAskingRows(token), enabled: active, retry: 1, refetchInterval: 60_000 });
  const referring = useQuery({ queryKey: ["inbox", "referring", userId], queryFn: () => fetchReferringRows(token), enabled: active && access.data?.verified === true && !access.data.codeRequired, retry: 1, refetchInterval: 60_000 });
  useEffect(() => {
    if (!installed || !supported) return;
    if (!isSignedIn) { void updateAppBadge(null); return; }
    // A failed read is unknown, never a fabricated zero or a stale cross-account badge.
    if (access.isError || asking.isError || referring.isError || !access.data || !asking.data) return;
    if (access.data.verified && (access.data.codeRequired || !referring.data)) return;
    void updateAppBadge(inboxUnreadCount(asking.data, access.data.verified ? referring.data?.fresh ?? [] : [], access.data.verified ? referring.data?.completed ?? [] : []));
  }, [installed, supported, isSignedIn, userId, access.data, access.isError, asking.data, asking.isError, referring.data, referring.isError]);
  useEffect(() => () => { if (installed && supported) void updateAppBadge(null); }, [installed, supported, userId]);
  return null;
}
