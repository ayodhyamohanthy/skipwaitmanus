// PRIVACY-own-employer-guard (D-414 (3), D-415 (2)): a person never sends a referral request to their own current
// employer. One contract for the server refusal and the composer's refusal state.
import { z } from "zod";

export const OWN_EMPLOYER = "own_employer" as const;

/** The composer's way out of the refusal (packet: "Find another company"). */
export const OWN_EMPLOYER_ACTION = "Find another company";

/** The plain words shown to the seeker; nothing was created, reserved or spent. */
export function ownEmployerMessage(company: string): string {
  return `You work at ${company}. We don't send requests to your own employer, so colleagues never see you're looking. Nothing was used.`;
}

/** The 409 body the server answers with. */
export const ownEmployerRefusalSchema = z.object({
  code: z.literal(OWN_EMPLOYER),
  error: z.string().min(1),
  companyDomain: z.string().min(1),
  companyName: z.string().min(1),
}).strict();
export type OwnEmployerRefusal = z.infer<typeof ownEmployerRefusalSchema>;

/** The refusal, or null for any other answer. */
export function parseOwnEmployerRefusal(status: number, payload: unknown): OwnEmployerRefusal | null {
  if (status !== 409) return null;
  const parsed = ownEmployerRefusalSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

/** Lowercase, trimmed, no trailing dot, no leading "www.". Empty when the input has no usable domain. */
export function normalizeEmployerDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
}

/**
 * D-415 (2): the same employer when the domains are equal or one is a subdomain of the other
 * ("us.ibm.com" and "ibm.com"). Different registrable names never match ("hp.com" and "hpe.com").
 */
export function isSameEmployerDomain(workEmailDomain: string, companyDomain: string): boolean {
  const work = normalizeEmployerDomain(workEmailDomain);
  const company = normalizeEmployerDomain(companyDomain);
  if (!work.includes(".") || !company.includes(".")) return false;
  return work === company || work.endsWith(`.${company}`) || company.endsWith(`.${work}`);
}

/** One verified work email on one account of the person; a row without a verification date never counts. */
export type PersonWorkEmail = { readonly workEmailDomain: string | null; readonly workEmailVerifiedAt: Date | null };

/**
 * True when any verified work email of the person is at any of the company's domains (the request's company domain
 * plus every domain the company directory lists for it). An unverified work email never blocks.
 */
export function isOwnEmployer(workEmails: readonly PersonWorkEmail[], companyDomains: readonly string[]): boolean {
  return workEmails.some(({ workEmailDomain, workEmailVerifiedAt }) => {
    if (workEmailVerifiedAt === null || workEmailDomain === null) return false;
    return companyDomains.some(domain => isSameEmployerDomain(workEmailDomain, domain));
  });
}

// AUDIT-talent-own-employer (D-490 B6): an employer's talent search never shows, unlocks or contacts its own
// employees, and a seeker's hide list keeps chosen companies out. Pure predicates over plain facts so the
// server and its tests share one meaning.

const TALENT_LEGAL_SUFFIXES = new Set(["ltd", "limited", "pvt", "private", "inc", "llc", "gmbh", "corp", "corporation"]);

/** NFKD-folded, lowercase, punctuation-stripped company text with trailing legal suffixes dropped. Empty when no letters/digits remain. */
export function normalizeCompanyText(value: string): string {
  const words = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const kept = words.filter(word => !TALENT_LEGAL_SUFFIXES.has(word));
  return (kept.length ? kept : words).join(" ");
}

/** The company an approved employer account represents in talent discovery: its directory identity and/or its own names and domains. */
export type TalentEmployerIdentity = {
  readonly companyId: number | null;
  /** Normalised names the employer is known by (account name, directory name, domain labels). */
  readonly names: readonly string[];
  /** Verified-able company domains; a consumer mailbox domain never counts. */
  readonly domains: readonly string[];
};

/** What one login/profile of a seeker says about where they work (D-415 (2): every login of the canonical person). */
export type TalentWorkFacts = { readonly workEmailDomain: string | null; readonly workEmailVerifiedAt: Date | null; readonly company: string | null };

