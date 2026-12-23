import { useCallback, useEffect, useRef, useState } from "react";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { GoalButton } from "@/components/goal/GoalButton";
import { SavePasswordSheet } from "@/components/goal/SavePasswordSheet";
import { usePasskeyAvailability, usePlatformPasskeySupport } from "@/components/goal/GoalPasskeySignIn";
import { PasskeyStep } from "@/components/goal/PasskeyStep";
import { PASSWORD_EVERYONE_ENABLED, SEEKER_PASSWORD_SAVE_PATH } from "@shared/emailSignIn";
import { trackSignupComplete } from "@/lib/journeyEvents";
import { rememberedSignInEmail } from "@/lib/rememberedSignInEmail";
import { canOfferPasswordSave } from "./passwordOfferPolicy";
import { consumePendingPostSignIn, hasSignInPromptThisVisit, isPasskeyOfferEligible } from "./passkeyOfferPolicy";
import {
  postSignInCompletionReturnTo, readPostSignInCompletion,
  type PostSignInCompletion, type PostSignInCompletionOptions, type PostSignInNavigate,
} from "./postSignInCompletion";

const credentialListSchema = z.object({
  credentials: z.array(z.object({
    id: z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/),
    deviceName: z.string().max(120).nullable(),
    createdAt: z.string().datetime({ offset: true }),
    lastUsedAt: z.string().datetime({ offset: true }).nullable(),
  }).strict()).refine(credentials => new Set(credentials.map(credential => credential.id)).size === credentials.length),
}).strict();
type CredentialList = z.infer<typeof credentialListSchema>;

/** Cookie identity is independent of SDK/Bearer state and of the presentation marker. */
async function readCookieCredentials(signal: AbortSignal): Promise<CredentialList> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort = () => controller.abort();
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch("/api/auth/passkey/list", {
          method: "GET", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Passkey eligibility could not be checked");
        return credentialListSchema.parse(await response.json());
      })(),
      new Promise<never>((_resolve, reject) => {
        abort = () => { controller.abort(); reject(new Error("Passkey eligibility check ended")); };
        timer = setTimeout(abort, 2_000);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
  } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
}

export interface PostSignInContinuation extends PostSignInCompletion {
  passwordOfferAllowed: boolean;
}
export interface GoalPostSignInCompletionProps extends Pick<PostSignInCompletionOptions, "origin" | "oneTapPay" | "visitStorage"> {
  search?: string;
  navigate?: PostSignInNavigate;
  onContinue?: (context: PostSignInContinuation) => void;
  passwordEveryoneEnabled?: boolean;
}
type Attempt = PostSignInCompletion & { offerable: boolean };
const assignDestination: PostSignInNavigate = target => window.location.assign(target);

