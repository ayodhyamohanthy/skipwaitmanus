// Source-level fixture only: no App/main bootstrap, analytics init or live identity.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { AuthProvider } from "@/_core/auth";
import { setSmokeState } from "@/contexts/smokeRuntime";
import { trpc } from "@/lib/trpc";
import GoalAdminPrivacyRequests from "@/pages/goal/admin-people/GoalAdminPrivacyRequests";
import "@/index.css";

setSmokeState({ active: true, identity: { id: 1, role: "admin", email: "admin@example.invalid", company: "Fixture" } });
const queryClient = new QueryClient();
const trpcClient = trpc.createClient({ links: [httpBatchLink({ url: "/api/trpc", transformer: superjson })] });
const root = document.getElementById("root");
if (!root) throw new Error("Synthetic fixture root is missing");

createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <AuthProvider>
        <aside className="g-scope border-b border-g-hairline bg-g-surface px-4 py-3 font-g-sans text-g-meta text-g-ink">
          Synthetic UI fixture — not signed-in live or provider proof
        </aside>
        <GoalAdminPrivacyRequests completionEnabled />
      </AuthProvider>
    </trpc.Provider>
  </QueryClientProvider>,
);
