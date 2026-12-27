// SHELL-who-signed-in (D-493): one quiet welcome line on the first landing of a new
// session, once per sign-in (best effort per tab, see lib/signedInWelcome). It is not
// a button: no second black commit joins the next-step block (D-150).
import { useEffect, useRef, useState } from "react";
import { useAuth, useUser } from "@/_core/auth";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { markSignedInWelcomeShown, shouldShowSignedInWelcome } from "@/lib/signedInWelcome";
import { displayNameOf, roleSwitchFor, signedInRoleOf } from "./SignedInAs";

/** "Welcome, Priya. You're signed in as a job seeker." (no name: start at "You're signed in…"). */
export function signedInWelcomeLine(name: string, rolePhrase: string | null): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  const greeting = first ? `Welcome, ${first}. ` : "Welcome. ";
  return rolePhrase ? `${greeting}You're signed in as ${rolePhrase}.` : `${greeting}You're signed in.`;
}

export function SignedInWelcome({ access, currentPath }: { access: ReferrerAccessState; currentPath?: string }) {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { user } = useUser();
  // PERF-phone-budget-2500-next: this component only mounts once auth is loaded and signed in, so the
  // welcome decision can be made on the first render; deciding in an effect added a second full page
  // commit on every signed-in route just to show this line.
  const [visible, setVisible] = useState(() => isLoaded && isSignedIn && Boolean(userId) && shouldShowSignedInWelcome(userId));
  const [closed, setClosed] = useState(false);
  const decidedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !userId) {
      if (isLoaded && !isSignedIn) { decidedFor.current = null; setVisible(false); setClosed(false); }
      return;
    }
    // StrictMode re-runs this effect on mount; the same userId decides once only.
    if (decidedFor.current === userId) return;
    decidedFor.current = userId;
    setClosed(false);
    if (shouldShowSignedInWelcome(userId)) {
      markSignedInWelcomeShown(userId);
      setVisible(true);
    } else setVisible(false);
  }, [isLoaded, isSignedIn, userId]);

  if (!isLoaded || !isSignedIn || !visible || closed) return null;

  const path = currentPath ?? (typeof window !== "undefined" ? window.location.pathname : "");
  const name = displayNameOf(user);
  const role = signedInRoleOf(access);
  const switchLink = roleSwitchFor(Boolean(role?.twoRoles), path);

  return (
    <div
      data-testid="signed-in-welcome"
      className="g-scope mx-auto mb-4 flex w-full max-w-5xl items-start justify-between gap-3 rounded-g-tile border border-g-hairline bg-g-surface px-4 py-2.5 text-g-body text-g-ink-2"
    >
      <p className="min-w-0">
        {signedInWelcomeLine(name, role?.phrase ?? null)}
        {switchLink ? (
          <a
            href={switchLink.href}
            data-testid="welcome-role-switch"
            className="g-hit ml-2 font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink"
          >
            {switchLink.label}
          </a>
        ) : null}
      </p>
      <button
        type="button"
        aria-label="Dismiss welcome"
        onClick={() => setClosed(true)}
        className="g-hit -mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-g-control text-g-ink-3 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover hover:text-g-ink"
      >
        ×
      </button>
    </div>
  );
}