/** Mount before the auth frame: this owns only optional setup, with one heading supplied by the step. */
export function GoalPostSignInCompletion({
  search = window.location.search, origin = window.location.origin, oneTapPay, visitStorage,
  navigate = assignDestination, onContinue, passwordEveryoneEnabled = PASSWORD_EVERYONE_ENABLED,
}: GoalPostSignInCompletionProps) {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [ready, setReady] = useState(false);
  const [done, setDone] = useState(false);
  const [sheetEmail, setSheetEmail] = useState<string | null>(null);
  const consumed = useRef(false);
  const finished = useRef(false);
  // Never reuse another instance's account-list proof, even in the same long-lived tab.
  const [queryClient] = useState(() => new QueryClient());

  useEffect(() => {
    if (consumed.current) return;
    consumed.current = true;
    const options = { origin, oneTapPay, visitStorage };
    const candidate = readPostSignInCompletion(search, options);
    // Consumption is a guarded effect, never a render/state initializer (including StrictMode).
    const pending = candidate ? consumePendingPostSignIn(visitStorage, Date.now(), candidate.visitNonce) : null;
    if (!candidate || !pending || pending.plane !== candidate.plane || pending.method !== candidate.method) {
      finished.current = true;
      navigate(postSignInCompletionReturnTo(search, options));
      return;
    }
    setAttempt({ ...candidate, offerable: candidate.plane === "seeker"
      && !hasSignInPromptThisVisit(visitStorage, candidate.visitNonce)
      && isPasskeyOfferEligible({ method: candidate.method, currentAccountCredentialIds: [] }, undefined, visitStorage) });
  }, [search, origin, oneTapPay, visitStorage, navigate]);

  const eligible = attempt?.plane === "seeker" && attempt.offerable;
  const supported = usePlatformPasskeySupport(eligible && !done);
  const availability = usePasskeyAvailability(eligible && supported === true && !done);
  const credentials = useQuery({
    queryKey: ["post-sign-in-passkeys", attempt?.visitNonce],
    enabled: eligible && supported === true && availability.enabled && !done,
    queryFn: ({ signal }) => readCookieCredentials(signal),
    retry: false, retryOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    staleTime: 0, gcTime: 0,
  }, queryClient);

  const finish = useCallback(() => {
    if (!attempt || finished.current) return;
    finished.current = true;
    if (attempt.plane === "seeker" && attempt.method === "social") trackSignupComplete("social");
    setDone(true);
    const context: PostSignInContinuation = {
      plane: attempt.plane, method: attempt.method, visitNonce: attempt.visitNonce, returnTo: attempt.returnTo,
      passwordOfferAllowed: !hasSignInPromptThisVisit(visitStorage, attempt.visitNonce),
    };
    if (onContinue) onContinue(context);
    else navigate(context.returnTo);
  }, [attempt, onContinue, navigate, visitStorage]);

  const offerPasswordSheet = useCallback((): boolean => {
    if (!attempt || !passwordEveryoneEnabled || attempt.method === "password") return false;
    if (sheetEmail) return true;
    const email = rememberedSignInEmail("seeker").trim().toLowerCase();
    if (!email || !canOfferPasswordSave(email, "seeker", Date.now())) return false;
    setSheetEmail(email);
    return true;
  }, [attempt, passwordEveryoneEnabled, sheetEmail]);

  useEffect(() => {
    if (!attempt || done || ready) return;
    if (!eligible) { if (!offerPasswordSheet()) finish(); return; }
    if (supported === false) { if (!offerPasswordSheet()) finish(); return; }
    if (supported !== true || availability.pending) return;
    if (!availability.enabled) { if (!offerPasswordSheet()) finish(); return; }
    if (credentials.isSuccess && !credentials.isFetching) {
      if (!hasSignInPromptThisVisit(visitStorage, attempt.visitNonce) && isPasskeyOfferEligible({
        method: attempt.method, currentAccountCredentialIds: credentials.data.credentials.map(credential => credential.id),
      }, undefined, visitStorage)) setReady(true);
      else if (!offerPasswordSheet()) finish();
    }
  }, [attempt, done, ready, eligible, supported, availability.pending, availability.enabled,
    credentials.isSuccess, credentials.isFetching, credentials.data, visitStorage, finish, offerPasswordSheet]);

  if (!attempt || done) return null;
  if (sheetEmail) return <SavePasswordSheet email={sheetEmail} plane="seeker" endpoint={SEEKER_PASSWORD_SAVE_PATH} onDone={() => finish()} />;
  if (ready) return <PasskeyStep plane="seeker" enabled visitNonce={attempt.visitNonce} visitStorage={visitStorage} onComplete={outcome => { if (outcome !== "saved" && offerPasswordSheet()) return; finish(); }} />;
  if (eligible && credentials.isError) return (
    <section className="g-scope mx-auto w-full min-w-0 max-w-md bg-g-surface p-4 font-g-sans text-g-ink gdesk:p-6">
      <h1 className="text-g-display text-balance">Set up faster sign-in</h1>
      <p role="alert" className="mt-3 text-g-body text-g-ink-2">We could not check your passkeys. You are still signed in. Try again or continue.</p>
      <div className="mt-6 grid gap-2">
        <GoalButton variant="outline" onClick={() => void credentials.refetch()}>Retry</GoalButton>
        <GoalButton variant="primary" onClick={finish}>Continue</GoalButton>
      </div>
    </section>
  );
  return eligible ? <p role="status" className="p-4 text-g-body text-g-ink-2">Checking passkey setup…</p> : null;
}
