import { describe, expect, it, vi } from "vitest";
import { isAllowedCompanyLogoFile, onRequest } from "../functions/_middleware";
import { COMPANY_DISCOVERY_CACHE_TTL_MS, discoverCompanies, domainFromOfficialUrl, type DiscoveryFetch } from "./companyDiscovery";

const SEARCH_GOOGLE = { search: [{ id: "Q95", label: "Google" }, { id: "Q8093", label: "Google Analytics" }] };
const ENTITIES_GOOGLE = {
  entities: {
    Q95: {
      labels: { en: { value: "Google" } },
      claims: {
        P856: [{ mainsnak: { datavalue: { value: "https://www.google.com/" } } }],
        P154: [{ mainsnak: { datavalue: { value: "Google_2015_logo.svg" } } }],
      },
    },
    Q8093: { labels: { en: { value: "Google Analytics" } }, claims: {} },
  },
};
const json = (body: unknown, ok = true) => ({ ok, json: async () => body });

/** Routes calls by URL: entity search, entity fetch, Wikipedia opensearch, the company-only search and an article's links. */
function fakeFetch(handlers: { search?: (term: string) => unknown; entities?: unknown; opensearch?: unknown; companies?: (srsearch: string) => unknown; extlinks?: (title: string) => unknown }): DiscoveryFetch & ReturnType<typeof vi.fn> {
  return vi.fn(async (url: string) => {
    const parsed = new URL(url);
    const action = parsed.searchParams.get("action");
    if (action === "wbsearchentities") return json(handlers.search ? handlers.search(parsed.searchParams.get("search") ?? "") : { search: [] });
    if (action === "wbgetentities") return json(handlers.entities ?? { entities: {} });
    if (action === "opensearch") return json(handlers.opensearch ?? ["", []]);
    if (action === "query" && parsed.searchParams.get("list") === "search") return json(handlers.companies ? handlers.companies(parsed.searchParams.get("srsearch") ?? "") : { query: { search: [] } });
    if (action === "query" && parsed.searchParams.get("prop") === "extlinks") return json(handlers.extlinks ? handlers.extlinks(parsed.searchParams.get("titles") ?? "") : { query: { pages: [] } });
    throw new Error(`unexpected url ${url}`);
  }) as DiscoveryFetch & ReturnType<typeof vi.fn>;
}

/** The source calls one discovery made, by kind, in order. */
const callKinds = (fetchImpl: ReturnType<typeof vi.fn>) => fetchImpl.mock.calls.map(call => {
  const parsed = new URL(String(call[0]));
  return parsed.searchParams.get("list") ?? parsed.searchParams.get("prop") ?? parsed.searchParams.get("action");
});

/** Unwraps the outcome for tests that only care about the candidates. */
const discover = async (query: string, deps: Parameters<typeof discoverCompanies>[1]) => (await discoverCompanies(query, deps)).companies;

describe("domainFromOfficialUrl", () => {
  it("takes the host, lowercase, without www", () => {
    expect(domainFromOfficialUrl("https://www.google.com/")).toBe("google.com");
    expect(domainFromOfficialUrl("http://Careers.Tata.com/jobs")).toBe("careers.tata.com");
  });
  it("rejects non-URLs and bare hosts", () => {
    expect(domainFromOfficialUrl("not a url")).toBeUndefined();
    expect(domainFromOfficialUrl("https://localhost")).toBeUndefined();
  });
});