/** A company the seeker chose to hide from in talent discovery. */
export type TalentHideFacts = { readonly companyId: number | null; readonly companyName: string; readonly companyDomain: string | null };

const domainLike = (value: string) => !/\s/.test(value.trim()) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value.trim());

/** True when the company text names one of the employer's names or domains ("Acme Inc", "acme.com", "acme"). */
function companyTextMatchesEmployer(company: string, employer: TalentEmployerIdentity): boolean {
  const trimmed = company.trim();
  if (!trimmed) return false;
  if (domainLike(trimmed)) return employer.domains.some(domain => isSameEmployerDomain(trimmed, domain));
  const normalized = normalizeCompanyText(trimmed);
  return normalized.length > 0 && employer.names.includes(normalized);
}

/** True when one of the person's logins has a verified work email at the employer or states the employer as current company. */
export function isOwnEmployerForTalent(facts: readonly TalentWorkFacts[], employer: TalentEmployerIdentity): boolean {
  const verifiedEmails: PersonWorkEmail[] = facts.map(({ workEmailDomain, workEmailVerifiedAt }) => ({ workEmailDomain, workEmailVerifiedAt }));
  if (employer.domains.length && isOwnEmployer(verifiedEmails, employer.domains)) return true;
  return facts.some(fact => fact.company !== null && companyTextMatchesEmployer(fact.company, employer));
}

/** True when any hide entry names the employer (same directory company, a matching domain, or the same normalised name). */
export function isHiddenFromEmployer(hides: readonly TalentHideFacts[], employer: TalentEmployerIdentity): boolean {
  return hides.some(hide => {
    if (hide.companyId !== null && employer.companyId !== null && hide.companyId === employer.companyId) return true;
    if (hide.companyDomain !== null && employer.domains.length && employer.domains.some(domain => isSameEmployerDomain(hide.companyDomain as string, domain))) return true;
    const hideName = normalizeCompanyText(hide.companyName);
    return hideName.length > 0 && employer.names.includes(hideName);
  });
}

/** The normalised names and domains an employer account represents, from its account row and any directory company it owns. */
export function talentEmployerIdentityOf(account: { companyName: string; billingEmail: string }, directory: { companyId: number; name: string; domains: readonly string[] } | null): TalentEmployerIdentity {
  const billingDomain = normalizeEmployerDomain(account.billingEmail.split("@")[1] ?? "");
  const domains = new Set<string>();
  for (const domain of directory?.domains ?? []) {
    const normalized = normalizeEmployerDomain(domain);
    if (normalized.includes(".")) domains.add(normalized);
  }
  if (billingDomain.includes(".") && isCorporateDomainName(billingDomain)) domains.add(billingDomain);
  const namedDomain = normalizeEmployerDomain(account.companyName);
  if (domainLike(namedDomain) && isCorporateDomainName(namedDomain)) domains.add(namedDomain);
  const names = new Set<string>();
  for (const raw of [account.companyName, directory?.name ?? ""]) {
    const normalized = normalizeCompanyText(raw);
    if (normalized) names.add(normalized);
  }
  for (const domain of Array.from(domains)) {
    const label = normalizeCompanyText(domain.split(".")[0] ?? "");
    if (label) names.add(label);
  }
  return { companyId: directory ? directory.companyId : null, names: Array.from(names), domains: Array.from(domains) };
}

// The same consumer-mailbox rule as shared/const.ts's isCorporateEmailDomain, kept local so this module stays import-free
// from the client bundle's email rules; a mailbox domain can never prove or match an employer.
const CONSUMER_MAILBOX = /^(?:gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|proton|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)(?:\.[a-z]{2,3}){1,2}$/;
function isCorporateDomainName(domain: string): boolean {
  const parts = domain.split(".");
  for (let start = 0; start < parts.length - 1; start += 1) {
    if (CONSUMER_MAILBOX.test(parts.slice(start).join("."))) return false;
  }
  return true;
}
