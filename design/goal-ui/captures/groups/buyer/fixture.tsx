// Source-level fixture only: no App/main bootstrap, analytics init or live identity. Fictional
// buyer and recipients; every API response is intercepted by capture.mjs.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { AuthProvider } from "@/_core/auth";
import { setSmokeState } from "@/contexts/smokeRuntime";
import { trpc } from "@/lib/trpc";
import GoalGroups from "@/pages/goal/groups/buyer/GoalGroups";
import "@/index.css";

const params = new URLSearchParams(window.location.search);
if (params.get("signedOut") !== "1") {
  setSmokeState({ active: true, identity: { id: 12, role: "seeker", email: "buyer@example.invalid", company: "Fixture" } });
}
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const trpcClient = trpc.createClient({ links: [httpBatchLink({ url: "/api/trpc", transformer: superjson })] });
const root = document.getElementById("root");
if (!root) throw new Error("Synthetic fixture root is missing");

createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <AuthProvider>
        <GoalGroups />
      </AuthProvider>
    </trpc.Provider>
  </QueryClientProvider>,
);
