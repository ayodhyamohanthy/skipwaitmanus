// DRIVE-ui (D-177, D-476, D-477): referrer drive composer at /drives/new.
// A signed-in verified employee publishes a 30-day public drive with 1–10 roles and an explicit
// publish attestation. The server owns identity, company domain, provenance check and the opaque
// slug; this form sends only the strict create contract, shows plain errors, and never offers
// money, bonuses, ranks or a guaranteed referral. The route renders only while
// REFERRAL_DRIVES_ENABLED is on (App.tsx).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import {
  GoalButton,
  GoalErrorState,
  GoalField,
  GoalFieldError,
  GoalNextStep,
  GoalSkeletonRows,
  GoalTextInput,
} from "@/components/goal";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { referDoorHref } from "@/lib/referrerSignIn";
import { applySeo } from "@/lib/seo";
import {
  REFERRAL_DRIVE_MAX_ROLES,
  publicReferralDriveSchema,
  referralDriveCreateSchema,
  type PublicReferralDrive,
  type ReferralDriveProvenance,
} from "@shared/referralDrives";
import { WORK_EMAIL_CODE_REQUIRED_ERROR } from "@shared/referrerStepUp";

/** The page's one h1 in the referrer's words. */
export const GOAL_PAGE = { goalLine: "Share the roles your team is hiring for." } as const;

export const DRIVE_CREATE_API_PATH = "/api/drives";

const TITLE_LIMIT = 180;
const SUMMARY_LIMIT = 2000;

type RoleDraft = { key: number; title: string; provenance: ReferralDriveProvenance; roleUrl: string };

function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Only reached in an ancient browser without crypto.randomUUID; still a version-4 RFC UUID for the idempotency guard.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const value = Math.floor(Math.random() * 16);
    return (char === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}

function serverError(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("error" in body)) return null;
  const message = (body as { error?: unknown }).error;
  return typeof message === "string" && message.trim() ? message.trim().slice(0, 300) : null;
}

type PublishError = { message: string; verifyLink?: boolean };

/** Server drive refusals are fixed machine codes; every known one gets plain copy (D-153). */
const DRIVE_ERROR_COPY: ReadonlyMap<string, string> = new Map([
  ["verify_work_email", "Verify your work email before publishing a drive."],
  ["work_email_code_required", WORK_EMAIL_CODE_REQUIRED_ERROR],
  ["rate_limited", "Too many tries. Wait a minute and try again."],
  ["invalid_input", "Check the drive details and try again."],
  ["operation_conflict", "This drive was already published. Reload the page to see it."],
  ["temporarily_unavailable", "We couldn't publish this drive. Try again."],
  ["sign_in_required", "Sign in and verify your work email to publish a drive."],
]);
const MACHINE_CODE = /^[a-z][a-z0-9_]*$/;

function driveErrorCode(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as { error?: unknown; code?: unknown };
  for (const value of [record.error, record.code]) {
    if (typeof value === "string" && DRIVE_ERROR_COPY.has(value.trim())) return value.trim();
  }
  return null;
}

function plainDriveError(body: unknown, fallback: string): PublishError {
  const code = driveErrorCode(body);
  if (code) {
    return {
      message: DRIVE_ERROR_COPY.get(code) ?? fallback,
      ...(code === "verify_work_email" ? { verifyLink: true } : {}),
    };
  }
  const raw = serverError(body);
  // An existing plain sentence stays as written; an unknown machine code never reaches the screen.
  if (raw && !MACHINE_CODE.test(raw)) return { message: raw };
  return { message: fallback };
}

function emptyRole(key: number): RoleDraft {
  return { key, title: "", provenance: "career_portal_confirmed", roleUrl: "" };
}