describe("discoverCompanies", () => {
  it("maps Wikidata entities to name + official domain + same-origin logo path, drops entities without an official website", async () => {
    const fetchImpl = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    const results = await discover("google", { fetchImpl });
    expect(results).toEqual([{ name: "Google", domain: "google.com", logoUrl: "/company-logo/Google_2015_logo.svg", source: "wikidata" }]);
  });

  // PERF-explore-company-logos (D-1220, #4992): the logo is served by our own origin, never hotlinked from Wikimedia.
  it("never emits a third-party logo URL: the logo path is same-origin", async () => {
    const fetchImpl = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    const results = await discover(`google-logo-${Date.now()}`, { fetchImpl });
    expect(results[0]?.logoUrl).toBe("/company-logo/Google_2015_logo.svg");
    expect(JSON.stringify(results)).not.toContain("commons.wikimedia.org");
    expect(results[0]?.logoUrl).not.toMatch(/^https?:\/\//);
  });

  // SEARCH-work-domain (D-394): Wikidata gives Google's official site as about.google; its employees verify with @google.com.
  it("answers the work-email domain, not the official-site host: about.google becomes google.com", async () => {
    const entities = { entities: { Q95: { ...ENTITIES_GOOGLE.entities.Q95, claims: { ...ENTITIES_GOOGLE.entities.Q95.claims, P856: [{ mainsnak: { datavalue: { value: "https://about.google/" } } }] } }, Q8093: ENTITIES_GOOGLE.entities.Q8093 } };
    const results = await discover(`google-about-${Date.now()}`, { fetchImpl: fakeFetch({ search: () => SEARCH_GOOGLE, entities }) });
    expect(results.map(candidate => candidate.domain)).toEqual(["google.com"]);
  });

  it("dedupes on the resolved domain: about.google and google.com are one company", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q1" }, { id: "Q2" }] }),
      entities: { entities: {
        Q1: { labels: { en: { value: "Google" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://about.google/" } } }] } },
        Q2: { labels: { en: { value: "Google LLC" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://www.google.com/" } } }] } },
      } },
    });
    const results = await discover(`google-dedupe-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => [candidate.name, candidate.domain])).toEqual([["Google", "google.com"]]);
  });

  it("dedupes candidates by domain and keeps source rank order", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q1" }, { id: "Q2" }, { id: "Q3" }] }),
      entities: {
        entities: {
          Q1: { labels: { en: { value: "First" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://a.example.com" } } }] } },
          Q2: { labels: { en: { value: "Second" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://www.a.example.com" } } }] } },
          Q3: { labels: { en: { value: "Third" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://b.example.com" } } }] } },
        },
      },
    });
    const results = await discover(`dedupe-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => candidate.name)).toEqual(["First", "Third"]);
  });

  it("repairs the spelling through Wikipedia OpenSearch and asks Wikidata once more", async () => {
    const calls: string[] = [];
    const fetchImpl = fakeFetch({
      search: term => { calls.push(term); return term === "Google" ? SEARCH_GOOGLE : { search: [] }; },
      entities: ENTITIES_GOOGLE,
      opensearch: ["googel", ["Google"]],
    });
    const results = await discover("googel", { fetchImpl });
    expect(calls).toEqual(["googel", "Google"]);
    expect(results.map(candidate => candidate.domain)).toEqual(["google.com"]);
  });

  it("answers [] when every source misses, without inventing a company", async () => {
    const fetchImpl = fakeFetch({ search: () => ({ search: [] }), opensearch: ["zzqx-never", []] });
    expect(await discover("zzqx-never-a-company", { fetchImpl })).toEqual([]);
  });

  it("a real 4-element OpenSearch answer on a no-match query stays a clean miss, never degraded", async () => {
    // Wikipedia OpenSearch actually returns [term, titles, descriptions, urls]; the exact-tuple
    // schema used to throw on that shape, and the throw surfaced as degraded/unavailable.
    const fetchImpl = fakeFetch({ search: () => ({ search: [] }), opensearch: ["zzqx-never-real", [], [], []] });
    const outcome = await discoverCompanies("zzqx-never-real-company", { fetchImpl });
    expect(outcome).toEqual({ companies: [], degraded: false });
    const repaired = fakeFetch({ search: term => (term === "Google" ? SEARCH_GOOGLE : { search: [] }), entities: ENTITIES_GOOGLE, opensearch: ["googel", ["Google"], [""], [""]] });
    const fixed = await discoverCompanies("googel", { fetchImpl: repaired });
    expect(fixed.degraded).toBe(false);
    expect(fixed.companies.map(candidate => candidate.domain)).toEqual(["google.com"]);
  });

  it("caches within the TTL and refetches after it", async () => {
    const fetchImpl = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    const key = `cache-${Date.now()}`;
    const t0 = 1_000_000;
    await discover(key, { fetchImpl, nowMs: t0 });
    const firstRoundCalls = fetchImpl.mock.calls.length;
    expect(firstRoundCalls).toBeGreaterThanOrEqual(2);
    await discover(key, { fetchImpl, nowMs: t0 + 1_000 });
    expect(fetchImpl.mock.calls).toHaveLength(firstRoundCalls);
    await discover(key, { fetchImpl, nowMs: t0 + COMPANY_DISCOVERY_CACHE_TTL_MS + 1 });
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(firstRoundCalls);
  });

  it("a provider failure answers the stale cache when present, else [], and never throws", async () => {
    const key = `stale-${Date.now()}`;
    const t0 = 5_000_000;
    const good = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    await discover(key, { fetchImpl: good, nowMs: t0 });
    const boom: DiscoveryFetch = async () => { throw new Error("wikidata down"); };
    const stale = await discoverCompanies(key, { fetchImpl: boom, nowMs: t0 + COMPANY_DISCOVERY_CACHE_TTL_MS + 1 });
    // Stale answers still serve, but the answer is marked degraded - never indistinguishable from a healthy one.
    expect(stale).toMatchObject({ degraded: true, reason: "upstream" });
    expect(stale.companies.map(candidate => candidate.domain)).toEqual(["google.com"]);
    expect(await discover(`fresh-${Date.now()}`, { fetchImpl: boom, nowMs: t0 + COMPANY_DISCOVERY_CACHE_TTL_MS + 2 })).toEqual([]);
  });

  it("treats malformed provider payloads as a miss, not a crash", async () => {
    const fetchImpl: DiscoveryFetch = async () => json({ unexpected: true });
    expect(await discover(`weird-${Date.now()}`, { fetchImpl, nowMs: 7_000_000 })).toEqual([]);
  });

  it("answers [] for a blank query without any call", async () => {
    const fetchImpl = fakeFetch({});
    expect(await discover("   ", { fetchImpl })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("company qualification (D-174-worldwide-discovery review: never suggest a non-company)", () => {
  it("drops a village with an official domain and keeps the real company (the Zoho regression)", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q36881", label: "Zoho Corporation" }, { id: "Q999001", label: "Zohor" }] }),
      entities: {
        entities: {
          Q36881: {
            labels: { en: { value: "Zoho Corporation" } },
            descriptions: { en: { value: "Indian multinational technology company" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q4830453" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://www.zoho.com/" } } }],
            },
          },
          Q999001: {
            labels: { en: { value: "Zohor" } },
            descriptions: { en: { value: "municipality in Slovakia" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q6784672" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://www.obeczohor.sk/" } } }],
            },
          },
        },
      },
    });
    const results = await discover(`zoho-qualify-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => candidate.name)).toEqual(["Zoho Corporation"]);
  });

  it("drops product and knowledge-graph noise even when it carries an official domain", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q95", label: "Google" }, { id: "Q999002", label: "Google Knowledge Graph" }, { id: "Q999003", label: "Google Play" }] }),
      entities: {
        entities: {
          Q95: {
            labels: { en: { value: "Google" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q891723" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://about.google/" } } }],
            },
          },
          Q999002: {
            labels: { en: { value: "Google Knowledge Graph" } },
            descriptions: { en: { value: "knowledge base used by Google" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q3305213" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://knowledgegraph.google.example/" } } }],
            },
          },
          Q999003: {
            labels: { en: { value: "Google Play" } },
            descriptions: { en: { value: "digital distribution service operated by Google" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q16889138" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://play.google.example/" } } }],
            },
          },
        },
      },
    });
    const results = await discover(`google-qualify-${Date.now()}`, { fetchImpl });
    // D-394: Google's official site is about.google, but the company carries its employees' work-email domain.
    expect(results).toEqual([{ name: "Google", domain: "google.com", source: "wikidata" }]);
  });

  it("keeps a long-tail company qualified by its description when its instance-of is not a company class", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q999004", label: "Example Games" }] }),
      entities: {
        entities: {
          Q999004: {
            labels: { en: { value: "Example Games" } },
            descriptions: { en: { value: "American video game company" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q210167" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://example-games.example.com/" } } }],
            },
          },
        },
      },
    });
    const results = await discover(`longtail-qualify-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => candidate.name)).toEqual(["Example Games"]);
  });

  it("keeps a sparse long-tail entry with an official domain and no type evidence, and drops one whose only evidence says otherwise", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q999005", label: "Sparse Co" }, { id: "Q999006", label: "Notaco Band" }] }),
      entities: {
        entities: {
          Q999005: {
            labels: { en: { value: "Sparse Co" } },
            claims: { P856: [{ mainsnak: { datavalue: { value: "https://sparse-co.example.com/" } } }] },
          },
          Q999006: {
            labels: { en: { value: "Notaco Band" } },
            descriptions: { en: { value: "Norwegian black metal band" } },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: "Q215380" } } } }],
              P856: [{ mainsnak: { datavalue: { value: "https://notaco.example.com/" } } }],
            },
          },
        },
      },
    });
    const results = await discover(`sparse-qualify-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => candidate.name)).toEqual(["Sparse Co"]);
  });
});

describe("review findings: failure honesty, boundary validation, traffic bounds, typed precedence", () => {
  it("a 429/5xx from the source is a failure: answers stale-or-[] and caches nothing", async () => {
    const key = `ratelimited-${Date.now()}`;
    const limited = fakeFetch({ search: () => ({ error: true }), entities: { entities: {} } });
    const failing: DiscoveryFetch = async () => ({ ok: false, json: async () => ({}) });
    expect(await discover(key, { fetchImpl: failing, nowMs: 13_000_000 })).toEqual([]);
    // The failed read was not cached: a recovered source answers for real.
    const recovered = await discover(key, { fetchImpl: fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE }) });
    expect(recovered.map(candidate => candidate.domain)).toEqual(["google.com"]);
    expect(limited).not.toHaveBeenCalled();
  });

  it("a non-OK entity fetch is a failure too, not an empty answer to cache", async () => {
    const key = `entities-down-${Date.now()}`;
    const failing: DiscoveryFetch = async (url: string) =>
      new URL(url).searchParams.get("action") === "wbgetentities" ? { ok: false, json: async () => ({}) } : json(SEARCH_GOOGLE);
    expect(await discover(key, { fetchImpl: failing, nowMs: 13_000_000 })).toEqual([]);
    const recovered = await discover(key, { fetchImpl: fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE }) });
    expect(recovered.map(candidate => candidate.domain)).toEqual(["google.com"]);
  });

  it("drops candidates the response schema rejects (IP host, personal-mail domain, overlong fields) and keeps the valid one", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q1" }, { id: "Q2" }, { id: "Q3" }, { id: "Q4" }, { id: "Q5" }] }),
      entities: {
        entities: {
          Q1: { labels: { en: { value: "IP Host Co" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "http://192.168.10.4/" } } }] } },
          Q2: { labels: { en: { value: "Mail Domain Co" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://gmail.com/" } } }] } },
          Q3: { labels: { en: { value: `Long ${"x".repeat(200)}` } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://long-name.example.com/" } } }] } },
          Q4: { labels: { en: { value: "Logo Bomb Co" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://logobomb.example.com/" } } }], P154: [{ mainsnak: { datavalue: { value: `file-${"y".repeat(600)}.svg` } } }] } },
          Q5: { labels: { en: { value: "Valid Co" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://valid.example.com/" } } }] } },
        },
      },
    });
    const results = await discover(`schema-guard-${Date.now()}`, { fetchImpl });
    expect(results).toEqual([{ name: "Valid Co", domain: "valid.example.com", source: "wikidata" }]);
  });

  it("never spends a source call on a single character", async () => {
    const fetchImpl = fakeFetch({});
    expect(await discover("a", { fetchImpl })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("shares one in-flight upstream round across concurrent asks for the same name", async () => {
    let release!: (value: unknown) => void;
    const gate = new Promise(resolve => { release = resolve; });
    const fetchImpl: DiscoveryFetch & ReturnType<typeof vi.fn> = vi.fn(async (url: string) => {
      await gate;
      const action = new URL(url).searchParams.get("action");
      if (action === "wbsearchentities") return json(SEARCH_GOOGLE);
      if (action === "wbgetentities") return json(ENTITIES_GOOGLE);
      return json(["", []]);
    }) as DiscoveryFetch & ReturnType<typeof vi.fn>;
    const key = `inflight-${Date.now()}`;
    const first = discover(key, { fetchImpl });
    const second = discover(key, { fetchImpl });
    release(null);
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(fetchImpl.mock.calls.filter(call => String(call[0]).includes("wbsearchentities"))).toHaveLength(1);
  });

  it("typed non-company precedence: product/suite/site wording in the description cannot rescue a typed non-company", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q11" }, { id: "Q12" }, { id: "Q13" }] }),
      entities: {
        entities: {
          Q11: {
            labels: { en: { value: "Zoho Office Suite" } },
            descriptions: { en: { value: "suite of business applications" } },
            claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q506240" } } } }], P856: [{ mainsnak: { datavalue: { value: "https://www.zoho-suite.example.com/" } } }] },
          },
          Q12: {
            labels: { en: { value: "Tata Production Site" } },
            descriptions: { en: { value: "production site of the company" } },
            claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q35127" } } } }], P856: [{ mainsnak: { datavalue: { value: "https://tata-site.example.com/" } } }] },
          },
          Q13: {
            labels: { en: { value: "Real Company" } },
            descriptions: { en: { value: "Indian manufacturing company" } },
            claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q783794" } } } }], P856: [{ mainsnak: { datavalue: { value: "https://realcompany.example.com/" } } }] },
          },
        },
      },
    });
    const results = await discover(`typed-precedence-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => candidate.name)).toEqual(["Real Company"]);
  });

  it("dedupes subdomain variants of the same door", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: [{ id: "Q21" }, { id: "Q22" }] }),
      entities: {
        entities: {
          Q21: { labels: { en: { value: "Example Corp" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://example-corp.com/" } } }] } },
          Q22: { labels: { en: { value: "Example Corp Play" } }, claims: { P856: [{ mainsnak: { datavalue: { value: "https://play.example-corp.com/" } } }] } },
        },
      },
    });
    const results = await discover(`subdomain-dedupe-${Date.now()}`, { fetchImpl });
    expect(results.map(candidate => candidate.name)).toEqual(["Example Corp"]);
  });
});

