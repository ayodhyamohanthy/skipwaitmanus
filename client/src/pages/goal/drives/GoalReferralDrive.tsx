// DRIVE-ui (D-177, D-476, D-477): public /drive/:driveSlug page.
// A verified employee shares 1–10 roles at their own company for 30 days. The page shows the
// company identity, honest role provenance ("Career page" vs "Shared by an employee"), one-tap
// Request referral per role, and the work-email Co-host CTA for teammates. Everything visible is
// parsed through the strict public drive schema: no email, poster identity or money field exists.
// The route renders only while REFERRAL_DRIVES_ENABLED is on (App.tsx); the page itself never
// changes the switch.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useRoute } from "wouter";
import {
  GoalButton,
  GoalEmptyState,
  GoalErrorState,
  GoalNextStep,
  GoalSkeletonRows,
  GoalVerifiedMark,
} from "@/components/goal";
import { saveAskPrefill } from "@/lib/askPrefill";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { applySeo } from "@/lib/seo";
import { companyIdentityOf } from "@shared/companies";
import {
  publicReferralDriveSchema,
  referralDriveSlugSchema,
  type PublicReferralDrive,
  type PublicReferralDriveRole,
} from "@shared/referralDrives";

/** The page's one h1 in the visiting seeker's words. */
export const GOAL_PAGE = { goalLine: "Get referred at a team that's hiring." } as const;

const LOAD_FAILED = "We couldn't load this drive. Try again.";
const UNAVAILABLE = "This drive is not available.";

export function referralDriveApiPath(slug: string): string {
  return `/api/referral-drives/${encodeURIComponent(slug)}`;
}

/** The drive link opens the real composer with the role's public HTTPS link, or the company door when no link exists. */
export function askHrefForRole(role: Pick<PublicReferralDriveRole, "roleUrl">): string | null {
  return role.roleUrl ? `/ask?${new URLSearchParams({ jobUrl: role.roleUrl }).toString()}` : null;
}

export function formatDriveDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** GET the public drive and parse the strict public allow-list; 404 is an honest missing state, never an empty drive. */
async function fetchPublicDrive(slug: string, signal?: AbortSignal): Promise<PublicReferralDrive | null> {
  let response: Response;
  try {
    response = await fetch(referralDriveApiPath(slug), { credentials: "same-origin", headers: { accept: "application/json" }, signal });
  } catch {
    throw new Error(LOAD_FAILED);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(LOAD_FAILED);
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new Error(LOAD_FAILED);
  }
  const parsed = publicReferralDriveSchema.safeParse(raw);
  if (!parsed.success) throw new Error(LOAD_FAILED);
  return parsed.data;
}

function roleProvenanceLabel(role: PublicReferralDriveRole): string {
  return role.provenance === "career_portal_confirmed" ? "Career page" : "Shared by an employee";
}

function RoleRequestAction({ drive, role, primary = false }: { drive: PublicReferralDrive; role: PublicReferralDriveRole; primary?: boolean }) {
  const [, navigate] = useLocation();
  const href = askHrefForRole(role);
  const label = primary ? "Request a referral" : "Request referral";
  if (href) {
    return (
      <GoalButton variant={primary ? "primary" : "outline"} size={primary ? "md" : "sm"} touch={primary ? "large" : "default"} asChild>
        <Link href={href} aria-label={primary ? undefined : `Request referral for ${role.title}`}>{label}</Link>
      </GoalButton>
    );
  }
  // An employee-shared role without a public link still resolves its company for an open request (D-363).
  const openCompanyRequest = () => {
    const identity = companyIdentityOf(drive);
    saveAskPrefill({ companySlug: null, targetRoleUrl: "", note: "", discoveredCompany: { name: identity.name, domain: drive.companyDomain } });
    navigate("/ask");
  };
  return (
    <GoalButton variant={primary ? "primary" : "outline"} size={primary ? "md" : "sm"} touch={primary ? "large" : "default"} aria-label={primary ? undefined : `Request referral for ${role.title}`} onClick={openCompanyRequest}>
      {label}
    </GoalButton>
  );
}

