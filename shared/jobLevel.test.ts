import { drizzle } from "drizzle-orm/mysql2";
import { describe, expect, it } from "vitest";
import {
  parseRelevelArgs, planCatalogLevels, runCatalogRelevel, selectRelevelBatch, updateRelevelGroup,
  type RelevelChange, type RelevelRow,
} from "../scripts/relevel-catalog";
import { assignJobLevel, catalogJobLevel, creditsForLevel, parseYearsOfExperience, type JobLevel } from "./jobLevel";

const lvl = (title: string, extra: { description?: string; url?: string } = {}) => assignJobLevel({ title, ...extra });

describe("job level classifier (always a level, never unread)", () => {
  it("seniority keywords in the title, high confidence", () => {
    expect(lvl("Senior Frontend Engineer")).toMatchObject({ level: 5, confidence: "high" });
    expect(lvl("Software Engineer Intern")).toMatchObject({ level: 1 });
    expect(lvl("Fresher - Data Analyst")).toMatchObject({ level: 2 });
    expect(lvl("Staff Software Engineer")).toMatchObject({ level: 7 });
    expect(lvl("Principal Product Designer")).toMatchObject({ level: 8 });
    expect(lvl("Director of Engineering")).toMatchObject({ level: 9 });
    expect(lvl("Chief Technology Officer")).toMatchObject({ level: 10 });
  });
  it("specific phrases beat the generic words inside them", () => {
    expect(lvl("Vice President, Product")).toMatchObject({ level: 8 });
    expect(lvl("Head of People Operations")).toMatchObject({ level: 9 });
    expect(lvl("Tech Lead, Platform")).toMatchObject({ level: 7 });
    expect(lvl("Senior Product Manager")).toMatchObject({ level: 5 });
  });
  it("explicit ladder tags map conservatively", () => {
    expect(lvl("SDE 2, Marketplace")).toMatchObject({ level: 4, confidence: "high", basis: "ladder-tag" });
    expect(lvl("IC5 Backend Engineer")).toMatchObject({ level: 7 });
    expect(lvl("Software Engineer (L5)")).toMatchObject({ level: 5, confidence: "medium", basis: "ladder-tag-bare" });
    expect(lvl("Software Engineer L3")).toMatchObject({ level: 3, confidence: "medium", basis: "ladder-tag-bare" });
  });
  it("years of experience, lower bound of a range (tie-break to lower)", () => {
    expect(parseYearsOfExperience("Requires 5-8 years of experience")).toBe(5);
    expect(parseYearsOfExperience("3+ years in fintech")).toBe(3);
    expect(parseYearsOfExperience("minimum 7 years")).toBe(7);
    expect(parseYearsOfExperience("no numbers here")).toBeNull();
    expect(lvl("Backend Engineer", { description: "5+ years building APIs" })).toMatchObject({ level: 5, confidence: "medium" });
    expect(lvl("Backend Engineer", { description: "2-4 years building APIs" })).toMatchObject({ level: 3, confidence: "medium" });
  });
  it("URL words are a weaker signal than the title", () => {
    expect(lvl("Product Analyst", { url: "https://jobs.example.com/senior-product-analyst-123" })).toMatchObject({ level: 5, confidence: "medium", basis: "url:senior" });
  });
  it("conflicting signals take the lower level", () => {
    expect(lvl("Software Engineer", { description: "8+ years, lead a team of 6" }).level).toBe(5);
    expect(lvl("Engineer", { description: "8+ years, mentoring interns" })).toMatchObject({ level: 4 });
  });
  it("no signal falls back to L2 low confidence, never null", () => {
    expect(lvl("")).toMatchObject({ level: 2, confidence: "low", basis: "fallback" });
    expect(lvl("Role from shared job link")).toMatchObject({ level: 2, confidence: "low" });
    expect(assignJobLevel({})).toMatchObject({ level: 2, confidence: "low" });
  });
  it("credit cost is the level number (owner rule)", () => {
    expect(creditsForLevel(1)).toBe(1);
    expect(creditsForLevel(10)).toBe(10);
  });
});

