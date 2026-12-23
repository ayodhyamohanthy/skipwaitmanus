// SHELL-who-signed-in (D-493): show who is signed in and their role beside the account
// avatar. The role comes only from the server's referrer verdict (useReferrerAccess):
// never from an email domain, a route or a guess. Name, email and role are self-only.
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { cn } from "@/lib/utils";

export type SignedInUser = {
  fullName?: string | null;
  primaryEmailAddress?: { emailAddress?: string | null } | null;
  emailAddresses?: ReadonlyArray<{ emailAddress?: string | null }> | null;
} | null | undefined;

/** The account's available email: primary first, else the first non-empty address; never a guessed address. */
export function accountEmailOf(user: SignedInUser): string | null {
  const primary = user?.primaryEmailAddress?.emailAddress?.trim();
  if (primary) return primary;
  for (const entry of user?.emailAddresses ?? []) {
    const value = entry?.emailAddress?.trim();
    if (value) return value;
  }
  return null;
}

/** The person's name, or their email's local part when there is no name. */
export function displayNameOf(user: SignedInUser): string {
  const full = user?.fullName?.trim();
  if (full) return full;
  const email = accountEmailOf(user);
  return email ? email.split("@")[0] ?? "" : "";
}

export function initialsOf(user: SignedInUser): string {
  const name = user?.fullName?.trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    const first = parts[0]?.[0] ?? "";
    const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
    return `${first}${last}`.toUpperCase();
  }
  return (accountEmailOf(user) ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
}

export type SignedInRole = { line: string; phrase: string; twoRoles: boolean };

/**
 * Role from server verdicts only (D-493): every account has seeker actions, so
 * "unverified" is "Job seeker"; "verified"/"code_required" is both roles at the
 * server's company. Checking or error gives no role (never a guess, D-153).
 */
export function signedInRoleOf(access: ReferrerAccessState): SignedInRole | null {
  if (access.status === "unverified") return { line: "Job seeker", phrase: "job seeker", twoRoles: false };
  if (access.status === "verified" || access.status === "code_required") {
    // Some existing fixtures mock only the verdict status; never crash or guess the company from it.
    const company = (access as { access?: { companyName?: string | null } }).access?.companyName?.trim() || "";
    return {
      line: company ? `Job seeker and referrer · ${company}` : "Job seeker and referrer",
      phrase: company ? `job seeker and referrer at ${company}` : "job seeker and referrer",
      twoRoles: true,
    };
  }
  return null;
}

export interface SignedInIdentity {
  name: string;
  role: string | null;
  accessibleName: string;
  twoRoles: boolean;
}

/** The sidebar identity block's data; null when the account has no name or local part. */
export function signedInIdentityOf(user: SignedInUser, access: ReferrerAccessState): SignedInIdentity | null {
  const name = displayNameOf(user);
  if (!name) return null;
  const role = signedInRoleOf(access);
  return {
    name,
    role: role?.line ?? null,
    accessibleName: role ? `Signed in as ${name}, ${role.phrase}` : `Signed in as ${name}`,
    twoRoles: Boolean(role?.twoRoles),
  };
}

const REFERRER_SURFACE = /^\/(queue(?:\/|$)|referrer(?:\/|-|$)|verify(?:\/|$)|post-opportunity(?:\/|$)|inbox(?:\/|$)|drives\/new(?:\/|$)|verified-history(?:\/|$))/;

export function isReferrerSurfacePath(path: string): boolean {
  return REFERRER_SURFACE.test(path);
}

export interface RoleSwitchLink {
  href: "/referrer-home" | "/explore";
  label: "Go to referring" | "Go to asking";
}

/** One switch link for a two-role person: whichever surface they are not on. */
export function roleSwitchFor(twoRoles: boolean, path: string): RoleSwitchLink | null {
  if (!twoRoles) return null;
  return isReferrerSurfacePath(path)
    ? { href: "/explore", label: "Go to asking" }
    : { href: "/referrer-home", label: "Go to referring" };
}

/** Desktop sidebar account slot: name (or email local part) and role line beside the avatar. */
export function SignedInAs({ name, role, accessibleName, className }: SignedInIdentity & { className?: string }) {
  return (
    <span role="group" aria-label={accessibleName} data-testid="signed-in-as" className={cn("flex min-w-0 flex-1 flex-col", className)}>
      <span className="truncate text-g-label text-g-ink" title={name}>{name}</span>
      {role ? <span className="truncate text-g-meta text-g-ink-3" title={role}>{role}</span> : null}
    </span>
  );
}