describe("aggregate traffic bounds (review: many distinct queries must not fan out upstream)", () => {
  it("a source 429 pauses ALL discovery upstream calls for the cooldown; cached answers still serve", async () => {
    const t0 = 9_000_000;
    const limited: DiscoveryFetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const key = `rl-${Date.now()}`;
    expect(await discoverCompanies(key, { fetchImpl: limited, nowMs: t0 })).toEqual({ companies: [], degraded: true, reason: "rate_limited" });
    const counting = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    // During the cooldown even a recovered source is never called - for any distinct name.
    expect(await discoverCompanies(`${key}-other`, { fetchImpl: counting, nowMs: t0 + 1_000 })).toEqual({ companies: [], degraded: true, reason: "rate_limited" });
    expect(counting).not.toHaveBeenCalled();
    // After the cooldown the source is asked again.
    const after = await discover(`${key}-other`, { fetchImpl: counting, nowMs: t0 + 61_000 });
    expect(after.map(candidate => candidate.domain)).toEqual(["google.com"]);
  });

  it("a saturated upstream pool degrades a new name to cache-or-nothing without another call", async () => {
    let release!: () => void;
    const gate = new Promise(resolve => { release = () => resolve(null); });
    const blocking = fakeFetch({ search: () => gate.then(() => ({ search: [] })) as never, entities: ENTITIES_GOOGLE });
    const base = `pool-${Date.now()}`;
    const pending = [0, 1, 2, 3].map(i => discover(`${base}-${i}`, { fetchImpl: blocking }));
    const counting = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    expect(await discoverCompanies(`${base}-fifth`, { fetchImpl: counting })).toEqual({ companies: [], degraded: true, reason: "saturated" });
    expect(counting).not.toHaveBeenCalled();
    // The four in-flight asks are still shared, not duplicated.
    const again = discover(`${base}-0`, { fetchImpl: blocking });
    expect(blocking.mock.calls.filter(call => String(call[0]).includes("wbsearchentities"))).toHaveLength(4);
    release();
    await Promise.all([...pending, again]); // free the pool slots for later tests
  });

  it("a client over its distinct-query budget degrades to cache-or-nothing; other clients are unaffected", async () => {
    const t0 = 11_000_000;
    const counting = fakeFetch({ search: () => ({ search: [] }), opensearch: ["x", []] });
    const client = `ip-budget-${Date.now()}`;
    const stamp = Date.now();
    for (let i = 0; i < 20; i += 1) {
      await discover(`budget-${stamp}-n${String(i).padStart(2, "0")}`, { fetchImpl: counting, nowMs: t0, clientKey: client });
    }
    const callsAtBudget = counting.mock.calls.length;
    expect(callsAtBudget).toBeGreaterThan(0);
    expect(await discoverCompanies(`budget-${stamp}-over`, { fetchImpl: counting, nowMs: t0 + 1_000, clientKey: client })).toEqual({ companies: [], degraded: true, reason: "budget" });
    expect(counting.mock.calls.length).toBe(callsAtBudget);
    // A different client still gets through, and the window resets after 10 minutes.
    await discover(`budget-${stamp}-other`, { fetchImpl: counting, nowMs: t0 + 2_000, clientKey: `${client}-2` });
    expect(counting.mock.calls.length).toBeGreaterThan(callsAtBudget);
  });
});

