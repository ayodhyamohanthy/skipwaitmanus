import { buildCombinedAggregateQuery } from "./server/jobExplorerStore";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const d = new MySqlDialect();
for (const [label, q] of [["matched", { q: "software engineer", offset: "0" }], ["empty", { q: "zzzzqqq nothingmatches", offset: "0" }]] as const) {
  const r = d.sqlToQuery(buildCombinedAggregateQuery(q as any, new Date("2027-01-01T07:21:11Z")));
  const body = (r.sql.match(/catalogJobs j/g) || []).length;
  const withCount = (r.sql.match(/WITH matched/g) || []).length;
  const placeholders = (r.sql.match(/\?/g) || []).length;
  console.log(`${label}: catalogJobs refs=${body} WITH=${withCount} placeholders=${placeholders} params=${r.params.length} matchedRefs=${(r.sql.match(/FROM matched m/g)||[]).length}`);
  if (body !== withCount) console.log(r.sql.slice(0, 900));
}
