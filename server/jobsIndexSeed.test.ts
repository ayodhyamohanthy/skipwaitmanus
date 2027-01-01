import { describe, expect, it } from "vitest";
import { jobsIndexCandidateSchema } from "../shared/jobsIndex";
import { registrableDomain } from "./discoveredCompanyJobs";
import { JOBS_INDEX_SEED, JOBS_INDEX_SEED_ENTRIES, JOBS_INDEX_SEED_PROVEN_COUNT } from "./jobsIndexSeed";
import { JOBS_INDEX_SEED as SWEEP_SEED } from "./jobsIndexSweep";
import { JOBS_INDEX_SEED_BOARD_ENTRIES } from "./jobsIndexSeedBoards";

// JOBS-index-seed-global (D-503, D-501 (4), D-465): the list's shape. Which boards prove is checked against the
// real public boards before the list lands (packet docs/plans/JOBS-engine.md §3.2); these tests pin what must
// stay true of the list itself.

/** The curated list before this row: every one of them stays a candidate. */
const EARLIER_SEED_DOMAINS = [
  "airbnb.com", "figma.com", "dropbox.com", "robinhood.com", "reddit.com", "pinterest.com", "lyft.com", "gitlab.com", "cloudflare.com",
  "datadoghq.com", "twilio.com", "okta.com", "asana.com", "duolingo.com", "instacart.com", "databricks.com", "ramp.com", "linear.app",
  "vercel.com", "supabase.com", "plaid.com", "palantir.com", "spotify.com", "anthropic.com", "notion.so", "brex.com", "gusto.com",
  "affirm.com", "airtable.com", "webflow.com", "samsara.com", "toasttab.com", "monzo.com", "coursera.org", "elastic.co", "hashicorp.com",
  "cockroachlabs.com", "mixpanel.com", "amplitude.com", "grammarly.com", "zapier.com", "retool.com", "scale.com", "deel.com", "chime.com",
  "squarespace.com", "postman.com", "canva.com", "wealthsimple.com", "celonis.com",
];

const regionName = new Intl.DisplayNames(["en"], { type: "region" });

describe("JOBS_INDEX_SEED_ENTRIES", () => {
  it("is a worldwide list: hundreds of employers across many countries", () => {
    expect(JOBS_INDEX_SEED_ENTRIES.length).toBeGreaterThanOrEqual(300);
    expect(new Set(JOBS_INDEX_SEED_ENTRIES.map(entry => entry.country)).size).toBeGreaterThanOrEqual(25);
  });

  it("holds only a valid name and a real official domain, the candidate contract", () => {
    for (const entry of JOBS_INDEX_SEED_ENTRIES) {
      expect(jobsIndexCandidateSchema.parse({ name: entry.name, domain: entry.domain })).toEqual({ name: entry.name, domain: entry.domain });
      expect(entry.name, `${entry.domain}: a one-line display name`).toMatch(/^\S(?:.*\S)?$/);
      expect(entry.name).not.toMatch(/[<>\u0000-\u001f]/);
      expect(entry.domain, `${entry.name}: a bare lowercase host, never a URL`).toMatch(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
    }
  });

  it("never carries a reserved, example or placeholder domain", () => {
    for (const { domain } of JOBS_INDEX_SEED_ENTRIES) {
      expect(domain).not.toMatch(/(^|\.)(example|test|invalid|localhost|local|internal|onion)$/);
      expect(domain).not.toMatch(/(^|\.)example\.(com|org|net)$/);
      expect(domain).not.toMatch(/^\d+(\.\d+){3}$/);
      expect(domain).not.toMatch(/(^|\.)(placeholder|sample|dummy|fake)\./);
    }
  });

  it("names each employer once: no duplicate domain, registrable domain or name", () => {
    const domains = JOBS_INDEX_SEED_ENTRIES.map(entry => entry.domain);
    expect(new Set(domains).size).toBe(domains.length);
    const registrable = domains.map(domain => registrableDomain(domain));
    expect(new Set(registrable).size).toBe(registrable.length);
    const names = JOBS_INDEX_SEED_ENTRIES.map(entry => entry.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("records each employer's headquarters as a real ISO 3166-1 alpha-2 country", () => {
    for (const { country, name } of JOBS_INDEX_SEED_ENTRIES) {
      expect(country, name).toMatch(/^[A-Z]{2}$/);
      expect(regionName.of(country), `${name}: ${country} is a real region`).not.toBe(country);
    }
  });

  it("puts the employers whose board proved itself first, so the hourly checks are not spent on boards nobody can read", () => {
    expect(Number.isInteger(JOBS_INDEX_SEED_PROVEN_COUNT)).toBe(true);
    expect(JOBS_INDEX_SEED_PROVEN_COUNT).toBeGreaterThanOrEqual(200);
    expect(JOBS_INDEX_SEED_PROVEN_COUNT).toBeLessThanOrEqual(JOBS_INDEX_SEED_ENTRIES.length);
  });

  // JOBS-seed-accounted-for (owner, 1 Jan 2027): this guarded against a curated company silently disappearing from the
  // candidate set. A company that moves from the curated list to a recorded board with its own token has not
  // disappeared - it became strictly more real - and the old assertion could not tell the two apart, so it blocked the
  // only move that improves coverage. It now asks the question it was protecting: every earlier company is accounted
  // for, either still curated or present as a recorded board. A company that quietly vanishes from both still fails.
  it("keeps every company of the earlier curated list, curated or recorded as a board", () => {
    const domains = new Set([...JOBS_INDEX_SEED_ENTRIES, ...JOBS_INDEX_SEED_BOARD_ENTRIES].map(entry => entry.domain));
    for (const domain of EARLIER_SEED_DOMAINS) expect(domains.has(domain), domain).toBe(true);
  });
});

describe("JOBS_INDEX_SEED", () => {
  it("is the entries' name and domain in the same order, the D-570 board entries last, and the sweep reads exactly this list", () => {
    expect(JOBS_INDEX_SEED).toEqual([...JOBS_INDEX_SEED_ENTRIES, ...JOBS_INDEX_SEED_BOARD_ENTRIES].map(({ name, domain }) => ({ name, domain })));
    expect(SWEEP_SEED).toBe(JOBS_INDEX_SEED);
  });
});