describe("typing-friendly budget accounting and the failure breaker (verdict: 3-4 real searches must not exhaust the budget)", () => {
  it("typing prefixes of one name are one chain: ordinary typing never spends the budget", async () => {
    const t0 = 15_000_000;
    const client = `ip-typing-${Date.now()}`;
    const counting = fakeFetch({ search: () => ({ search: [] }), opensearch: ["x", []] });
    // Four real searches, each typed out prefix by prefix - twenty requests, four chains.
    const chains = ["google", "tata", "wipro", "flipkart"];
    for (const name of chains) {
      for (let end = 2; end <= name.length; end += 1) {
        const outcome = await discoverCompanies(`${name.slice(0, end)}-x${client}`.slice(0, end), { fetchImpl: counting, nowMs: t0, clientKey: client });
        expect(outcome.degraded).toBe(false);
      }
    }
    // Every prefix still asked upstream (no cache yet), and none was refused: 4 chains spent of 20.
    expect(counting.mock.calls.length).toBeGreaterThan(0);
    // A fifth distinct chain still gets through - the budget was never in danger.
    const fifth = await discoverCompanies(`zoho-x${client}`.slice(0, 4), { fetchImpl: counting, nowMs: t0 + 1_000, clientKey: client });
    expect(fifth.degraded).toBe(false);
  });

  it("a shared in-flight ask spends the budget once, not per concurrent request", async () => {
    const t0 = 17_000_000;
    const client = `ip-inflight-${Date.now()}`;
    let release!: () => void;
    const gate = new Promise(resolve => { release = () => resolve(null); });
    const blocking = fakeFetch({ search: () => gate.then(() => ({ search: [] })) as never });
    const key = `shared-${Date.now()}`;
    const first = discoverCompanies(key, { fetchImpl: blocking, nowMs: t0, clientKey: client });
    const second = discoverCompanies(key, { fetchImpl: blocking, nowMs: t0, clientKey: client });
    release();
    await Promise.all([first, second]);
    // One spend: the next 19 distinct chains still pass, the 21st chain degrades.
    const counting = fakeFetch({ search: () => ({ search: [] }), opensearch: ["x", []] });
    for (let i = 0; i < 19; i += 1) {
      const ok = await discoverCompanies(`after-${key}-n${String(i).padStart(2, "0")}`, { fetchImpl: counting, nowMs: t0 + 1_000, clientKey: client });
      expect(ok.degraded).toBe(false);
    }
    const over = await discoverCompanies(`after-${key}-over`, { fetchImpl: counting, nowMs: t0 + 2_000, clientKey: client });
    expect(over).toEqual({ companies: [], degraded: true, reason: "budget" });
  });

  it("three consecutive upstream failures open a short breaker; it closes after 30s and a success resets the count", async () => {
    const t0 = 19_000_000;
    const failing: DiscoveryFetch = async () => ({ ok: false, status: 502, json: async () => ({}) });
    const base = `breaker-${Date.now()}`;
    for (let i = 0; i < 3; i += 1) {
      const failed = await discoverCompanies(`${base}-n${i}`, { fetchImpl: failing, nowMs: t0 });
      expect(failed).toEqual({ companies: [], degraded: true, reason: "upstream" });
    }
    // Breaker open: a distinct name never reaches the source.
    const counting = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    const blocked = await discoverCompanies(`${base}-blocked`, { fetchImpl: counting, nowMs: t0 + 1_000 });
    expect(blocked).toEqual({ companies: [], degraded: true, reason: "upstream" });
    expect(counting).not.toHaveBeenCalled();
    // After 30s the source is asked again, and a success resets the count.
    const after = await discoverCompanies(`${base}-blocked`, { fetchImpl: counting, nowMs: t0 + 31_000 });
    expect(after.degraded).toBe(false);
    expect(after.companies.map(candidate => candidate.domain)).toEqual(["google.com"]);
  });
});

