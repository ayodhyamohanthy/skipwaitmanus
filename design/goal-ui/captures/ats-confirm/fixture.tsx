// Source-level fixture only: no App/main bootstrap, analytics init or live identity.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { AuthProvider } from "@/_core/auth";
import { AtsProofBadge } from "@/components/requests/AtsProofBadge";
import { setSmokeState } from "@/contexts/smokeRuntime";
import { trpc } from "@/lib/trpc";
import "@/index.css";

const params = new URLSearchParams(window.location.search);
const viewer = params.get("viewer") === "referrer" ? "referrer" : "seeker";
const requestId = Number(params.get("requestId") ?? "42");

setSmokeState({
  active: true,
  identity: {
    id: 1,
    role: viewer === "seeker" ? "seeker" : "referrer",
    email: `${viewer}@example.invalid`,
    company: "Fixture",
  },
});
const queryClient = new QueryClient();
const trpcClient = trpc.createClient({ links: [httpBatchLink({ url: "/api/trpc", transformer: superjson })] });
const root = document.getElementById("root");
if (!root) throw new Error("Synthetic fixture root is missing");

createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <AuthProvider>
        <main className="g-scope min-h-screen bg-g-surface px-4 py-5 font-g-sans text-g-body text-g-ink">
          <aside className="mx-auto max-w-3xl border-b border-g-hairline pb-3 text-g-meta text-g-ink-2">
            Synthetic UI fixture — not signed-in live or provider proof
          </aside>
          <article className="mx-auto mt-4 max-w-3xl rounded-g-card border border-g-hairline bg-g-surface p-4">
            <h1 className="text-g-title font-g-sans font-semibold text-g-ink">Senior Product Designer at Acme</h1>
            <p className="mt-1 text-g-meta text-g-ink-2">Conversation with {viewer === "seeker" ? "the referrer" : "the seeker"}</p>
            <p className="mt-3 text-g-body text-g-ink">Your referrer marked this referral as submitted.</p>
            <AtsProofBadge requestId={requestId} viewer={viewer} reported />
          </article>
        </main>
      </AuthProvider>
    </trpc.Provider>
  </QueryClientProvider>,
);
