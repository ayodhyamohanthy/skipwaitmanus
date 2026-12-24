import { skipToken, useQuery } from "@tanstack/react-query";
import { jobsCoverageReportSchema, type JobsCoverageReport } from "@shared/jobsCoverage";
import { useAuth } from "@/_core/auth";
import { ADMIN_ACCESS_MESSAGE, ADMIN_NETWORK_ERROR, AdminAccessError, adminRequest } from "@/components/admin/adminApi";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";

const LOAD_FAILED = "We couldn’t load jobs coverage. Try again in a minute.";

type CoverageView = (
  | { state: "ready"; report: JobsCoverageReport }
  | { state: "loading" | "offline" | "error"; message: string }
) & { recheck?: () => void };

export function useJobsCoverage(): CoverageView {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const online = useOnlineStatus();
  const account = isLoaded && isSignedIn && online && userId ? userId : null;
  const query = useQuery({
    queryKey: ["admin", "jobs-coverage", account],
    queryFn: account ? ({ signal }) => adminRequest("/api/admin/jobs-coverage", jobsCoverageReportSchema, async () => {
      const token = await getToken();
      // The account may have changed while the sign-in provider was responding.
      signal.throwIfAborted();
      return token;
    }, LOAD_FAILED) : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

  if (!isLoaded || (isSignedIn && !userId)) return { state: "loading", message: "Checking administrator access…" };
  if (!isSignedIn) return { state: "error", message: ADMIN_ACCESS_MESSAGE };
  if (!online || query.isPaused) return { state: "offline", message: "You’re offline. Reconnect to check jobs coverage." };

  const recheck = () => { if (account) void query.refetch({ cancelRefetch: false }); };
  // A background recheck can retain the previous result, including after a denial.
  if (query.isFetching || query.isPending || query.isPlaceholderData) {
    return { state: "loading", message: "Loading jobs coverage…", recheck };
  }
  if (query.isError) {
    const message = query.error instanceof AdminAccessError ? ADMIN_ACCESS_MESSAGE
      : query.error.message === ADMIN_NETWORK_ERROR ? ADMIN_NETWORK_ERROR : LOAD_FAILED;
    return { state: "error", message, recheck };
  }
  return { state: "ready", report: query.data, recheck };
}