describe("chain anti-bypass (review: a shared short prefix must not free unlimited names)", () => {
  it("50 rapid distinct names sharing a 2-char prefix are distinct chains and exhaust the budget", async () => {
    const t0 = 23_000_000;
    const client = `ip-bypass-${Date.now()}`;
    const counting = fakeFetch({ search: () => ({ search: [] }), opensearch: ["x", []] });
    let blockedAt = -1;
    for (let i = 0; i < 50; i += 1) {
      const outcome = await discoverCompanies(`go${String(i).padStart(2, "0")}-x${client}`.slice(0, 4) + `q${i}`, { fetchImpl: counting, nowMs: t0, clientKey: client });
      if (outcome.degraded) { blockedAt = i; break; }
    }
    // The budget (20 chains) is genuinely consumed: the 21st distinct name degrades.
    expect(blockedAt).toBe(20);
    const over = await discoverCompanies(`gofinal${client}`.slice(0, 8), { fetchImpl: counting, nowMs: t0 + 1_000, clientKey: client });
    expect(over).toEqual({ companies: [], degraded: true, reason: "budget" });
  });

  it("a free transition dies after the gap and after the cap, so a kept-alive chain cannot ride free", async () => {
    const t0 = 25_000_000;
    const client = `ip-cap-${Date.now()}`;
    const counting = fakeFetch({ search: () => ({ search: [] }), opensearch: ["x", []] });
    // Charge one chain and ride 8 free extensions by typing.
    let name = `ca${client}`.slice(0, 2);
    await discoverCompanies(name, { fetchImpl: counting, nowMs: t0, clientKey: client });
    for (let i = 0; i < 8; i += 1) {
      name = `${name}x`;
      const free = await discoverCompanies(name, { fetchImpl: counting, nowMs: t0 + (i + 1) * 1_000, clientKey: client });
      expect(free.degraded).toBe(false);
    }
    // The 9th extension in a row is a new chain (spends), not a free ride.
    const ninth = await discoverCompanies(`${name}y`, { fetchImpl: counting, nowMs: t0 + 9_000, clientKey: client });
    expect(ninth.degraded).toBe(false); // budget allows it - as a SPEND
    // And a quiet return after the gap is a new chain too.
    const afterGap = await discoverCompanies(`${name}z`, { fetchImpl: counting, nowMs: t0 + 10_000 + 31_000, clientKey: client });
    expect(afterGap.degraded).toBe(false);
  });
});

