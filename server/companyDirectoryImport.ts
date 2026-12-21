// COMPANY-directory-create-path (D-573, owner, Dec 21 2026): plan, then write, an admin bulk import
// of directory companies that have no readable job board. The plan is the review: every row is shown
// with its name, domain and the source the admin read it on, and only a plan whose hash still matches
// is written. Two rules decide the plan, both the owner's on 21 Dec:
//   - a domain that does not resolve is rejected, because the domain is what maps a pasted job link
//     to the right company and a wrong one is worse than a missing company;
//   - a domain or slug that is already taken is skipped, never updated, so an import cannot overwrite
//     a company a person or the sweep already admitted.
import { createHash } from "node:crypto";
import { promises as dns } from "node:dns";
import { eq } from "drizzle-orm";
import { companies, companyDomains } from "../drizzle/schema";
import { deriveCompanySlug } from "../shared/companies";
import { COMPANY_IMPORT_APPLY_CHUNK, type CompanyImportPlan, type CompanyImportPlanRow, type CompanyImportRow } from "../shared/companyImport";
import { getDb } from "./db";

export type CompanyImportDeps = {
  /** The company that already owns this domain, if any. */
  domainOwner(domain: string): Promise<number | undefined>;
  /** The company that already uses this slug, if any. */
  slugOwner(slug: string): Promise<number | undefined>;
  /** Whether the domain answers DNS at all. */
  resolves(domain: string): Promise<boolean>;
  /** One transaction per row, re-checking both owners inside it (server/companyDirectoryAdmin.ts). */
  create(row: CompanyImportRow): Promise<{ id: number }>;
};

/** A plan hash covers the list as the admin saw it: name, domain and source, in order. */
export function planHashOf(rows: ReadonlyArray<Pick<CompanyImportRow, "name" | "primaryDomain" | "sourceUrl">>): string {
  const hash = createHash("sha256");
  for (const row of rows) hash.update(`${row.name.trim()}\u0000${row.primaryDomain.trim().toLowerCase()}\u0000${row.sourceUrl.trim()}\n`);
  return hash.digest("hex");
}

export async function buildCompanyImportPlan(rows: readonly CompanyImportRow[], deps: CompanyImportDeps): Promise<CompanyImportPlan> {
  const planRows: CompanyImportPlanRow[] = [];
  for (const row of rows) {
    const domain = row.primaryDomain.trim().toLowerCase();
    const slug = (row.slug ?? deriveCompanySlug(row.name)).trim().toLowerCase();
    const base = { name: row.name, primaryDomain: domain, slug, sourceUrl: row.sourceUrl };
    const domainCompany = await deps.domainOwner(domain);
    if (domainCompany !== undefined) {
      planRows.push({ ...base, decision: "skip", reason: "This domain already belongs to a company" });
      continue;
    }
    const slugCompany = await deps.slugOwner(slug);
    if (slugCompany !== undefined) {
      planRows.push({ ...base, decision: "skip", reason: "This slug already belongs to a company" });
      continue;
    }
    if (!(await deps.resolves(domain))) {
      planRows.push({ ...base, decision: "reject", reason: "This domain does not resolve, so it cannot map a job link" });
      continue;
    }
    planRows.push({ ...base, decision: "add" });
  }
  const counts = { add: 0, skip: 0, reject: 0 };
  for (const row of planRows) counts[row.decision] += 1;
  return { planHash: planHashOf(rows), counts, rows: planRows };
}

export type CompanyImportResult = { created: number[]; skipped: string[]; /** Where the next apply request continues. */ nextOffset: number; done: boolean };

/**
 * Writes the rows the plan marked "add", in plan order, one create per row. A row that changed under
 * the plan (its domain or slug was taken meanwhile) is refused by create()'s own unique-key check and
 * comes back in `skipped` rather than failing the whole import.
 */
export async function applyCompanyImportPlan(plan: CompanyImportPlan, rows: readonly CompanyImportRow[], deps: CompanyImportDeps, options: { offset?: number; limit?: number } = {}): Promise<CompanyImportResult> {
  if (plan.planHash !== planHashOf(rows)) throw new Error("The list changed since it was previewed");
  const created: number[] = [];
  const skipped: string[] = [];
  // COMPANY-import-chunked: a bounded slice per request, answering where it stopped. Each row is its own transaction
  // and takes long enough that a whole list can outlive the edge's request limit, which used to surface as a proxy
  // error page after half the rows were already written.
  const limit = Math.max(1, options.limit ?? COMPANY_IMPORT_APPLY_CHUNK);
  let written = 0;
  // A plain index loop, not `plan.rows.entries()`: the project's target does not downlevel an ArrayIterator,
  // so `for...of` over it fails typecheck (TS2802) and the whole import would never compile.
  let index = Math.max(0, options.offset ?? 0);
  for (; index < plan.rows.length && written < limit; index += 1) {
    const planRow = plan.rows[index]!;
    if (planRow.decision !== "add") continue;
    const row = rows[index];
    if (!row) continue;
    written += 1;
    try {
      const company = await deps.create(row);
      created.push(company.id);
    } catch {
      skipped.push(planRow.primaryDomain);
    }
  }
  return { created, skipped, nextOffset: index, done: index >= plan.rows.length };
}

/** Production wiring: MySQL owners, real DNS, and the existing admin create. */
export function drizzleCompanyImportDeps(): Omit<CompanyImportDeps, "create"> {
  return {
    async domainOwner(domain) {
      const db = await getDb();
      if (!db) throw new Error("company import: database unavailable");
      const row = (await db.select({ companyId: companyDomains.companyId }).from(companyDomains).where(eq(companyDomains.domain, domain)).limit(1))[0];
      return row?.companyId;
    },
    async slugOwner(slug) {
      const db = await getDb();
      if (!db) throw new Error("company import: database unavailable");
      const row = (await db.select({ id: companies.id }).from(companies).where(eq(companies.slug, slug)).limit(1))[0];
      return row?.id;
    },
    async resolves(domain) {
      try {
        const answer = await dns.lookup(domain, { all: false });
        return typeof answer?.address === "string" && answer.address.length > 0;
      } catch {
        return false;
      }
    },
  };
}
