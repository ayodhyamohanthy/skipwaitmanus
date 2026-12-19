import { MySqlDialect } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { jobPlaceFilter } from "./jobPlaceFilter";
import type { JobPlaceResolver } from "./jobPlaces";

const columns = { locations: sql`j.locations`, workMode: sql`j.workMode` };
const render = new MySqlDialect();
const resolver: JobPlaceResolver = {
  resolve: () => ({ placeIds: [], remote: false }),
  matcher: query => locations => locations.some(value => value.includes(query)),
};

describe("job location SQL filter", () => {
  it("keeps every matching distinct value beyond the old page cap and binds hostile text", async () => {
    const values = Array.from({ length: 451 }, (_, id) => ({ locations: JSON.stringify([`Orbit ${id}`]), workMode: "onsite" }));
    const hostile = JSON.stringify(["Orbit '); DROP TABLE catalogJobs; --"]);
    values.push({ locations: hostile, workMode: "remote" });
    const statement = render.sqlToQuery(await jobPlaceFilter("Orbit", values, columns, resolver));
    expect(statement.params).toContain(values[450]?.locations);
    expect(statement.params).toContain(hostile);
    expect(statement.sql).not.toContain("DROP TABLE");
    expect(statement.params.filter(value => typeof value === "string" && value.startsWith("[")).length).toBe(452);
  });

  it("retains work-mode distinctions for the same raw locations and excludes nonmatches", async () => {
    const byMode: JobPlaceResolver = { ...resolver, matcher: () => (_locations, mode) => mode === "remote" };
    const locations = '["Bengaluru"]';
    const statement = render.sqlToQuery(await jobPlaceFilter("Remote in India", [
      { locations, workMode: "onsite" }, { locations, workMode: "remote" }, { locations, workMode: "remote" },
    ], columns, byMode));
    expect(statement.params).toEqual(["remote", locations]);
  });

  it("matches nothing for an empty vocabulary or no matching place, never every job", async () => {
    expect(render.sqlToQuery(await jobPlaceFilter("India", [], columns, resolver)).sql).toBe("FALSE");
    expect(render.sqlToQuery(await jobPlaceFilter("India", [{ locations: '["London"]', workMode: "onsite" }], columns, resolver)).sql).toBe("FALSE");
  });

  it("surfaces malformed persisted location JSON instead of turning corruption into no jobs", async () => {
    await expect(jobPlaceFilter("India", [{ locations: "broken", workMode: "onsite" }], columns, resolver)).rejects.toThrow();
    await expect(jobPlaceFilter("India", [{ locations: '[123]', workMode: "onsite" }], columns, resolver)).rejects.toThrow();
  });
});
