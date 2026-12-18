import { ADMIN_ACCESS_MESSAGE, AdminAccessError, type TokenSource } from "@/components/admin/adminApi";
import { readApiJson } from "@/lib/apiResponse";
import {
  adminCompanyResponseSchema,
  adminCompanyUpdateSchema,
  unmatchedWorkDomainSchema,
  unmatchedWorkDomainsResponseSchema,
  type UnmatchedWorkDomain,
  type UnmatchedWorkDomainsResponse,
} from "@shared/companies";

const COMPANIES = "/api/admin/companies";
const LOAD_FAILED = "We could not load unmatched work domains.";
const UNCONFIRMED = "We could not confirm whether the domain was attached. Reload domains before trying again.";

async function request(getToken: TokenSource, path: string, fallback: string, init: RequestInit) {
  let response: Response;
  try {
    const token = await getToken();
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    if (init.body) headers["Content-Type"] = "application/json";
    if (!navigator.onLine) throw new Error(fallback);
    response = await fetch(path, { ...init, headers, credentials: "include", cache: "no-store" });
  } catch {
    throw new Error(fallback);
  }
  if (response.status === 401 || response.status === 403) throw new AdminAccessError(ADMIN_ACCESS_MESSAGE);
  return response;
}

/** Only the report's GET 404 means the server-side switch is off (D-101). */
export async function loadUnmatchedCompanyDomains(getToken: TokenSource, signal: AbortSignal): Promise<UnmatchedWorkDomainsResponse | null> {
  const response = await request(getToken, `${COMPANIES}/unmatched-domains`, LOAD_FAILED, { signal });
  if (response.status === 404) return null;
  const payload = await readApiJson(response, LOAD_FAILED);
  const report = unmatchedWorkDomainsResponseSchema.safeParse(payload);
  if (!response.ok || !report.success) throw new Error(LOAD_FAILED);
  return report.data;
}

/** Only an explicit admin action adds one exact domain. Never send the hint as proof. */
export async function attachCompanyDomain(getToken: TokenSource, row: UnmatchedWorkDomain): Promise<string> {
  const selected = unmatchedWorkDomainSchema.safeParse(row);
  if (!selected.success || !selected.data.suggestedCompany) throw new Error("Reload domains to review the current suggestion.");
  const { domain, suggestedCompany } = selected.data;
  const patch = adminCompanyUpdateSchema.parse({ addDomains: [domain] });
  const response = await request(getToken, `${COMPANIES}/${suggestedCompany.id}`, UNCONFIRMED, {
    method: "PATCH", body: JSON.stringify(patch),
  });
  if (response.status === 409) throw new Error("This domain already belongs to a company. Reload domains to review the list.");
  if (response.status === 404) throw new Error("The suggested company could not be found. Reload domains to review the list.");
  const payload = await readApiJson(response, UNCONFIRMED);
  const result = adminCompanyResponseSchema.safeParse(payload);
  if (!response.ok || !result.success || result.data.company.id !== suggestedCompany.id || !result.data.company.domains.includes(domain)) {
    throw new Error(UNCONFIRMED);
  }
  return `Attached ${domain} to ${result.data.company.name}.`;
}
