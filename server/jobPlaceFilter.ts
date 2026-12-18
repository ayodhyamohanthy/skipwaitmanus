import { and, eq, inArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { loadJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";

export interface StoredJobLocationValue {
  locations: string;
  workMode: string;
}

const locationsSchema = z.string().transform((text, ctx) => {
  try { return JSON.parse(text); }
  catch { ctx.addIssue({ code: "custom", message: "Invalid stored locations JSON" }); return z.NEVER; }
}).pipe(z.array(z.string()));

/** Resolve the distinct location vocabulary, not a capped page of jobs. SQL still owns
 * counts, ordering and pagination; every value is bound, including the original JSON. */
export async function jobPlaceFilter(
  location: string,
  values: readonly StoredJobLocationValue[],
  columns: { locations: SQLWrapper; workMode: SQLWrapper },
  resolver?: JobPlaceResolver,
): Promise<SQL> {
  if (!values.length) return sql`FALSE`;
  const matches = (resolver ?? await loadJobPlaceResolver()).matcher(location);
  const byMode = new Map<string, Set<string>>();
  for (const value of values) {
    if (!matches(locationsSchema.parse(value.locations), value.workMode)) continue;
    let locations = byMode.get(value.workMode);
    if (!locations) { locations = new Set(); byMode.set(value.workMode, locations); }
    locations.add(value.locations);
  }
  const clauses: SQL[] = [];
  for (const [mode, locations] of Array.from(byMode.entries())) {
    const list = Array.from(locations);
    for (let offset = 0; offset < list.length; offset += 200) {
      const clause = and(eq(columns.workMode, mode), inArray(columns.locations, list.slice(offset, offset + 200)));
      if (clause) clauses.push(clause);
    }
  }
  return or(...clauses) ?? sql`FALSE`;
}