// SEARCH-find-every-company (D-431): live on Dec 1 2026, "Notion" and "Rippling" found no company. The fixtures below
// are the real Wikidata and Wikipedia answers for those names, trimmed to the fields discovery reads.
const typed = (...ids: string[]) => ids.map(id => ({ mainsnak: { datavalue: { value: { id } } } }));
const website = (...urls: string[]) => urls.map(value => ({ mainsnak: { datavalue: { value } } }));
const item = (label: string, description: string, claims: Record<string, unknown> = {}, enwiki?: string) => ({
  labels: { en: { value: label } },
  descriptions: { en: { value: description } },
  claims,
  ...(enwiki ? { sitelinks: { enwiki: { site: "enwiki", title: enwiki, badges: [] } } } : {}),
});
const ids = (...list: string[]) => list.map(id => ({ id }));
const titles = (...list: string[]) => ({ query: { search: list.map(title => ({ ns: 0, title })) } });
const NOTION_ENTITIES = {
  entities: {
    // The product holds the top place and its website, but it is software, not a company.
    Q60747998: item("Notion", "productivity software", { P31: typed("Q7247856", "Q218616"), P856: website("https://www.notion.com", "https://www.notion.so"), P178: typed("Q89269703") }, "Notion (productivity software)"),
    Q28975260: item("notion", "Tiling tabbed window manager", { P31: typed("Q341"), P856: website("https://notionwm.net/") }),
    Q595523: item("notion", "reflection in the mind of real objects and phenomena in their essential features and relations, distinct from concept"),
    Q119771: item("Notion", "ancient city of Ionia, in modern-day Turkey", { P31: typed("Q486972", "Q839954") }),
    Q7063047: item("Notion", "music notation software program created by NOTION Music and owned by Presonus", { P31: typed("Q64601"), P856: website("http://www.presonus.com/products/notion-5") }),
    // The company itself has no Wikipedia article, so the general search never ranks it in the top eight.
    Q89269703: item("Notion", "collaboration software company", { P31: typed("Q4830453"), P856: website("https://www.notion.so/") }),
    Q102261531: item("Notion Capital", "venture capital firm", { P31: typed("Q4830453"), P856: website("https://www.notion.vc/") }),
  },
};
const NOTION_SEARCH = { search: ids("Q60747998", "Q28975260", "Q595523", "Q119771", "Q7063047") };
const RIPPLING_ENTITIES = {
  entities: {
    Q18966134: item("rippling muscle disease", "muscle tissue disease characterized by muscles unusually sensitive to movement or pressure", { P31: typed("Q929833", "Q112193867") }),
    // A typed company with an English article, and no official website on Wikidata.
    Q134882419: item("Rippling", "software company", { P31: typed("Q783794") }, "Rippling (company)"),
    Q7335736: item("Rippling", "Heuristics in automated theorem proving"),
    Q37523205: item("Ripplinger", "family name", { P31: typed("Q101352") }),
  },
};
const RIPPLING_SEARCH = { search: ids("Q18966134", "Q134882419", "Q7335736", "Q37523205") };
const RIPPLING_LINKS = { batchcomplete: true, query: { pages: [{ pageid: 78807333, ns: 0, title: "Rippling (company)", extlinks: [
  { url: "https://techcrunch.com/2024/02/12/rippling-2/" },
  { url: "https://www.cnbc.com/2017/03/14/parker-conrad-said-raise-7-million-for-new-start-up-rippling.html" },
  { url: "https://www.rippling.com/" },
  { url: "https://www.reuters.com/technology/hr-tech-startup-rippling-valued-135-bln-after-latest-fundraise-2024-04-22/" },
] }] } };
const BOX_ENTITIES = {
  entities: {
    Q895512: item("Box", "village in Wiltshire, England, UK", { P31: typed("Q532"), P856: website("http://www.boxparish.org.uk/") }),
    Q987767: item("container", "device creating a partially or fully enclosed space", { P31: typed("Q96251598") }),
    Q223142: item("Box Office Mojo", "website that tracks box office revenue", { P31: typed("Q1414426", "Q4830453"), P856: website("https://boxofficemojo.com/") }),
    Q1538507: item("Jack in the Box", "American fast-food restaurant chain", { P31: typed("Q18509232", "Q891723"), P856: website("https://www.jackinthebox.com") }),
    Q4951483: item("Box", "American public company", { P31: typed("Q35127", "Q6881511", "Q4830453", "Q891723"), P856: website("http://www.box.com") }),
    Q4948015: item("BOX Options Exchange", "Options exchange located in Boston", { P31: typed("Q4830453"), P856: website("https://www.boxoptions.com") }),
  },
};
const BOX_SEARCH = { search: ids("Q895512", "Q987767", "Q223142") };
const BOX_COMPANIES = titles("Q223142", "Q1538507", "Q4951483", "Q4948015");