describe("non-engineering ladders, title first (FIRSTVISIT-job-levels)", () => {
  it("account executive is mid-level, not entry/junior or fallback", () => {
    expect(lvl("Account Executive")).toMatchObject({ level: 4, confidence: "high", basis: "title:account executive" });
    expect(lvl("Enterprise Account Executive")).toMatchObject({ level: 4, confidence: "high" });
    expect(lvl("Account Executive, Mid Market")).toMatchObject({ level: 4, confidence: "high" });
    expect(lvl("Inside Sales Account Executive")).toMatchObject({ level: 4, confidence: "high" });
    expect(lvl("Senior Account Executive")).toMatchObject({ level: 5, confidence: "high" });
    expect(lvl("Sr. Account Executive")).toMatchObject({ level: 5, confidence: "high" });
    expect(lvl("Account Executive Intern")).toMatchObject({ level: 1 });
    expect(lvl("Junior Account Executive")).toMatchObject({ level: 2, confidence: "high" });
    expect(lvl("Account Executive", { description: "0-2 years experience" })).toMatchObject({ level: 4, basis: "title:account executive" });
  });
  it("URL words still match the same ladder when no title is supplied, capped at L6", () => {
    expect(assignJobLevel({ url: "https://jobs.example.com/acme/account-executive" })).toMatchObject({ level: 4, confidence: "medium", basis: "url:account executive" });
  });
  it("specific manager roles beat the generic manager rule", () => {
    expect(lvl("Account Manager")).toMatchObject({ level: 3, confidence: "high", basis: "title:account manager" });
    expect(lvl("Product Manager")).toMatchObject({ level: 3, confidence: "high", basis: "title:product manager" });
    expect(lvl("Program Manager")).toMatchObject({ level: 3, confidence: "high", basis: "title:program manager" });
    expect(lvl("Project Manager")).toMatchObject({ level: 3, confidence: "high", basis: "title:project manager" });
    expect(lvl("Senior Account Manager")).toMatchObject({ level: 5, confidence: "high" });
    expect(lvl("Senior Product Manager")).toMatchObject({ level: 5, confidence: "high" });
    expect(lvl("Marketing Manager")).toMatchObject({ level: 5, confidence: "medium", basis: "title:manager" });
    expect(lvl("Manager")).toMatchObject({ level: 5, confidence: "medium" });
  });
  it("lead and director ladders stay title first", () => {
    expect(lvl("Sales Lead")).toMatchObject({ level: 6, confidence: "medium", basis: "title:lead" });
    expect(lvl("Marketing Lead")).toMatchObject({ level: 6, confidence: "medium", basis: "title:lead" });
    expect(lvl("Account Director")).toMatchObject({ level: 9, confidence: "high", basis: "title:director" });
    expect(lvl("Customer Success Director")).toMatchObject({ level: 9, confidence: "high", basis: "title:director" });
    expect(lvl("Head of Sales")).toMatchObject({ level: 9, confidence: "medium", basis: "title:head of" });
  });
  it("does not turn every executive title into a ladder match", () => {
    expect(lvl("Sales Executive", { description: "Company has 20 years in business" })).toMatchObject({ level: 2, confidence: "low", basis: "fallback" });
    expect(lvl("Customer Support Executive")).toMatchObject({ level: 2, confidence: "low", basis: "fallback" });
    expect(lvl("Executive Assistant")).toMatchObject({ level: 2, confidence: "low", basis: "fallback" });
  });
});

