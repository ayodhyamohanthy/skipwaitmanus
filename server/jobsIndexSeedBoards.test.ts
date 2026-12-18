import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { jobsIndexCandidateSchema } from "../shared/jobsIndex";
import { registrableDomain } from "./discoveredCompanyJobs";
import { recordedSeedBoard } from "./jobsIndex";
import { JOBS_INDEX_SEED_ENTRIES } from "./jobsIndexSeed";
import { JOBS_INDEX_SEED_BOARD_BY_DOMAIN, JOBS_INDEX_SEED_BOARD_ENTRIES } from "./jobsIndexSeedBoards";

// JOBS-index-seed-boards (D-570): what must stay true of the recorded boards. Whether each board proves itself is
// checked against the real public boards before the list lands (packet docs/plans/JOBS-engine.md §3.6).

/** Job-board vendors: every board they host has job links on their own domain, so the proof can't tell them apart. */
const BOARD_VENDORS = ["ashbyhq.com", "greenhouse.io", "lever.co", "workable.com", "recruitee.com", "personio.de", "personio.com", "teamtailor.com", "rippling.com"];
const regionName = new Intl.DisplayNames(["en"], { type: "region" });

describe("JOBS_INDEX_SEED_BOARD_ENTRIES", () => {
  it("holds the recorded employers: a valid name and official domain each, and an ISO country where the source states one", () => {
    expect(JOBS_INDEX_SEED_BOARD_ENTRIES.length).toBeGreaterThanOrEqual(200);
    for (const entry of JOBS_INDEX_SEED_BOARD_ENTRIES) {
      expect(jobsIndexCandidateSchema.parse({ name: entry.name, domain: entry.domain })).toEqual({ name: entry.name, domain: entry.domain });
      expect(entry.name, entry.domain).toMatch(/^\S(?:.*\S)?$/);
      expect(entry.domain, entry.name).toMatch(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
      if (entry.country !== undefined) {
        expect(entry.country, entry.name).toMatch(/^[A-Z]{2}$/);
        expect(regionName.of(entry.country), `${entry.name}: ${entry.country}`).not.toBe(entry.country);
      }
    }
  });

  it("credits the StoreSignal ATS job boards directory (CC BY 4.0) where its list is used", () => {
    const source = readFileSync(new URL("./jobsIndexSeedBoards.ts", import.meta.url), "utf8");
    expect(source).toContain("StoreSignal ATS job boards directory");
    expect(source).toContain("https://github.com/storesignalhq/ats-job-boards");
    expect(source).toContain("CC BY 4.0");
    expect(source).toContain("https://creativecommons.org/licenses/by/4.0/");
  });

  it("records a readable board as its canonical target for every entry", () => {
    for (const entry of JOBS_INDEX_SEED_BOARD_ENTRIES) {
      expect(["greenhouse", "ashby", "lever"]).toContain(entry.board.provider);
      expect(recordedSeedBoard(entry), `${entry.domain}: ${entry.board.provider}/${entry.board.token}`).not.toBeNull();
      expect(JOBS_INDEX_SEED_BOARD_BY_DOMAIN.get(entry.domain)).toBe(entry.board);
    }
  });

  it("never records a job-board vendor's own domain", () => {
    for (const { domain } of JOBS_INDEX_SEED_BOARD_ENTRIES) expect(BOARD_VENDORS).not.toContain(registrableDomain(domain));
  });

  it("names each employer once, and none already in the earlier seed", () => {
    const all = [...JOBS_INDEX_SEED_ENTRIES, ...JOBS_INDEX_SEED_BOARD_ENTRIES];
    const registrable = all.map(entry => registrableDomain(entry.domain));
    expect(new Set(registrable).size).toBe(registrable.length);
    const names = all.map(entry => entry.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});