export default function GoalCreateDrive() {
  const { isLoaded, isSignedIn } = useAuth();
  const access = useReferrerAccess();
  const [title, setTitle] = useState("");
  const [teamSummary, setTeamSummary] = useState("");
  const [roles, setRoles] = useState<RoleDraft[]>(() => [emptyRole(1)]);
  const [nextKey, setNextKey] = useState(2);
  const [attested, setAttested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<PublishError | null>(null);
  const [result, setResult] = useState<PublicReferralDrive | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // The retry of a lost response sends the same operation key, so a double tap never creates two drives.
  const idempotencyKey = useRef<string>(newUuid());

  useEffect(() => {
    applySeo({
      title: "Share a referral drive",
      description: "Publish a 30-day referral drive for the roles your team is hiring for. You confirm you are a verified employee; the server resolves your company.",
      path: "/drives/new",
    });
  }, []);

  const updateRole = (key: number, patch: Partial<RoleDraft>) => {
    setRoles(current => current.map(role => (role.key === key ? { ...role, ...patch } : role)));
  };
  const addRole = () => {
    if (roles.length >= REFERRAL_DRIVE_MAX_ROLES) return;
    setRoles(current => [...current, emptyRole(nextKey)]);
    setNextKey(key => key + 1);
  };
  const removeRole = (key: number) => {
    setRoles(current => (current.length <= 1 ? current : current.filter(role => role.key !== key)));
  };

  const publish = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!title.trim()) return setError({ message: "Add a title for this drive." });
    if (!teamSummary.trim()) return setError({ message: "Add a short summary of the team." });
    if (roles.some(role => !role.title.trim())) return setError({ message: "Add a title for every role." });
    if (!attested) return setError({ message: "Confirm you are a verified employee and these roles are real." });
    const payload = {
      title: title.trim(),
      teamSummary: teamSummary.trim(),
      roles: roles.map(role => role.provenance === "career_portal_confirmed"
        ? { title: role.title.trim(), provenance: role.provenance, roleUrl: role.roleUrl.trim() }
        : { title: role.title.trim(), provenance: role.provenance, roleUrl: role.roleUrl.trim() ? role.roleUrl.trim() : null }),
      publishAttestation: attested,
      idempotencyKey: idempotencyKey.current,
    };
    const parsed = referralDriveCreateSchema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const roleIndex = issue?.path[0] === "roles" && typeof issue.path[1] === "number" ? issue.path[1] : null;
      return setError({ message: roleIndex !== null ? `Role ${roleIndex + 1}: ${issue?.message ?? "Check this role."}` : issue?.message ?? "Check the drive details." });
    }
    setSubmitting(true);
    try {
      let response: Response;
      try {
        response = await fetch(DRIVE_CREATE_API_PATH, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(parsed.data),
        });
      } catch {
        return setError({ message: "We couldn't reach SkipWait. Check your connection and try again." });
      }
      let body: unknown = null;
      try { body = await response.json(); } catch { /* handled below */ }
      if (!response.ok) {
        if (response.status === 401) return setError({ message: "Sign in and verify your work email to publish a drive." });
        const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
        if (isWorkEmailCodeRequired(response.status, record)) {
          notifyWorkEmailCodeRequired();
          return setError({ message: WORK_EMAIL_CODE_REQUIRED_ERROR });
        }
        return setError(plainDriveError(body, response.status === 403
          ? "Only a verified employee can publish a drive for their own company."
          : "We couldn't publish this drive. Try again."));
      }
      const created = publicReferralDriveSchema.safeParse(body);
      if (!created.success) return setError({ message: "The drive was saved, but we couldn't read its details. Reload this page and check your drive link." });
      setResult(created.data);
    } finally {
      setSubmitting(false);
    }
  };

  const copyLink = async () => {
    if (!result) return;
    const url = `${window.location.origin}/drive/${result.slug}`;
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  const pageClass = "g-scope mx-auto w-full max-w-xl pb-10";
  // DRIVE-create-consent-band: on a first-visit phone the pinned consent card sits over the gate's only
  // commit at 320x568, so the gate's phone spacing collapses by the published band (--sw-consent-height)
  // and the block pays the band as its scroll margin and bottom reserve; a stored choice (0px band)
  // leaves today's spacing exactly.
  const gateClass = "mx-4 my-5 gdesk:mx-5 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[var(--sw-consent-height,0px)] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>p]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>div]:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
  const commitClass = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
  const header = (
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7 max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]">
      <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-2 text-g-meta text-g-ink-2">A public page with 1–10 roles at your own company, open for 30 days. No payment, bonus or guaranteed referral is offered.</p>
    </header>
  );

  if (!isLoaded) {
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass} aria-busy="true">
        {header}
        <p role="status" className="px-4 pt-6 text-g-body text-g-ink-2 gdesk:px-5">Checking your sign-in — one moment.</p>
      </main>
    );
  }

  if (!isSignedIn || access.status === "signed-out") {
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass}>
        {header}
        <div className={gateClass}>
          <GoalNextStep reason="Verify your work email to publish roles for your own company. Colleagues can then co-host the drive.">
            <div className="mt-4"><GoalButton variant="primary" touch="large" asChild className={commitClass}><a href={referDoorHref("/drives/new")}>Verify your work email</a></GoalButton></div>
          </GoalNextStep>
        </div>
      </main>
    );
  }

  if (result) {
    const drivePath = `/drive/${result.slug}`;
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass}>
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="Your drive is live for 30 days. Share this link with colleagues and candidates; anyone can request a referral on a role.">
            <p className="mt-3 break-all text-g-label text-g-ink">{drivePath}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <GoalButton variant="primary" touch="large" asChild><Link href={drivePath}>Open your drive</Link></GoalButton>
              <GoalButton variant="ghost" onClick={() => { void copyLink(); }}>{copied ? "Link copied" : "Copy drive link"}</GoalButton>
            </div>
            {copyFailed ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Copy is unavailable in this browser. Select the drive link and copy it.</p> : null}
          </GoalNextStep>
        </div>
      </main>
    );
  }

  if (access.status === "checking") {
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass} aria-busy="true">
        {header}
        <div className="mx-4 mt-6 gdesk:mx-5"><GoalSkeletonRows density="ask" count={3} /></div>
      </main>
    );
  }

  if (access.status === "error") {
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass}>
        {header}
        <div className="mx-4 mt-6 gdesk:mx-5">
          <GoalErrorState
            title="We couldn’t check your work-email verification."
            body={access.error.message || "Check your connection and try again."}
            retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }}
          />
        </div>
      </main>
    );
  }

  if (access.status === "code_required") {
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass}>
        {header}
        <GoalWorkEmailStepUp access={access.access} />
      </main>
    );
  }

  if (access.status !== "verified") {
    return (
      <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass}>
        {header}
        <div className={gateClass}>
          <GoalNextStep reason="Verify your work email to publish roles for your own company. Colleagues can then co-host the drive.">
            <div className="mt-4"><GoalButton variant="primary" touch="large" asChild className={commitClass}><Link href={`/verify?returnTo=${encodeURIComponent("/drives/new")}`}>Verify your work email</Link></GoalButton></div>
          </GoalNextStep>
        </div>
      </main>
    );
  }

  return (
    <main data-skipwait-screen="create-drive" data-testid="goal-create-drive" className={pageClass}>
      {header}
      <div className="mx-4 my-5 gdesk:mx-5">
        <GoalNextStep reason="Add the roles, confirm they are real, and publish the drive link.">
          <form className="mt-4 grid gap-4" onSubmit={event => { void publish(event); }}>
            <GoalField label="Drive title" htmlFor="drive-title">
              <GoalTextInput id="drive-title" value={title} maxLength={TITLE_LIMIT} onChange={event => setTitle(event.target.value)} placeholder="Backend roles on our payments team" />
            </GoalField>
            <GoalField label="Team summary" htmlFor="drive-summary" help="What the team does and what kind of people fit. Plain text only.">
              <textarea id="drive-summary" value={teamSummary} maxLength={SUMMARY_LIMIT} rows={4} onChange={event => setTeamSummary(event.target.value)} className="min-h-24 w-full resize-y rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:shadow-g-focus focus:outline-none" placeholder="We build the ledger and reconciliation services behind our payments." />
            </GoalField>
            <fieldset className="grid gap-4 border-0 p-0">
              <legend className="text-g-label text-g-ink">Roles ({roles.length} of {REFERRAL_DRIVE_MAX_ROLES})</legend>
              {roles.map((role, index) => (
                <div key={role.key} className="grid gap-3 border border-g-hairline p-3" data-testid={`drive-role-draft-${index + 1}`}>
                  <GoalField label={`Role ${index + 1} title`} htmlFor={`drive-role-title-${role.key}`}>
                    <GoalTextInput id={`drive-role-title-${role.key}`} value={role.title} maxLength={180} onChange={event => updateRole(role.key, { title: event.target.value })} placeholder="Senior Backend Engineer" />
                  </GoalField>
                  <GoalField label={`Role ${index + 1} source`} htmlFor={`drive-role-source-${role.key}`}>
                    <select id={`drive-role-source-${role.key}`} value={role.provenance} onChange={event => updateRole(role.key, { provenance: event.target.value as ReferralDriveProvenance })} className="h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12">
                      <option value="career_portal_confirmed">Career page</option>
                      <option value="employee_shared">Shared by an employee</option>
                    </select>
                  </GoalField>
                  <GoalField label={`Role ${index + 1} link`} htmlFor={`drive-role-url-${role.key}`} help={role.provenance === "career_portal_confirmed" ? "Required for a Career page role: the public HTTPS job link on your company's careers site." : "Optional for a Shared by an employee role."}>
                    <GoalTextInput id={`drive-role-url-${role.key}`} type="url" inputMode="url" value={role.roleUrl} maxLength={2048} onChange={event => updateRole(role.key, { roleUrl: event.target.value })} placeholder="https://careers.example.com/jobs/123" />
                  </GoalField>
                  {roles.length > 1 ? (
                    <div><GoalButton variant="ghost" size="sm" onClick={() => removeRole(role.key)}>Remove role {index + 1}</GoalButton></div>
                  ) : null}
                </div>
              ))}
              {roles.length < REFERRAL_DRIVE_MAX_ROLES ? (
                <div><GoalButton variant="outline" size="sm" onClick={addRole}>Add a role</GoalButton></div>
              ) : null}
            </fieldset>
            <label className="flex items-start gap-3 text-g-label text-g-ink">
              <input type="checkbox" checked={attested} onChange={event => setAttested(event.target.checked)} className="mt-1 size-4 shrink-0 accent-g-ink" />
              <span>I am a verified employee at this company and these roles are real. I understand the drive is public for 30 days and SkipWait never promises a referral.</span>
            </label>
            {error ? (
              <GoalFieldError role="alert">
                {error.verifyLink
                  ? <><Link href={`/verify?returnTo=${encodeURIComponent("/drives/new")}`} className="underline underline-offset-[3px]">Verify your work email</Link> before publishing a drive.</>
                  : error.message}
              </GoalFieldError>
            ) : null}
            <div>
              <GoalButton type="submit" variant="primary" touch="large" busy={submitting} busyLabel="Publishing…">Publish drive</GoalButton>
            </div>
          </form>
        </GoalNextStep>
      </div>
    </main>
  );
}