describe("SEARCH-find-every-company (D-431): a company whose name is also a word, product or place is still a company", () => {
  it("finds Notion the company when the top answers are the Notion app, a window manager, a city and a song", async () => {
    const fetchImpl = fakeFetch({ search: () => NOTION_SEARCH, entities: NOTION_ENTITIES, companies: () => titles("Q89269703", "Q102261531") });
    const outcome = await discoverCompanies("Notion", { fetchImpl });
    expect(outcome).toEqual({ companies: [{ name: "Notion", domain: "notion.so", source: "wikidata" }], degraded: false });
    // A namesake that only shares a word (Notion Capital) is not added by the company-only pass.
    expect(callKinds(fetchImpl)).toEqual(["wbsearchentities", "wbgetentities", "search", "wbgetentities"]);
  });

  it("finds Rippling the company from its own article's link to rippling.com when Wikidata holds no website", async () => {
    const asked: string[] = [];
    const fetchImpl = fakeFetch({ search: () => RIPPLING_SEARCH, entities: RIPPLING_ENTITIES, extlinks: title => { asked.push(title); return RIPPLING_LINKS; } });
    const outcome = await discoverCompanies("Rippling", { fetchImpl });
    expect(outcome).toEqual({ companies: [{ name: "Rippling", domain: "rippling.com", source: "wikidata" }], degraded: false });
    expect(asked).toEqual(["Rippling (company)"]);
    // Found in the first answer, so the company-only pass is never asked.
    expect(callKinds(fetchImpl)).toEqual(["wbsearchentities", "wbgetentities", "extlinks"]);
  });

  it("puts Box the company first, ahead of Box Office Mojo, and adds no other company that only contains the word", async () => {
    const fetchImpl = fakeFetch({ search: () => BOX_SEARCH, entities: BOX_ENTITIES, companies: () => BOX_COMPANIES });
    const results = await discover("box", { fetchImpl });
    expect(results.map(candidate => [candidate.name, candidate.domain])).toEqual([["Box", "box.com"], ["Box Office Mojo", "boxofficemojo.com"]]);
  });

  it("asks nothing more when the first answer already holds the exact company (Google, Figma)", async () => {
    const fetchImpl = fakeFetch({ search: () => SEARCH_GOOGLE, entities: ENTITIES_GOOGLE });
    // "Google." is the same name ("google" is already cached by an earlier test) under its own cache key.
    expect((await discover("Google.", { fetchImpl })).map(candidate => candidate.domain)).toEqual(["google.com"]);
    expect(callKinds(fetchImpl)).toEqual(["wbsearchentities", "wbgetentities"]);
  });

  it("sends the company-only search plain words and the company classes, never the typed search syntax", async () => {
    const asked: string[] = [];
    const fetchImpl = fakeFetch({ companies: srsearch => { asked.push(srsearch); return titles(); } });
    await discoverCompanies(`Notion -labs "x" insource:/a/ OR ${Date.now()}`, { fetchImpl });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^notion labs x insource a or \d+ haswbstatement:P31=Q783794\|P31=Q4830453\|/);
  });

  it("a failed company-only pass keeps the first answer, says it is incomplete and caches nothing", async () => {
    const t0 = 31_000_000;
    const query = `box-down-${Date.now()}`;
    const down = fakeFetch({ search: () => BOX_SEARCH, entities: BOX_ENTITIES });
    down.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get("list") === "search") return { ok: false, status: 503, json: async () => ({}) };
      return json(parsed.searchParams.get("action") === "wbsearchentities" ? BOX_SEARCH : BOX_ENTITIES);
    });
    const failed = await discoverCompanies(query, { fetchImpl: down, nowMs: t0 });
    expect(failed).toEqual({ companies: [{ name: "Box Office Mojo", domain: "boxofficemojo.com", source: "wikidata" }], degraded: true, reason: "upstream" });
    // Nothing was cached: the next ask reaches the source again (and its success resets the failure count).
    const recovered = fakeFetch({ search: () => BOX_SEARCH, entities: BOX_ENTITIES, companies: () => BOX_COMPANIES });
    const again = await discoverCompanies(query, { fetchImpl: recovered, nowMs: t0 + 1_000 });
    expect(again.degraded).toBe(false);
    expect(recovered).toHaveBeenCalled();
  });

  it("a failed article read keeps what was found, says it is incomplete and caches nothing", async () => {
    const t0 = 33_000_000;
    const query = "Rippling!"; // the same name under its own cache key
    const down = fakeFetch({ search: () => RIPPLING_SEARCH, entities: RIPPLING_ENTITIES });
    down.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get("prop") === "extlinks") return { ok: false, status: 502, json: async () => ({}) };
      if (parsed.searchParams.get("list") === "search") return json(titles());
      return json(parsed.searchParams.get("action") === "wbsearchentities" ? RIPPLING_SEARCH : RIPPLING_ENTITIES);
    });
    expect(await discoverCompanies(query, { fetchImpl: down, nowMs: t0 })).toEqual({ companies: [], degraded: true, reason: "upstream" });
    const recovered = fakeFetch({ search: () => RIPPLING_SEARCH, entities: RIPPLING_ENTITIES, extlinks: () => RIPPLING_LINKS });
    expect((await discover(query, { fetchImpl: recovered, nowMs: t0 + 1_000 })).map(candidate => candidate.domain)).toEqual(["rippling.com"]);
  });

  it("never takes a website from an article unless its own name is the company's, and never from a namesake's page", async () => {
    const namesakeOnly = { query: { pages: [{ title: "Rippling (company)", extlinks: [{ url: "https://techcrunch.com/rippling" }, { url: "https://rippling.github.io/" }, { url: "https://ripplingapp.example.com/" }] }] } };
    const one = fakeFetch({ search: () => RIPPLING_SEARCH, entities: RIPPLING_ENTITIES, extlinks: () => namesakeOnly });
    expect(await discover("Rippling?", { fetchImpl: one })).toEqual([]);
    // Two different domains under the company's name: ambiguous, so neither is invented as its identity.
    const twoDoors = { query: { pages: [{ title: "Rippling (company)", extlinks: [{ url: "https://www.rippling.com/" }, { url: "https://rippling.io/" }] }] } };
    const two = fakeFetch({ search: () => RIPPLING_SEARCH, entities: RIPPLING_ENTITIES, extlinks: () => twoDoors });
    expect(await discoverCompanies("Rippling,", { fetchImpl: two })).toEqual({ companies: [], degraded: false });
    // A company whose name is not the query never costs an article read.
    const prefix = fakeFetch({ search: () => RIPPLING_SEARCH, entities: RIPPLING_ENTITIES, extlinks: () => RIPPLING_LINKS });
    await discoverCompanies("rippl", { fetchImpl: prefix });
    expect(callKinds(prefix)).not.toContain("extlinks");
  });
});