export default function GoalReferralDrive() {
  const [, params] = useRoute("/drive/:driveSlug");
  const slug = params?.driveSlug ?? "";
  const slugValid = referralDriveSlugSchema.safeParse(slug).success;
  const query = useQuery({
    queryKey: ["referral-drive", slug],
    queryFn: ({ signal }) => fetchPublicDrive(slug, signal),
    enabled: slugValid,
    retry: false,
    staleTime: 60_000,
  });
  const drive = query.data ?? null;
  const identity = drive ? companyIdentityOf(drive) : null;
  const companyName = identity?.name ?? "";

  useEffect(() => {
    applySeo({
      title: drive && identity ? `Referral drive at ${identity.name}` : "Referral drive",
      description: "Roles a verified employee is referring for at their own company. Request a referral privately; your name and resume stay hidden until one accepts.",
      path: `/drive/${slug}`,
    });
  }, [drive, identity, slug]);

  const pageClass = "g-scope mx-auto w-full max-w-xl pb-10";
  if (!slugValid) {
    return (
      <main data-skipwait-screen="referral-drive" data-testid="goal-referral-drive" className={pageClass}>
        <div className="mx-4 mt-6 gdesk:mx-5">
          <GoalEmptyState title="This drive link is not complete." body="Open the full link the employee shared." action={{ label: "Explore companies", href: "/explore" }} />
        </div>
      </main>
    );
  }
  if (query.isPending) {
    return (
      <main data-skipwait-screen="referral-drive" data-testid="goal-referral-drive" className={pageClass} aria-busy="true">
        <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
          <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        </header>
        <div className="mt-6"><GoalSkeletonRows density="company" count={3} /></div>
      </main>
    );
  }
  if (query.isError) {
    return (
      <main data-skipwait-screen="referral-drive" data-testid="goal-referral-drive" className={pageClass}>
        <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
          <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        </header>
        <div className="mx-4 mt-6 gdesk:mx-5"><GoalErrorState title={LOAD_FAILED} body="Nothing is lost; the link is still yours to retry." retry={{ label: "Try again", onClick: () => { void query.refetch(); } }} /></div>
      </main>
    );
  }
  if (!drive || !identity) {
    return (
      <main data-skipwait-screen="referral-drive" data-testid="goal-referral-drive" className={pageClass}>
        <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
          <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        </header>
        <div className="mx-4 mt-6 gdesk:mx-5">
          <GoalEmptyState title={UNAVAILABLE} body="It may have ended, or its employee unpublished it." action={{ label: "Explore companies", href: "/explore" }} />
        </div>
      </main>
    );
  }
  const ended = Date.parse(drive.expiresAt) <= Date.now();
  if (ended) {
    return (
      <main data-skipwait-screen="referral-drive" data-testid="goal-referral-drive" className={pageClass}>
        <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
          <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        </header>
        <div className="mx-4 mt-6 gdesk:mx-5">
          <GoalEmptyState title="This drive has ended." body={`${companyName}'s 30-day drive closed on ${formatDriveDate(drive.expiresAt)}.`} action={{ label: "Explore companies", href: "/explore" }} />
        </div>
      </main>
    );
  }
  const firstRole = drive.roles[0];
  const requestReason = `Pick a role and request a referral. A verified employee at ${companyName} decides; your name and resume stay private until one accepts.`;

  return (
    <main data-skipwait-screen="referral-drive" data-testid="goal-referral-drive" className={pageClass}>
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <p className="flex items-center gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="inline-flex size-6 items-center justify-center rounded-full border border-g-hairline text-g-meta text-g-ink">{identity.mark}</span>
          <span>{companyName}</span>
        </p>
        <h1 className="mt-2 text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <GoalVerifiedMark className="mt-2">{`Verified employee at ${companyName}`}</GoalVerifiedMark>
        <p className="mt-3 text-g-body text-g-ink">{drive.title}</p>
        <p className="mt-2 whitespace-pre-line text-g-body text-g-ink-2">{drive.teamSummary}</p>
        <p className="mt-2 text-g-meta text-g-ink-2">Open for referrals until {formatDriveDate(drive.expiresAt)} · 30-day drive</p>
      </header>

      <div className="mx-4 my-5 gdesk:mx-5">
        <GoalNextStep reason={requestReason}>
          <div className="mt-4"><RoleRequestAction drive={drive} role={firstRole} primary /></div>
        </GoalNextStep>
      </div>

      <section aria-labelledby="drive-roles-heading" className="px-4 gdesk:px-5">
        <h2 id="drive-roles-heading" className="text-g-heading text-g-ink">{drive.roles.length === 1 ? "1 open role" : `${drive.roles.length} open roles`}</h2>
        <ul aria-label="Roles on this drive" className="mt-2 list-none divide-y divide-g-hairline border-y border-g-hairline p-0">
          {drive.roles.map(role => (
            <li key={role.id} className="grid gap-2 py-4" data-testid={`drive-role-${role.position}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-g-label text-g-ink">{role.title}</h3>
                <span className="text-g-meta text-g-ink-2">{roleProvenanceLabel(role)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {role.roleUrl ? <a href={role.roleUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline underline-offset-[3px]">View role on the career page</a> : null}
                <RoleRequestAction drive={drive} role={role} />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-4 mt-6 gdesk:mx-5" aria-label="Co-host this drive">
        <a href={referrerSignInHref(`/drive/${drive.slug}`)} className="inline-flex min-h-11 items-center text-g-label text-g-ink underline underline-offset-[3px]">Co-host this drive (colleagues at {companyName})</a>
        <p className="mt-1 text-g-meta text-g-ink-3">Verify your {companyName} work email to co-host. The verified mark means a SkipWait employee verified their work email; it is not an employer endorsement.</p>
      </section>
    </main>
  );
}