describe("catalog re-level (FIRSTVISIT-job-levels)", () => {
  type StoredRow = RelevelRow & { updatedAt?: Date };
  const catalogFixture = (): StoredRow[] => [
    { id: 1, title: "Account Executive", snippet: "", applyUrl: "https://boards.example.test/acme/1", level: 2 },
    { id: 2, title: "Account Manager", snippet: "", applyUrl: "https://boards.example.test/acme/2", level: 5 },
    { id: 3, title: "Software Engineer", snippet: "", applyUrl: "https://boards.example.test/acme/3", level: 2 },
    { id: 4, title: "Product Manager", snippet: "", applyUrl: "https://boards.example.test/acme/4", level: 5 },
    { id: 5, title: "Senior Account Executive", snippet: "", applyUrl: "https://boards.example.test/acme/5", level: 5 },
  ];
  const memoryStore = (rows: StoredRow[]) => {
    const store = {
      writes: 0,
      selectBatch: async (afterId: number, limit: number) => rows.filter(row => row.id > afterId).sort((a, b) => a.id - b.id).slice(0, limit)
        .map(({ id, title, snippet, applyUrl, level }) => ({ id, title, snippet, applyUrl, level })),
      updateLevels: async (changes: readonly RelevelChange[], now: Date) => {
        store.writes += 1;
        let updated = 0;
        for (const change of changes) {
          const row = rows.find(candidate => candidate.id === change.id);
          if (row && row.level === change.level) { row.level = change.nextLevel; row.updatedAt = now; updated += 1; }
        }
        return updated;
      },
    };
    return store;
  };

  it("uses the catalog sync's classifier on title, snippet and applyUrl", () => {
    const job = { title: "Account Executive", snippet: "0-2 years experience", applyUrl: "https://boards.example.test/acme/account-executive" };
    expect(catalogJobLevel(job)).toBe(4);
    expect(catalogJobLevel(job)).toBe(assignJobLevel({ title: job.title, description: job.snippet, url: job.applyUrl }).level);
  });

  it("plans the before/after distribution and only the changed rows", () => {
    const plan = planCatalogLevels(catalogFixture());
    expect(plan.changes.map(change => [change.id, change.level, change.nextLevel])).toEqual([[1, 2, 4], [2, 5, 3], [4, 5, 3]]);
    expect(plan.before).toEqual({ "1": 0, "2": 2, "3": 0, "4": 0, "5": 3, "6": 0, "7": 0, "8": 0, "9": 0, "10": 0 });
    expect(plan.after).toEqual({ "1": 0, "2": 1, "3": 2, "4": 1, "5": 1, "6": 0, "7": 0, "8": 0, "9": 0, "10": 0 });
    expect(plan.transitions).toEqual({ "2->4": 1, "5->3": 2 });
  });

  it("dry-runs without writes, applies once, and re-runs as a no-op", async () => {
    const rows = catalogFixture();
    const dry = await runCatalogRelevel(memoryStore(rows), { apply: false, batchSize: 2 });
    expect(dry).toMatchObject({ mode: "dry-run", examined: 5, changed: 3, updated: 0, transitions: { "2->4": 1, "5->3": 2 } });
    expect(rows.map(row => row.level)).toEqual([2, 5, 2, 5, 5]);

    const store = memoryStore(rows);
    const applied = await runCatalogRelevel(store, { apply: true, batchSize: 2, now: new Date("2026-12-15T00:00:00Z") });
    expect(applied).toMatchObject({ mode: "apply", examined: 5, changed: 3, updated: 3 });
    expect(rows.map(row => row.level)).toEqual([4, 3, 2, 3, 5]);
    expect(rows[0].updatedAt?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    const writesAfterApply = store.writes;
    expect(writesAfterApply).toBeGreaterThan(0);

    const again = await runCatalogRelevel(store, { apply: true, batchSize: 2 });
    expect(again).toMatchObject({ mode: "apply", examined: 5, changed: 0, updated: 0 });
    expect(again.transitions).toEqual({});
    expect(store.writes).toBe(writesAfterApply);
  });

  it("stops at the row cap", async () => {
    const report = await runCatalogRelevel(memoryStore(catalogFixture()), { apply: false, batchSize: 2, maxRows: 3 });
    expect(report.examined).toBe(3);
    expect(report.changed).toBe(2);
  });

  it("guards reads and writes on open rows and the old level in SQL", () => {
    const db = drizzle.mock();
    const select = selectRelevelBatch(db, 10, 500).toSQL();
    expect(select.sql).toMatch(/`catalogJobs`\.`closedAt` is null/);
    expect(select.sql).toMatch(/`catalogJobs`\.`id` > \?/);
    expect(select.sql).toMatch(/order by `catalogJobs`\.`id` asc limit \?/);
    const update = updateRelevelGroup(db, [1, 3], 2, 4, new Date("2026-12-15T00:00:00Z")).toSQL();
    expect(update.sql).toMatch(/^update `catalogJobs` set `level` = \?, `updatedAt` = \?/);
    expect(update.sql).toMatch(/`catalogJobs`\.`id` in \(\?, \?\) and `catalogJobs`\.`level` = \? and `catalogJobs`\.`closedAt` is null/);
    expect(update.params.slice(0, 4)).toEqual([4, "2026-12-15 00:00:00.000", 1, 3]);
  });

  it("is a dry run unless --apply is passed", () => {
    expect(parseRelevelArgs([])).toEqual({ apply: false, batchSize: 500, maxRows: 1_000_000 });
    expect(parseRelevelArgs(["--apply", "--batch", "50", "--max", "10"])).toEqual({ apply: true, batchSize: 50, maxRows: 10 });
    expect(parseRelevelArgs(["--batch", "9000"]).batchSize).toBe(2000);
    expect(() => parseRelevelArgs(["--yes"])).toThrow(/Unknown option/);
    expect(() => parseRelevelArgs(["--batch", "0"])).toThrow(/positive/);
  });
});

describe("adversarial cases (growth review, Oct 21)", () => {
  it("(1) hyphenated ladder tags", () => {
    expect(lvl("SDE-3, Ads")).toMatchObject({ level: 5, basis: "ladder-tag" });
    expect(lvl("SDE-2")).toMatchObject({ level: 4, basis: "ladder-tag" });
  });
  it("(2) single-letter tag false positives are not tags", () => {
    expect(lvl("Ex-Serviceman, Facility Operations").level).not.toBe(10);
    expect(lvl("EV Charging Engineer").level).not.toBe(7);
    expect(lvl("Pi Data Analyst")).toMatchObject({ level: 2, confidence: "low", basis: "fallback" });
  });
  it("(3) bare role + numeric/roman suffix", () => {
    expect(lvl("Software Engineer II")).toMatchObject({ level: 4, confidence: "medium" });
    expect(lvl("Software Engineer 2")).toMatchObject({ level: 4 });
    expect(lvl("Product Analyst III")).toMatchObject({ level: 5 });
  });
  it("(4b) bare L-number maps to itself, medium, capped at L6 (growth round 2)", () => {
    expect(lvl("Software Engineer (L5)")).toMatchObject({ level: 5, confidence: "medium" });
    expect(lvl("Backend Engineer (L9)").level).toBeLessThanOrEqual(6);
  });
  it("(4c) associate product manager family (growth round 2)", () => {
    expect(lvl("Associate Product Manager")).toMatchObject({ level: 3 });
    expect(lvl("Associate Program Manager")).toMatchObject({ level: 3 });
  });
  it("(1b) company age is not candidate experience (growth round 2)", () => {
    expect(parseYearsOfExperience("Company has 20 years in business")).toBeNull();
    expect(parseYearsOfExperience("A legacy of 30 years of excellence")).toBeNull();
    expect(lvl("Sales Executive", { description: "Company has 20 years in business" })).toMatchObject({ level: 2, confidence: "low" });
    expect(lvl("Chat Support", { description: "2.5 years experience in chat support" })).toMatchObject({ level: 3, confidence: "medium" });
  });
  it("(4) years parsing traps", () => {
    expect(parseYearsOfExperience("Candidates must be 18 years of age or older")).toBeNull();
    expect(lvl("Data Entry Clerk", { description: "Applicants 18 years of age welcome" }).level).toBe(2);
    expect(parseYearsOfExperience("2.5 years in support roles")).toBe(2);
    expect(lvl("Support Associate", { description: "0-2 years experience" })).toMatchObject({ level: 2 });
    expect(lvl("Engineer", { description: "18 years of experience in payments" }).level).toBeLessThanOrEqual(6);
  });
  it("(5) banking and executive titles", () => {
    expect(lvl("Assistant Vice President, Risk")).toMatchObject({ level: 6 });
    expect(lvl("Associate Vice President - Operations")).toMatchObject({ level: 6 });
    expect(lvl("Vice President, Corporate Banking")).toMatchObject({ level: 8 });
    expect(lvl("Senior Vice President")).toMatchObject({ level: 9 });
    expect(lvl("Managing Director")).toMatchObject({ level: 10 });
    expect(lvl("Partner, Audit")).toMatchObject({ level: 9 });
    expect(lvl("President")).toMatchObject({ level: 9 });
  });
  it("(6) intern/trainee wins over every other word", () => {
    expect(lvl("Product Manager Intern")).toMatchObject({ level: 1 });
    expect(lvl("Manager Trainee")).toMatchObject({ level: 1 });
    expect(lvl("Lead Product Manager")).toMatchObject({ level: 6 });
    expect(lvl("Group Product Manager")).toMatchObject({ level: 7 });
    expect(lvl("Sr. Product Manager")).toMatchObject({ level: 5 });
  });
  it("(7) plain manager is mid, assistant/deputy lower", () => {
    expect(lvl("Manager")).toMatchObject({ level: 5, confidence: "medium" });
    expect(lvl("Assistant Manager, Stores")).toMatchObject({ level: 3 });
    expect(lvl("Deputy Manager - Logistics")).toMatchObject({ level: 3 });
    expect(lvl("Engineering Manager")).toMatchObject({ level: 7 });
  });
  it("(8) collision phrases are not seniority", () => {
    expect(lvl("Lead Generation Executive").level).toBeLessThanOrEqual(3);
    expect(lvl("Staff Nurse, ICU")).toMatchObject({ level: 3 });
    expect(lvl("Research Fellow, Economics")).toMatchObject({ level: 2 });
    expect(lvl("Solution Architect")).toMatchObject({ level: 7 });
    expect(lvl("Mid-Senior Developer")).toMatchObject({ level: 4 });
  });
  it("(9) ambiguous words never reach high confidence", () => {
    for (const title of ["Team Lead", "Manager", "Partner, Tax", "Solution Architect", "Head of Growth", "Compliance Officer", "HR Specialist", "Associate Director is excluded"]) {
      if (title === "Associate Director is excluded") continue;
      expect(lvl(title).confidence).not.toBe("high");
    }
  });
  it("(10) low-confidence results never exceed L5", () => {
    expect(lvl("Engineer", { description: "You lead a team of twelve across three cities" }).level).toBeLessThanOrEqual(5);
    expect(lvl("Analyst", { description: "Mentor new joiners" }).level).toBeLessThanOrEqual(5);
    expect(lvl("Anything At All").level).toBeLessThanOrEqual(5);
  });
  it("(11) the URL layer is capped at L6", () => {
    expect(lvl("Engineer", { url: "https://jobs.example.com/director-of-engineering-9" }).level).toBeLessThanOrEqual(6);
    expect(lvl("Analyst", { url: "https://boards.example.com/vice-president-sales" }).level).toBeLessThanOrEqual(6);
  });
  it("(12) previously missing titles", () => {
    expect(lvl("AGM, Branch Banking")).toMatchObject({ level: 6 });
    expect(lvl("DGM Operations")).toMatchObject({ level: 7 });
    expect(lvl("General Manager, Hotels")).toMatchObject({ level: 8 });
    expect(lvl("Administrative Officer")).toMatchObject({ level: 3 });
    expect(lvl("SEO Specialist")).toMatchObject({ level: 3 });
    expect(lvl("SAP Consultant")).toMatchObject({ level: 3 });
  });
});

// Hand-labeled blind sample across functions and regions (India + US style
// titles). Prod holds only 21 job rows, 20 of them placeholder titles, so a
// 200-row real sample does not exist yet; this sample is the accuracy gate.
const SAMPLE: ReadonlyArray<readonly [title: string, expected: JobLevel]> = [
  ["Software Engineer Intern", 1], ["Data Science Intern", 1], ["Graduate Engineer Trainee", 1],
  ["Junior Software Developer", 2], ["Associate Consultant", 3], ["Entry Level Recruiter", 2],
  ["Software Engineer", 2], ["Business Analyst", 2], ["Customer Support Executive", 2],
  ["Senior Software Engineer", 5], ["Senior Product Manager", 5], ["Senior UX Designer", 5],
  ["Sr. Data Analyst", 5], ["Senior Accountant", 5], ["Senior HR Business Partner", 5],
  ["Staff Engineer", 7], ["Engineering Manager", 7], ["Team Lead - QA", 7], ["Product Lead", 6],
  ["Principal Engineer", 8], ["Solution Architect", 7], ["Distinguished Engineer", 8],
  ["Director of Sales", 9], ["Head of Marketing", 9], ["Director, Data Science", 9],
  ["VP Engineering", 8], ["Chief Financial Officer", 10], ["Vice President - Operations", 8],
  ["SDE 2", 4], ["SDE 3 - Search", 5], ["IC4 Platform Engineer", 6],
  ["Marketing Intern - Summer", 1], ["Trainee Accountant", 1],
];

describe("labeled sample accuracy", () => {
  it("classifies the labeled sample at >=85% exact level", () => {
    const misses = SAMPLE.filter(([title, expected]) => lvl(title).level !== expected);
    if (misses.length > 0) console.log("misses:", misses.map(([t, e]) => `${t} exp=${e} got=${lvl(t).level}`).join("; "));
    expect(misses.length / SAMPLE.length).toBeLessThanOrEqual(0.15);
  });
  it("never returns a level above the label by more than one band on the sample", () => {
    for (const [title, expected] of SAMPLE) expect(lvl(title).level).toBeLessThanOrEqual(expected + 1);
  });
});