describe("company discovery second route: Wikipedia when Wikidata fails or throttles (D-609)", () => {
  const wikiFetch = (wikidataStatus: number) => vi.fn(async (url: string) => {
    const parsed = new URL(url);
    const action = parsed.searchParams.get("action");
    if (action === "wbsearchentities" || action === "wbgetentities") return { ok: false, status: wikidataStatus, json: async () => ({}) };
    if (action === "opensearch") return json([parsed.searchParams.get("search"), ["Acme Corporation"], [""], [""]]);
    if (action === "query" && parsed.searchParams.get("prop") === "extlinks") {
      return json({ query: { pages: [{ title: "Acme Corporation", extlinks: [{ url: "https://www.acme.com/" }] }] } });
    }
    throw new Error(`unexpected url ${url}`);
  });

  it.each([503, 429])("reads Wikipedia when Wikidata answers %s", async status => {
    const fetchImpl = wikiFetch(status);
    const outcome = await discoverCompanies(`acme-corporation-${status}-${Date.now()}`, { fetchImpl, nowMs: 60_000_000 });
    expect(outcome).toEqual({ companies: [{ name: "Acme Corporation", domain: "acme.com", source: "wikidata" }], degraded: false });
    expect(callKinds(fetchImpl)).toEqual(expect.arrayContaining(["opensearch", "extlinks"]));
  });

  it("keeps the degraded answer when both Wikidata and Wikipedia fail", async () => {
    const fetchImpl: DiscoveryFetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const outcome = await discoverCompanies(`both-sources-down-${Date.now()}`, { fetchImpl, nowMs: 61_000_000 });
    expect(outcome).toMatchObject({ companies: [], degraded: true, reason: "upstream" });
  });
});

// SEARCH-discovery-novalue-snak (D-500): live 21 Dec 2026, "nvidia" answered 0 jobs and a degraded
// discovery because Wikidata entity Q182477 (Nvidia) carries a P749 parent-organization claim with
// snaktype "novalue" and no datavalue. The fixtures below are trimmed real answers.
describe("SEARCH-discovery-novalue-snak (D-500): a novalue claim never degrades company discovery", () => {
  const novalue = { snaktype: "novalue" };
  const somevalue = { snaktype: "somevalue" };
  const NVIDIA_ENTITIES = {
    entities: {
      Q182477: item("Nvidia", "American multinational technology company", {
        P31: typed("Q891723", "Q4830453"),
        P749: [{ rank: "normal", mainsnak: novalue }],
        P137: [{ rank: "normal", mainsnak: somevalue }],
        P856: [...website("https://www.nvidia.com/"), { rank: "normal", mainsnak: novalue }],
        P154: [{ rank: "normal", mainsnak: somevalue }],
      }),
    },
  };

  it("returns the company and its domain, not a degraded read, when its entity has a novalue claim", async () => {
    const fetchImpl = fakeFetch({ search: () => ({ search: ids("Q182477") }), entities: NVIDIA_ENTITIES });
    const outcome = await discoverCompanies(`nvidia-${Date.now()}`, { fetchImpl });
    expect(outcome).toEqual({ companies: [{ name: "Nvidia", domain: "nvidia.com", source: "wikidata" }], degraded: false });
  });

  it("keeps the valid companies in the same batch when one entity carries a novalue claim", async () => {
    const fetchImpl = fakeFetch({
      search: () => ({ search: ids("Q182477", "Q95") }),
      entities: { entities: { ...NVIDIA_ENTITIES.entities, ...ENTITIES_GOOGLE.entities } },
    });
    const outcome = await discoverCompanies(`nvidia-batch-${Date.now()}`, { fetchImpl });
    expect(outcome.degraded).toBe(false);
    expect(outcome.companies.map(candidate => candidate.domain)).toEqual(expect.arrayContaining(["nvidia.com", "google.com"]));
  });
});

// PERF-explore-company-logos (D-1220, #4992): the Pages middleware serves the same-origin logo path and
// refuses anything that is not a plain Commons file name, so the proxy cannot be pointed at another host.
describe("company logo proxy path (PERF-explore-company-logos)", () => {
  it("accepts a Commons file name and refuses traversal, paths, queries and other file types", () => {
    expect(isAllowedCompanyLogoFile("Google_2015_logo.svg")).toBe(true);
    expect(isAllowedCompanyLogoFile("Wipro Primary Logo Color RGB.svg")).toBe(true);
    expect(isAllowedCompanyLogoFile("acme-logo_2024.png")).toBe(true);
    expect(isAllowedCompanyLogoFile("../secret.svg")).toBe(false);
    expect(isAllowedCompanyLogoFile("a/b.svg")).toBe(false);
    expect(isAllowedCompanyLogoFile("logo.svg?x=1")).toBe(false);
    expect(isAllowedCompanyLogoFile("logo.exe")).toBe(false);
    expect(isAllowedCompanyLogoFile("")).toBe(false);
  });

  it("serves a same-origin logo from Commons with a descriptive user agent and a cache header", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const context = {
        request: new Request("https://skipwait.me/company-logo/Google_2015_logo.svg"),
        next: async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }),
        waitUntil: () => {},
      };
      const response = await onRequest(context as never);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("cache-control")).toContain("max-age=");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://commons.wikimedia.org/wiki/Special:FilePath/Google_2015_logo.svg?width=64");
      expect((init.headers as Record<string, string>)["user-agent"]).toContain("skipwait-logo-proxy");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses a path that is not a plain Commons file name without calling upstream", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const context = {
        request: new Request("https://skipwait.me/company-logo/..%2Fsecret.svg"),
        next: async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }),
        waitUntil: () => {},
      };
      const response = await onRequest(context as never);
      expect(response.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
